jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import { ConflictException } from '@nestjs/common';
import { DeploymentsService } from './deployments.service';
import { DeploymentsGateway } from './deployments.gateway';
import { DeploymentProtectionService } from './deployment-protection.service';
import { ProjectsService } from '../projects/projects.service';

function makeDeployments(overrides: any = {}) {
  const prisma: any = {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'proj-1',
        name: 'demo',
        branch: 'main',
        ownerId: 'owner-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
        sourceType: 'GIT',
        archiveKey: 'proj-1/old.zip',
        owner: { accounts: [] },
        ...overrides.project,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    deployment: {
      create: jest
        .fn()
        .mockImplementation(async ({ data }: any) => ({ id: 'dep-new', ...data })),
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest
        .fn()
        .mockImplementation(async ({ data }: any) => ({ id: 'dep-1', ...data })),
    },
  };
  const queue: any = {
    add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    getJob: jest.fn().mockResolvedValue(null),
  };
  const gateway: any = { emitLog: jest.fn(), emitStatus: jest.fn() };
  const activity: any = { recordAudit: jest.fn(), notifyWebhook: jest.fn() };
  const appRunner: any = {
    teardownPreview: jest.fn().mockResolvedValue(undefined),
    stopContainer: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new DeploymentsService(
    prisma,
    { decrypt: jest.fn((v: string) => v) } as any,
    appRunner,
    gateway,
    queue,
    undefined,
    activity,
  );
  return { svc, prisma, queue, gateway, activity, appRunner };
}

describe('Slice A: triggerDeployment honesty', () => {
  it('rejects deploying a STOPPED project (webhook/redeploy must not revive it)', async () => {
    const { svc, queue } = makeDeployments({ project: { status: 'STOPPED' } });
    await expect(
      svc.triggerDeployment('proj-1', {}, 'org-1', 'dev-1'),
    ).rejects.toThrow(/stopped/i);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does not fall back to a stale archive key for a Git-source project', async () => {
    const { svc, prisma } = makeDeployments();
    await svc.triggerDeployment('proj-1', {}, 'org-1', 'dev-1');
    expect(prisma.deployment.create.mock.calls[0][0].data.archiveKey).toBeNull();
  });

  it('uses the stored archive key when the source is ARCHIVE', async () => {
    const { svc, prisma } = makeDeployments({
      project: { sourceType: 'ARCHIVE' },
    });
    await svc.triggerDeployment('proj-1', {}, 'org-1', 'dev-1');
    expect(prisma.deployment.create.mock.calls[0][0].data.archiveKey).toBe(
      'proj-1/old.zip',
    );
  });

  it('audits the actual actor, not the project owner', async () => {
    const { svc, activity } = makeDeployments();
    await svc.triggerDeployment('proj-1', {}, 'org-1', 'dev-1');
    expect(activity.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DEPLOYMENT_TRIGGERED',
        actorUserId: 'dev-1',
      }),
    );
  });
});

describe('Slice A: cancel', () => {
  it('throws Conflict for a terminal deployment instead of success:false', async () => {
    const { svc, prisma } = makeDeployments();
    prisma.deployment.findUnique.mockResolvedValue({
      id: 'dep-1',
      status: 'READY',
      project: { ownerId: 'owner-1', organizationId: 'org-1', name: 'demo' },
    });
    await expect(svc.cancel('dev-1', 'dep-1', 'org-1')).rejects.toThrow(
      ConflictException,
    );
  });

  it('cancelActiveDeployments cancels queued/building rows and removes jobs', async () => {
    const { svc, prisma, queue, gateway } = makeDeployments();
    prisma.deployment.findMany.mockResolvedValue([
      { id: 'dep-q', buildLogs: 'a' },
      { id: 'dep-b', buildLogs: 'b' },
    ]);
    const remove = jest.fn().mockResolvedValue(undefined);
    queue.getJob.mockResolvedValue({ remove });
    const n = await svc.cancelActiveDeployments('proj-1', 'stopped');
    expect(n).toBe(2);
    expect(remove).toHaveBeenCalledTimes(2);
    expect(prisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-q' },
        data: expect.objectContaining({ status: 'CANCELLED' }),
      }),
    );
    expect(gateway.emitStatus).toHaveBeenCalledWith('dep-b', 'CANCELLED');
  });
});

