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

@Injectable()
export class DeployRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('deploy');
  private readonly windowMs = positiveInt(process.env.DEPLOY_RATE_LIMIT_WINDOW_MS, 60_000);
  private readonly maxRequests = positiveInt(process.env.DEPLOY_RATE_LIMIT_MAX, 10);

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const key = String(req.user?.id || req.ip || 'anonymous');

    const result = await this.limiter.consume(
      key,
      this.maxRequests,
      this.windowMs,
    );

    if (!result.allowed) {
      res?.setHeader?.('Retry-After', String(result.retryAfterSec));
      throw new HttpException(
        'Too many deployment requests. Please wait a minute before deploying again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }
}
