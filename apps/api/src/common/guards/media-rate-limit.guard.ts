import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
} from '@nestjs/common';
import { SharedRateLimiter } from './rate-limit.helper';

/** A malformed env value must never silently disable rate limiting. */
function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Rate limiter for the media optimizer endpoints. Uses Redis when it is
 * configured and falls back to a bounded in-memory store.
 */
@Injectable()
export class MediaRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('media');
  private readonly limit = positiveInt(process.env.MEDIA_RATE_LIMIT_MAX, 60);
  private readonly windowMs = positiveInt(process.env.MEDIA_RATE_LIMIT_WINDOW_MS, 60_000);

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    // Never key on x-forwarded-for: it is client-spoofable unless a
    // trusted proxy strips it, which would let callers mint fresh buckets.
    const who = req.organizationId || req.user?.id || req.ip || 'unknown';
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
