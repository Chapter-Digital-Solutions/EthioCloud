import { ExecutionContext, HttpException } from '@nestjs/common';
import { DeployRateLimitGuard } from './deploy-rate-limit.guard';

describe('DeployRateLimitGuard', () => {
  it('allows up to maxRequests and blocks the next with 429', async () => {
    process.env.DEPLOY_RATE_LIMIT_MAX = '3';
    process.env.DEPLOY_RATE_LIMIT_WINDOW_MS = '60000';
    const guard = new DeployRateLimitGuard();

    const setHeader = jest.fn();
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => ({ user: { id: 'user-1' }, ip: '127.0.0.1' }),
        getResponse: () => ({ setHeader }),
      }),
    } as unknown as ExecutionContext;

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
    expect(setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));

    await guard.onModuleDestroy();
  });
});
