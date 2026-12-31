import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import { SharedRateLimiter } from '../../common/guards/rate-limit.helper';

/**
 * Rate limiter for auth endpoints: per-IP+route bucket plus a per-account
 * (email) bucket so credential/OTP guessing cannot be spread across IPs.
 * Uses Redis when configured and falls back to a bounded in-memory store.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('auth');
  private readonly limit = Number(process.env.AUTH_RATE_LIMIT_MAX || 10);
  private readonly windowMs = Number(
    process.env.AUTH_RATE_LIMIT_WINDOW_MS || 60_000,
  );
  private readonly accountLimit = Number(
    process.env.AUTH_ACCOUNT_RATE_LIMIT_MAX || 30,
  );
  private readonly accountWindowMs = Number(
    process.env.AUTH_ACCOUNT_RATE_LIMIT_WINDOW_MS || 15 * 60_000,
  );

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    // req.ip is the socket peer unless Express trust-proxy is configured;
    // never key on raw x-forwarded-for, which clients can spoof per request.
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    // Normalize the path: query strings must not mint fresh buckets.
    const rawPath = String(req.path || req.url || '/').split('?')[0];
    const routeKey = `${req.method}:${rawPath}`;

    const ipResult = await this.limiter.consume(
      `${ip}:${routeKey}`,
      this.limit,
      this.windowMs,
    );
    if (!ipResult.allowed) {
      res?.setHeader?.('Retry-After', String(ipResult.retryAfterSec));
      throw new HttpException(
        `Too many requests. Please try again in ${ipResult.retryAfterSec} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    if (email) {
      const accountResult = await this.limiter.consume(
        `acct:${email}:${routeKey}`,
        this.accountLimit,
        this.accountWindowMs,
      );
      if (!accountResult.allowed) {
        res?.setHeader?.('Retry-After', String(accountResult.retryAfterSec));
        throw new HttpException(
          `Too many attempts for this account. Please try again in ${accountResult.retryAfterSec} seconds.`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    return true;
  }
}
