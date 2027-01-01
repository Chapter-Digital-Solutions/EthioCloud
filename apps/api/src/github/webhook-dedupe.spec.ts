jest.mock('@nestjs/bullmq', () => ({ InjectQueue: () => () => {} }));
jest.mock('bullmq', () => ({}));

import * as crypto from 'crypto';
import { GithubService } from './github.service';

describe('GitHub webhook delivery dedupe', () => {
  const payload = {
    ref: 'refs/heads/main',
    after: 'abcdef1234567890',
    head_commit: { id: 'abcdef1234567890', message: 'x', author: { name: 'a' } },
    repository: {
      name: 'app',
      full_name: 'semay/app',
      html_url: 'https://github.com/semay/app',
    },
  };
  const raw = Buffer.from(JSON.stringify(payload));
  const sig =
    'sha256=' +
    crypto.createHmac('sha256', 'hook-secret').update(raw).digest('hex');

  function build(createImpl: any) {
    const prisma: any = {
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p1',
            name: 'app',
            branch: 'main',
            repositoryUrl: 'https://github.com/semay/app',
            webhookSecret: 'hook-secret',
            status: 'ACTIVE',
          },
        ]),
      },
      webhookDelivery: { create: createImpl },
    };
    const deployments: any = {
      triggerDeployment: jest.fn().mockResolvedValue({ id: 'dep-1' }),
    };
    return { svc: new GithubService(prisma, deployments), deployments };
  }

  it('duplicate verified delivery does not deploy twice', async () => {
    const dup = Object.assign(new Error('unique'), { code: 'P2002' });
    const { svc, deployments } = build(jest.fn().mockRejectedValue(dup));
    const res: any = await svc.handleWebhook('push', payload, sig, raw, 'delivery-123');
    expect(res.message).toMatch(/Duplicate/);
    expect(deployments.triggerDeployment).not.toHaveBeenCalled();
  });

  it('unsigned delivery cannot burn a delivery id', async () => {
    const create = jest.fn().mockResolvedValue({});
    const { svc } = build(create);
    await expect(
      svc.handleWebhook('push', payload, undefined, raw, 'delivery-456'),
    ).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});
