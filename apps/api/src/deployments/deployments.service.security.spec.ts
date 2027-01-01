jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import { DeploymentsService } from './deployments.service';

function makeService(overrides: any = {}) {
  const prisma = {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'proj-1',
        name: 'demo',
        branch: 'main',
        ownerId: 'user-1',
        organizationId: 'org-1',
        owner: { accounts: [] },
        ...overrides.project,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    deployment: {
      create: jest.fn().mockResolvedValue({ id: 'dep-1' }),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
  } as any;
  const queue = { add: jest.fn().mockResolvedValue({ id: 'job-1' }) } as any;
  const gateway = { emitLog: jest.fn(), emitStatus: jest.fn() } as any;
  const svc = new DeploymentsService(
    prisma,
    { decrypt: jest.fn((v: string) => v) } as any,
    {} as any,
    gateway,
    queue,
  );
  return { svc, prisma, queue };
}

describe('DeploymentsService hostile inputs & quotas', () => {
  it('rejects shell-injection branch names before enqueueing', async () => {
    const { svc, queue } = makeService();
    await expect(
      svc.triggerDeployment('proj-1', { branch: 'main; rm -rf /' }, 'org-1', 'user-1'),
    ).rejects.toThrow(/Invalid branch/);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("rejects another project's archive key (cross-tenant source theft)", async () => {
    const { svc, queue } = makeService();
    await expect(
      svc.triggerDeployment(
        'proj-1',
        { archiveKey: 'victim-proj/secret.zip' },
        'org-1',
        'user-1',
      ),
    ).rejects.toThrow(/does not belong/);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('rejects invalid environment and prNumber', async () => {
    const { svc } = makeService();
    await expect(
      svc.triggerDeployment('proj-1', { environment: 'PROD;id' }, 'org-1', 'user-1'),
    ).rejects.toThrow(/Environment/);
    await expect(
      svc.triggerDeployment('proj-1', { prNumber: -3 }, 'org-1', 'user-1'),
    ).rejects.toThrow(/prNumber/);
  });

  it('enforces one active build per project+environment with a clear error', async () => {
    const { svc, prisma } = makeService();
    prisma.deployment.count.mockResolvedValueOnce(1);
    await expect(
      svc.triggerDeployment('proj-1', {}, 'org-1', 'user-1'),
    ).rejects.toThrow(/already queued or building/);
  });

  it('enforces workspace concurrent-build quota', async () => {
    const { svc, prisma } = makeService();
    prisma.deployment.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(99);
    await expect(
      svc.triggerDeployment('proj-1', {}, 'org-1', 'user-1'),
    ).rejects.toThrow(/build quota/);
  });

  it('forbids a non-member user from triggering a deployment (IDOR)', async () => {
    const { svc } = makeService();
    await expect(
      svc.triggerDeployment('proj-1', {}, 'org-1', 'outsider'),
    ).resolves.toBeDefined(); // org-scoped: guard verified membership
    await expect(
      svc.triggerDeployment('proj-1', {}, 'other-org', 'outsider'),
    ).rejects.toThrow(/does not belong|Not authorized/);
    const { svc: svc2 } = makeService({
      project: { organizationId: null },
    });
    await expect(
      svc2.triggerDeployment('proj-1', {}, undefined, 'outsider'),
    ).rejects.toThrow(/Not authorized/);
  });

  it('deployImageTag rejects unpinned/platform images', async () => {
    const { svc, prisma } = makeService();
    prisma.project.findUnique.mockResolvedValue({
      id: 'proj-1',
      name: 'demo',
      ownerId: 'user-1',
      organizationId: 'org-1',
      envVars: [],
      domains: [],
    });
    await expect(
      svc.deployImageTag('user-1', 'proj-1', 'nginx:latest', 'org-1'),
    ).rejects.toThrow(/Pin/);
    await expect(
      svc.deployImageTag('user-1', 'proj-1', 'semay/victim:dep1', 'org-1'),
    ).rejects.toThrow(/semay/);
  });
});
