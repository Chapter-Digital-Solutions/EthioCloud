import { ExecutionContext, HttpException } from '@nestjs/common';
import { DeployRateLimitGuard } from './deploy-rate-limit.guard';

describe('DeployRateLimitGuard', () => {
  it('allows up to maxRequests and blocks the next with 429', () => {
    process.env.DEPLOY_RATE_LIMIT_MAX = '3';
    process.env.DEPLOY_RATE_LIMIT_WINDOW_MS = '60000';
    const guard = new DeployRateLimitGuard();

    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'user-1' }, ip: '127.0.0.1' }),
      }),
    } as unknown as ExecutionContext;

    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(HttpException);
  });
});