describe('Slice A: rollback guards', () => {
  function rollbackTarget(overrides: any = {}) {
    return {
      id: 'dep-old',
      projectId: 'proj-1',
      status: 'READY',
      environment: 'PRODUCTION',
      imageName: 'semay/demo:dep-old',
      branch: 'main',
      commitHash: 'abc1234',
      project: {
        id: 'proj-1',
        name: 'demo',
        ownerId: 'owner-1',
        organizationId: 'org-1',
        status: 'ACTIVE',
        envVars: [],
        domains: [],
        ...overrides.project,
      },
      ...overrides.deployment,
    };
  }

  it('rejects rollback to a preview deployment', async () => {
    const { svc, prisma } = makeDeployments();
    prisma.deployment.findUnique.mockResolvedValue(
      rollbackTarget({ deployment: { environment: 'PREVIEW' } }),
    );
    await expect(svc.rollback('dev-1', 'dep-old', 'org-1')).rejects.toThrow(
      /production/i,
    );
  });

  it('rejects rollback to a failed deployment', async () => {
    const { svc, prisma } = makeDeployments();
    prisma.deployment.findUnique.mockResolvedValue(
      rollbackTarget({ deployment: { status: 'ERROR' } }),
    );
    await expect(svc.rollback('dev-1', 'dep-old', 'org-1')).rejects.toThrow(
      /READY/,
    );
  });

  it('rejects rollback while the project is stopped', async () => {
    const { svc, prisma } = makeDeployments();
    prisma.deployment.findUnique.mockResolvedValue(
      rollbackTarget({ project: { status: 'STOPPED' } }),
    );
    await expect(svc.rollback('dev-1', 'dep-old', 'org-1')).rejects.toThrow(
      /stopped/i,
    );
  });

  it('rejects image rollback while a production build is active', async () => {
    const { svc, prisma } = makeDeployments();
    prisma.deployment.findUnique.mockResolvedValue(rollbackTarget());
    prisma.deployment.count.mockResolvedValue(1);
    await expect(svc.rollback('dev-1', 'dep-old', 'org-1')).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('Slice A: build worker pickup', () => {
  it('cancels a queued build whose project was stopped meanwhile', async () => {
    const { svc, prisma, gateway } = makeDeployments({
      project: { status: 'STOPPED', envVars: [], domains: [] },
    });
    prisma.deployment.findUnique.mockResolvedValue({
      id: 'dep-1',
      projectId: 'proj-1',
      status: 'QUEUED',
      environment: 'PRODUCTION',
      buildLogs: '',
    });
    await svc.executeBuildJob('proj-1', 'dep-1', 'main');
    expect(prisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'CANCELLED' }),
      }),
    );
    expect(gateway.emitStatus).toHaveBeenCalledWith('dep-1', 'CANCELLED');
  });
});

describe('Slice A: preview cleanup updates rows', () => {
  it('marks torn-down READY previews STOPPED with no URL', async () => {
    const { svc, prisma, appRunner } = makeDeployments();
    prisma.deployment.findMany.mockResolvedValue([
      {
        id: 'dep-p',
        status: 'READY',
        containerId: 'c1',
        url: 'https://pr-1.demo.example',
        prNumber: 1,
        branch: 'feat',
      },
    ]);
    await svc.cleanupAllProjectPreviews('proj-1', 'demo');
    expect(appRunner.teardownPreview).toHaveBeenCalled();
    expect(prisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-p' },
        data: expect.objectContaining({ status: 'STOPPED', url: null }),
      }),
    );
  });
});

describe('Slice A: runtime logs gateway VIEWER rule', () => {
  function makeGateway(role: string) {
    const prisma: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'proj-1',
          ownerId: 'owner-1',
          organizationId: 'org-1',
          containerId: null,
          containerIds: [],
        }),
      },
      organizationMember: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ organizationId: 'org-1', userId: 'u1', role }),
      },
    };
    const gateway = new DeploymentsGateway({} as any, prisma);
    const client: any = {
      id: 'sock-1',
      data: { user: { id: 'u1' } },
      handshake: { headers: {}, auth: {} },
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
    };
    return { gateway, client };
  }

  it('denies VIEWER runtime log streaming (matches REST rule)', async () => {
    const { gateway, client } = makeGateway('VIEWER');
    const res: any = await gateway.handleJoinRuntime(
      { projectId: 'proj-1' },
      client,
    );
    expect(res).toEqual({ ok: false, error: 'Forbidden' });
    expect(client.emit).toHaveBeenCalledWith(
      'runtime:status',
      expect.objectContaining({ streaming: false }),
    );
  });

  it('lets DEVELOPER through authorization (then reports no container)', async () => {
    const { gateway, client } = makeGateway('DEVELOPER');
    await gateway.handleJoinRuntime({ projectId: 'proj-1' }, client);
    expect(client.emit).toHaveBeenCalledWith(
      'runtime:status',
      expect.objectContaining({
        streaming: false,
        reason: expect.stringMatching(/No active container/),
      }),
    );
  });
});

