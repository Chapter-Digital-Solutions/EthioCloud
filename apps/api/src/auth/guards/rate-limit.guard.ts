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
 * Per-IP + route sliding/fixed-window rate limiter for auth endpoints.
 * Uses Redis when configured and falls back to a bounded TTL in-memory store.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('auth');
  private readonly limit = Number(process.env.AUTH_RATE_LIMIT_MAX || 10);
  private readonly windowMs = Number(
    process.env.AUTH_RATE_LIMIT_WINDOW_MS || 60_000,
  );

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const key = `${ip}:${req.method}:${req.route?.path || req.url}`;

    const result = await this.limiter.consume(key, this.limit, this.windowMs);
    if (!result.allowed) {
      res?.setHeader?.('Retry-After', String(result.retryAfterSec));
      throw new HttpException(
        `Too many requests. Please try again in ${result.retryAfterSec} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
