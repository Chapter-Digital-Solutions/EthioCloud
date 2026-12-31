import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import { SharedRateLimiter } from './rate-limit.helper';

/**
 * Rate limiter for the media optimizer endpoints. Uses Redis when it is
 * configured and falls back to a bounded in-memory store.
 */
@Injectable()
export class MediaRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('media');
  private readonly limit = Number(process.env.MEDIA_RATE_LIMIT_MAX || 60);
  private readonly windowMs = Number(
    process.env.MEDIA_RATE_LIMIT_WINDOW_MS || 60_000,
  );

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const who =
      req.organizationId ||
      req.user?.id ||
      req.headers?.['x-forwarded-for'] ||
      req.ip ||
      'unknown';
    const routeKey = req.route?.path || req.url;
    const result = await this.limiter.consume(
      `${who}:${req.method}:${routeKey}`,
      this.limit,
      this.windowMs,
    );
    if (!result.allowed) {
      res?.setHeader?.('Retry-After', String(result.retryAfterSec));
      throw new HttpException(
        `Too many media requests. Please try again in ${result.retryAfterSec} seconds.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