describe('Slice A: deployment protection disable honesty', () => {
  it('reports syncError instead of claiming URLs are public when Caddy cannot be updated', async () => {
    const prev = process.env.CADDY_ADMIN_URL;
    process.env.CADDY_ADMIN_URL = 'http://127.0.0.1:9';
    try {
      const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma: any = {
        project: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'proj-1',
            name: 'demo',
            organizationId: 'org-1',
          }),
        },
        deployment: { findMany: jest.fn().mockResolvedValue([]) },
        systemSetting: {
          findUnique: jest.fn().mockResolvedValue({
            value: {
              enabled: true,
              username: 'preview',
              passwordHash: '$argon2id$fake',
              includeProduction: true,
              updatedAt: new Date().toISOString(),
            },
          }),
          deleteMany,
          upsert: jest.fn(),
        },
      };
      const svc = new DeploymentProtectionService(prisma);
      const status = await svc.setProtection(
        'dev-1',
        'proj-1',
        { enabled: false },
        'org-1',
      );
      expect(status.enabled).toBe(false);
      expect(status.syncError).toMatch(/may still ask for the password/i);
      expect(deleteMany).toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.CADDY_ADMIN_URL;
      else process.env.CADDY_ADMIN_URL = prev;
    }
  });
});

describe('Slice A: project stop/start/restart', () => {
  function makeProjects(projectRow: any, deploymentsOverrides: any = {}) {
    const prisma: any = {
      project: {
        findFirst: jest.fn().mockResolvedValue(projectRow),
        update: jest
          .fn()
          .mockImplementation(async ({ data }: any) => ({
            ...projectRow,
            ...data,
          })),
      },
    };
    const deployments: any = {
      cancelActiveDeployments: jest.fn().mockResolvedValue(0),
      cleanupAllProjectPreviews: jest.fn().mockResolvedValue(0),
      triggerDeployment: jest.fn().mockResolvedValue({ id: 'dep-1' }),
      ...deploymentsOverrides,
    };
    const appRunner: any = {
      stopApp: jest.fn().mockResolvedValue(undefined),
      removeProjectProxyRoute: jest.fn().mockResolvedValue(undefined),
    };
    const activity: any = { recordAudit: jest.fn() };
    const svc = new ProjectsService(
      prisma,
      { decrypt: (v: string) => v } as any,
      deployments,
      appRunner,
      {} as any,
      activity,
    );
    return { svc, prisma, deployments, appRunner, activity };
  }

  const base = {
    id: 'proj-1',
    name: 'demo',
    branch: 'main',
    ownerId: 'owner-1',
    organizationId: 'org-1',
    status: 'ACTIVE',
    containerId: 'c1',
    containerIds: ['c1'],
    archivedAt: null,
  };

  it('stop cancels builds, tears down previews, and audits', async () => {
    const { svc, deployments, activity } = makeProjects({ ...base });
    const res = await svc.stop('dev-1', 'proj-1', 'org-1');
    expect(deployments.cancelActiveDeployments).toHaveBeenCalled();
    expect(deployments.cleanupAllProjectPreviews).toHaveBeenCalled();
    expect(activity.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PROJECT_STOPPED', actorUserId: 'dev-1' }),
    );
    expect(res.message).toMatch(/has been stopped/);
  });

  it('stop on an already-stopped project says so instead of fake success', async () => {
    const { svc } = makeProjects({
      ...base,
      status: 'STOPPED',
      containerId: null,
      containerIds: [],
    });
    const res = await svc.stop('dev-1', 'proj-1', 'org-1');
    expect(res.message).toMatch(/already stopped/);
  });

  it('start reverts to STOPPED when the deployment is rejected', async () => {
    const { svc, prisma } = makeProjects(
      { ...base, status: 'STOPPED', containerId: null, containerIds: [] },
      {
        triggerDeployment: jest
          .fn()
          .mockRejectedValue(new Error('quota reached')),
      },
    );
    await expect(svc.start('dev-1', 'proj-1', 'org-1')).rejects.toThrow(
      /quota/,
    );
    const updates = prisma.project.update.mock.calls.map((c: any) => c[0].data);
    expect(updates).toEqual([{ status: 'ACTIVE' }, { status: 'STOPPED' }]);
  });

  it('start passes organization and actor to the deployment', async () => {
    const { svc, deployments } = makeProjects({
      ...base,
      status: 'STOPPED',
      containerId: null,
      containerIds: [],
    });
    await svc.start('dev-1', 'proj-1', 'org-1');
    expect(deployments.triggerDeployment).toHaveBeenCalledWith(
      'proj-1',
      expect.objectContaining({ environment: 'PRODUCTION' }),
      'org-1',
      'dev-1',
    );
  });

  it('start on a running project and restart on a stopped project are rejected', async () => {
    const { svc } = makeProjects({ ...base });
    await expect(svc.start('dev-1', 'proj-1', 'org-1')).rejects.toThrow(
      /not stopped/i,
    );
    const { svc: svc2 } = makeProjects({ ...base, status: 'STOPPED' });
    await expect(svc2.restart('dev-1', 'proj-1', 'org-1')).rejects.toThrow(
      /stopped/i,
    );
  });
});
