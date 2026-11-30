import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

@Injectable()
export class DeployRateLimitGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();
  private readonly windowMs = Number(
    process.env.DEPLOY_RATE_LIMIT_WINDOW_MS || 60_000,
  );
  private readonly maxRequests = Number(
    process.env.DEPLOY_RATE_LIMIT_MAX || 10,
  );

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const key = String(req.user?.id || req.ip || 'anonymous');
    const now = Date.now();
    const recent = (this.hits.get(key) || []).filter(
      (ts) => now - ts < this.windowMs,
    );

    if (recent.length >= this.maxRequests) {
      throw new HttpException(
        'Too many deployment requests. Please wait a minute before deploying again.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    recent.push(now);
    this.hits.set(key, recent);
    return true;
  }
}
