jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import { DeploymentsService } from './deployments.service';

function makeService(livePreviews: any[] = []) {
  const prisma = {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'proj-1',
        name: 'demo',
        branch: 'main',
        ownerId: 'user-1',
        organizationId: 'org-1',
        owner: { accounts: [] },
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    deployment: {
      create: jest.fn().mockResolvedValue({ id: 'dep-new' }),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue(livePreviews),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    systemSetting: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
  } as any;
  const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) } as any;
  const gateway = { emitLog: jest.fn(), emitStatus: jest.fn() } as any;
  const appRunner = { teardownPreview: jest.fn().mockResolvedValue(undefined) } as any;
  const svc = new DeploymentsService(
    prisma,
    { decrypt: jest.fn((v: string) => v) } as any,
    appRunner,
    gateway,
    queue,
  );
  return { svc, prisma, queue, appRunner, gateway };
}

describe('preview compute guard', () => {
  const prevCap = process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT;
  afterEach(() => {
    if (prevCap === undefined) delete process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT;
    else process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT = prevCap;
  });

  it('blocks a new preview tag beyond the live cap', async () => {
    process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT = '2';
    const { svc, queue } = makeService([
      { prNumber: 1, branch: 'feat/a' },
      { prNumber: 2, branch: 'feat/b' },
    ]);
    await expect(
      svc.triggerDeployment(
        'proj-1',
        { branch: 'feat/c', environment: 'PREVIEW', prNumber: 3 },
        'org-1',
        'user-1',
      ),
    ).rejects.toThrow(/Preview limit reached/);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('always allows redeploying an existing preview tag', async () => {
    process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT = '2';
    const { svc, queue } = makeService([
      { prNumber: 1, branch: 'feat/a' },
      { prNumber: 2, branch: 'feat/b' },
    ]);
    const dep = await svc.triggerDeployment(
      'proj-1',
      { branch: 'feat/a', environment: 'PREVIEW', prNumber: 1 },
      'org-1',
      'user-1',
    );
    expect(dep.id).toBe('dep-new');
    expect(queue.add).toHaveBeenCalled();
  });

  it('production deploys are not preview-capped', async () => {
    process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT = '1';
    const { svc } = makeService([{ prNumber: 1, branch: 'feat/a' }]);
    const dep = await svc.triggerDeployment(
      'proj-1',
      { branch: 'main', environment: 'PRODUCTION' },
      'org-1',
      'user-1',
    );
    expect(dep.id).toBe('dep-new');
  });

  it('expires stale READY previews and tears down container + route', async () => {
    const stale = [
      {
        id: 'dep-old',
        projectId: 'proj-1',
        prNumber: 9,
        branch: 'feat/old',
        containerId: 'cont-1',
        url: 'https://demo-pr-9.semay.et',
        buildLogs: 'log',
        project: { name: 'demo' },
      },
    ];
    const { svc, prisma, appRunner, gateway } = makeService(stale);
    const expired = await svc.expireStalePreviews(new Date('2026-12-31T00:00:00Z'));
    expect(expired).toBe(1);
    expect(appRunner.teardownPreview).toHaveBeenCalledWith(
      'demo',
      'pr-9',
      ['cont-1'],
      ['https://demo-pr-9.semay.et'],
    );
    expect(prisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-old' },
        data: expect.objectContaining({ status: 'STOPPED', url: null }),
      }),
    );
    expect(gateway.emitStatus).toHaveBeenCalledWith('dep-old', 'STOPPED');
    // Cutoff is TTL-based, not "everything".
    const where = prisma.deployment.findMany.mock.calls[0][0].where;
    expect(where.environment).toBe('PREVIEW');
    expect(where.status).toBe('READY');
    expect(where.updatedAt.lt.toISOString()).toBe('2026-12-24T00:00:00.000Z');
  });
});
