jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));

jest.mock('bullmq', () => ({
  Queue: class {},
  Job: class {},
}));

import { NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

describe('ProjectsService Database Attach Ordering', () => {
  it('attaches requested databaseId BEFORE triggering initial deployment', async () => {
    const callOrder: string[] = [];

    const prismaMock: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => {
          callOrder.push('project.create');
          return { id: 'proj-1', ...data, envVars: [] };
        }),
      },
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ id: 'db-1' }),
      },
    };

    const encryptionMock: any = {
      encrypt: (v: string) => `enc(${v})`,
      decrypt: (v: string) => v.slice(4, -1),
    };

    const deploymentsMock: any = {
      triggerDeployment: jest.fn().mockImplementation(async () => {
        callOrder.push('triggerDeployment');
        return { id: 'dep-1' };
      }),
    };

    const appRunnerMock: any = {};
    const billingMock: any = {
      assertCanCreateProject: jest.fn().mockResolvedValue(undefined),
    };

    const databasesMock: any = {
      attachToProject: jest.fn().mockImplementation(async () => {
        callOrder.push('attachToProject');
        return { success: true, keyName: 'DATABASE_URL' };
      }),
    };

    const svc = new ProjectsService(
      prismaMock,
      encryptionMock,
      deploymentsMock,
      appRunnerMock,
      billingMock,
      undefined,
      databasesMock,
    );

    await svc.create(
      'user-1',
      {
        name: 'myshop-api',
        framework: 'nestjs',
        appType: 'BACKEND',
        databaseId: 'db-1',
      },
      'org-1',
    );

    expect(callOrder).toEqual([
      'project.create',
      'attachToProject',
      'triggerDeployment',
    ]);
    expect(databasesMock.attachToProject).toHaveBeenCalledWith(
      'user-1',
      'db-1',
      'proj-1',
      'org-1',
    );
  });

  it('rejects unknown/foreign databaseId before creating the project', async () => {
    const prismaMock: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const svc = new ProjectsService(
      prismaMock,
      { encrypt: (v: string) => v } as any,
      { triggerDeployment: jest.fn() } as any,
      {} as any,
      { assertCanCreateProject: jest.fn().mockResolvedValue(undefined) } as any,
    );

    await expect(
      svc.create(
        'user-1',
        { name: 'bad-proj', framework: 'nestjs', databaseId: 'foreign-db' },
        'org-1',
      ),
    ).rejects.toThrow(NotFoundException);
    expect(prismaMock.project.create).not.toHaveBeenCalled();
  });

  it('excludes STOPPED projects from running counts/metrics and fetches newest metrics in chronological order', async () => {
    const tOld = new Date('2026-12-06T10:00:00Z');
    const tNew = new Date('2026-12-06T12:00:00Z');
    const findMetricMock = jest.fn().mockResolvedValue([
      {
        projectId: 'proj-2',
        cpuPercent: 20,
        memoryMb: 200,
        memoryLimitMb: 512,
        createdAt: tNew,
      },
      {
        projectId: 'proj-1',
        cpuPercent: 10,
        memoryMb: 100,
        memoryLimitMb: 512,
        createdAt: tNew,
      },
      {
        projectId: 'proj-1',
        cpuPercent: 5,
        memoryMb: 80,
        memoryLimitMb: 512,
        createdAt: tOld,
      },
    ]);

    const prismaMock: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1', role: 'USER' }),
      },
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'proj-1',
            name: 'active-app',
            status: 'ACTIVE',
            containerId: 'ctr-1',
            deployments: [{ id: 'd1', status: 'READY', createdAt: tNew }],
            metrics: [{ cpuPercent: 10, memoryMb: 100, memoryLimitMb: 512 }],
          },
          {
            id: 'proj-stopped',
            name: 'stopped-app',
            status: 'STOPPED',
            containerId: null,
            deployments: [{ id: 'd2', status: 'READY', createdAt: tOld }],
            metrics: [{ cpuPercent: 90, memoryMb: 500, memoryLimitMb: 512 }],
          },
        ]),
      },
      databaseInstance: { findMany: jest.fn().mockResolvedValue([]) },
      storageBucket: { findMany: jest.fn().mockResolvedValue([]) },
      customDomain: { findMany: jest.fn().mockResolvedValue([]) },
      deployment: { findMany: jest.fn().mockResolvedValue([]) },
      containerMetric: { findMany: findMetricMock },
      subscription: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    const appRunnerMock: any = {
      getContainerLogs: jest
        .fn()
        .mockResolvedValue(['2026-12-06T12:00:00Z server listening']),
    };

    const svc = new ProjectsService(
      prismaMock,
      { encrypt: (v: string) => v } as any,
      {} as any,
      appRunnerMock,
      {} as any,
    );

    const overview = await svc.getOverviewMetrics('user-1', '24h', 'org-1');
    expect(overview.counts.runningDeployments).toBe(1);
    expect(overview.monitoring.activeContainers).toBe(1);
    expect(overview.resources.cpuPercent).toBe(10);

    const summary = await svc.getMetricsSummary(
      'user-1',
      '24h',
      'all',
      'org-1',
    );
    expect(findMetricMock).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: { createdAt: 'desc' },
        take: 240,
      }),
    );
    expect(summary.series).toHaveLength(2);
    expect(summary.series[0].createdAt).toBe(tOld.toISOString());
    expect(summary.series[1]).toEqual({
      cpuPercent: 15,
      memoryMb: 300,
      memoryLimitMb: 1024,
      createdAt: tNew.toISOString(),
    });

    const logs = await svc.getMetricsLogs('user-1', '24h', 'proj-1', 'org-1');
    expect(appRunnerMock.getContainerLogs).toHaveBeenCalledWith('ctr-1', 60);
    expect(logs.containerLogs[0].lines).toEqual([
      '2026-12-06T12:00:00Z server listening',
    ]);
  });

  it('skips overlapping collectAllContainerMetrics ticks while an earlier tick is in flight', async () => {
    let releaseFindMany!: () => void;
    const findManyPromise = new Promise<any[]>((resolve) => {
      releaseFindMany = () => resolve([]);
    });
    const projectFindMany = jest
      .fn()
      .mockReturnValueOnce(findManyPromise)
      .mockResolvedValueOnce([]);

    const svc = new ProjectsService(
      { project: { findMany: projectFindMany } } as any,
      { encrypt: (v: string) => v } as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const firstTick = svc.collectAllContainerMetrics();
    const secondTick = svc.collectAllContainerMetrics();
    await secondTick;
    expect(projectFindMany).toHaveBeenCalledTimes(1);

    releaseFindMany();
    await firstTick;

    await svc.collectAllContainerMetrics();
    expect(projectFindMany).toHaveBeenCalledTimes(2);
  });

  it('scopes env vars by [projectId, key, environment], supports DEVELOPMENT, and masks secrets in findOne', async () => {
    const envStore: any[] = [];
    const prismaMock: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'u1', role: 'USER' }),
      },
      project: {
        findFirst: jest.fn().mockImplementation(async () => ({
          id: 'proj-env-1',
          name: 'env-app',
          ownerId: 'u1',
          organizationId: 'org-1',
          deployments: [],
          domains: [],
          envVars: envStore,
        })),
      },
      environmentVariable: {
        upsert: jest.fn(async ({ where, create, update }: any) => {
          const existing = envStore.find(
            (e) =>
              e.projectId === where.projectId_key_environment.projectId &&
              e.key === where.projectId_key_environment.key &&
              e.environment === where.projectId_key_environment.environment,
          );
          if (existing) {
            Object.assign(existing, update);
            return existing;
          }
          const created = { id: `ev-${envStore.length + 1}`, ...create };
          envStore.push(created);
          return created;
        }),
      },
    };
    const encMock: any = {
      encrypt: (v: string) => `enc:v1:${v}`,
      decrypt: (v: string) => v.replace('enc:v1:', ''),
    };

    const svc = new ProjectsService(
      prismaMock,
      encMock,
      {} as any,
      {} as any,
      {} as any,
    );

    const devSaved = await svc.addOrUpdateEnvVar(
      'u1',
      'proj-env-1',
      'API_URL',
      'http://localhost:4000',
      true,
      'DEVELOPMENT',
      'org-1',
    );
    expect(devSaved.environment).toBe('DEVELOPMENT');
    expect(devSaved.value).toBe('••••••••');

    await svc.addOrUpdateEnvVar(
      'u1',
      'proj-env-1',
      'API_URL',
      'https://api.semay.et',
      true,
      'PRODUCTION',
      'org-1',
    );
    await svc.addOrUpdateEnvVar(
      'u1',
      'proj-env-1',
      'PUBLIC_FLAG',
      'enabled',
      false,
      'ALL',
      'org-1',
    );

    expect(envStore).toHaveLength(3);
    const project: any = await svc.findOne(
      'u1',
      'proj-env-1',
      'org-1',
      'DEVELOPER',
    );
    const devEntry = project.envVars.find(
      (v: any) => v.environment === 'DEVELOPMENT',
    );
    const prodEntry = project.envVars.find(
      (v: any) => v.environment === 'PRODUCTION',
    );
    const publicEntry = project.envVars.find(
      (v: any) => v.key === 'PUBLIC_FLAG',
    );
    expect(devEntry?.value).toBe('••••••••');
    expect(devEntry?.masked).toBe(true);
    expect(prodEntry?.value).toBe('••••••••');
    expect(publicEntry?.value).toBe('enabled');
    expect(publicEntry?.masked).toBe(false);
  });

  it('returns the created project with initialDeploymentError when the build queue is down', async () => {
    const prismaMock: any = {
      project: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockImplementation(async ({ data }) => ({
          id: 'proj-queue-down',
          ...data,
          envVars: [],
        })),
      },
    };
    const svc = new ProjectsService(
      prismaMock,
      { encrypt: (v: string) => v } as any,
      {
        triggerDeployment: jest
          .fn()
          .mockRejectedValue(
            new Error(
              'Could not enqueue the deployment. The build queue is unavailable; try again shortly.',
            ),
          ),
      } as any,
      {} as any,
      { assertCanCreateProject: jest.fn().mockResolvedValue(undefined) } as any,
    );
    const created: any = await svc.create(
      'user-1',
      { name: 'queue-down-app', framework: 'nextjs' } as any,
      'org-1',
    );
    expect(created.id).toBe('proj-queue-down');
    expect(created.initialDeploymentError).toMatch(
      /build queue is unavailable/,
    );
  });
});
