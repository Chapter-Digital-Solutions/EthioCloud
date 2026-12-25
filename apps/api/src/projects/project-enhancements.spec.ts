jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { ProxyService } from '../domains/proxy.service';

describe('ProjectsService Archiving, Tags & Horizontal Scaling', () => {
  const encryptionMock: any = {
    encrypt: (v: string) => `enc(${v})`,
    decrypt: (v: string) => v.replace(/^enc\((.*)\)$/, '$1'),
  };

  it('archives and unarchives projects without deleting project, DBs, or deployments', async () => {
    const projectRow: any = {
      id: 'proj-arch-1',
      name: 'billing-api',
      ownerId: 'user-1',
      organizationId: 'org-1',
      status: 'ACTIVE',
      archivedAt: null,
      containerId: 'ctr-1',
      containerIds: ['ctr-1', 'ctr-2'],
    };

    const prismaMock: any = {
      project: {
        findFirst: jest.fn().mockImplementation(async () => projectRow),
        update: jest.fn().mockImplementation(async ({ data }) => {
          Object.assign(projectRow, data);
          return projectRow;
        }),
        delete: jest.fn(),
      },
    };

    const appRunnerMock: any = {
      stopApp: jest.fn().mockResolvedValue(undefined),
      removeProjectProxyRoute: jest.fn().mockResolvedValue(undefined),
    };

    const svc = new ProjectsService(
      prismaMock,
      encryptionMock,
      {} as any,
      appRunnerMock,
      {} as any,
    );

    const archivedRes = await svc.archive('user-1', 'proj-arch-1', 'org-1');
    expect(archivedRes.success).toBe(true);
    expect(projectRow.status).toBe('ARCHIVED');
    expect(projectRow.archivedAt).toBeInstanceOf(Date);
    expect(projectRow.containerId).toBeNull();
    expect(projectRow.containerIds).toEqual([]);
    expect(appRunnerMock.stopApp).toHaveBeenCalledWith('proj-arch-1', 'ctr-1', [
      'ctr-1',
      'ctr-2',
    ]);
    expect(appRunnerMock.removeProjectProxyRoute).toHaveBeenCalledWith(
      'billing-api',
    );
    expect(prismaMock.project.delete).not.toHaveBeenCalled();

    const unarchivedRes = await svc.unarchive('user-1', 'proj-arch-1', 'org-1');
    expect(unarchivedRes.success).toBe(true);
    expect(projectRow.archivedAt).toBeNull();
    expect(projectRow.status).toBe('STOPPED');
  });

  it('normalizes, adds, removes, and filters project tags', async () => {
    const projectRow: any = {
      id: 'proj-tag-1',
      name: 'edge-service',
      ownerId: 'user-1',
      organizationId: 'org-1',
      tags: ['api'],
    };

    const findManyCalls: any[] = [];
    const prismaMock: any = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'user-1', role: 'USER' }),
      },
      project: {
        findFirst: jest.fn().mockResolvedValue(projectRow),
        update: jest.fn().mockImplementation(async ({ data }) => {
          projectRow.tags = data.tags;
          return projectRow;
        }),
        findMany: jest.fn().mockImplementation(async (args) => {
          findManyCalls.push(args);
          return [projectRow];
        }),
      },
    };

    const svc = new ProjectsService(
      prismaMock,
      encryptionMock,
      {} as any,
      {} as any,
      {} as any,
    );

    await svc.addTags(
      'user-1',
      'proj-tag-1',
      [' Production ', 'API', 'payments!!'],
      'org-1',
    );
    expect(projectRow.tags).toEqual(['api', 'production', 'payments']);

    await svc.removeTag('user-1', 'proj-tag-1', 'production', 'org-1');
    expect(projectRow.tags).toEqual(['api', 'payments']);

    await svc.findAll('user-1', 'org-1', { archived: 'false', tag: 'API' });
    expect(findManyCalls[0].where).toMatchObject({
      archivedAt: null,
      tags: { hasEvery: ['api'] },
    });

    await svc.findArchived('user-1', 'org-1');
    expect(findManyCalls[1].where).toMatchObject({
      archivedAt: { not: null },
    });
  });

  it('enforces scaling bounds, CRON_JOB restriction, and per-replica billing resource caps', async () => {
    const projectRow: any = {
      id: 'proj-scale-1',
      name: 'web-api',
      appType: 'BACKEND',
      ownerId: 'user-1',
      organizationId: 'org-1',
      status: 'ACTIVE',
      archivedAt: null,
      cpuLimit: 0.5,
      memoryLimitMb: 512,
      replicas: 1,
      minReplicas: 1,
      maxReplicas: 4,
      containerId: 'ctr-1',
      containerIds: ['ctr-1'],
      envVars: [],
      domains: [],
      deployments: [
        { id: 'dep-1', imageName: 'semay/web-api:dep-1', status: 'READY' },
      ],
    };

    const prismaMock: any = {
      project: {
        findFirst: jest.fn().mockResolvedValue(projectRow),
        update: jest.fn().mockResolvedValue(projectRow),
      },
      deployment: { update: jest.fn().mockResolvedValue({}) },
    };

    const billingMock: any = {
      assertProjectResourceLimits: jest.fn().mockResolvedValue(undefined),
    };
    const appRunnerMock: any = {
      scaleRunningReplicas: jest.fn().mockResolvedValue({
        url: 'http://web-api.localhost:8080',
        containerId: 'ctr-1',
        containerIds: ['ctr-1', 'ctr-2'],
        imageName: 'semay/web-api:dep-1',
        ports: [4001, 4002],
      }),
    };

    const svc = new ProjectsService(
      prismaMock,
      encryptionMock,
      {} as any,
      appRunnerMock,
      billingMock,
    );

    const res = await svc.scale(
      'user-1',
      'proj-scale-1',
      { replicas: 2, minReplicas: 1, maxReplicas: 4 },
      'org-1',
    );
    expect(res.scaledLive).toBe(true);
    expect(res.containerIds).toEqual(['ctr-1', 'ctr-2']);
    expect(billingMock.assertProjectResourceLimits).toHaveBeenCalledWith(
      'user-1',
      1024, // 2 * 512MB
      1.0, // 2 * 0.5 vCPU
      'org-1',
    );

    // Out of bounds replicas rejected
    await expect(
      svc.scale(
        'user-1',
        'proj-scale-1',
        { replicas: 5, minReplicas: 1, maxReplicas: 3 },
        'org-1',
      ),
    ).rejects.toThrow(BadRequestException);

    // Plan ceiling enforced across replicas
    billingMock.assertProjectResourceLimits.mockRejectedValueOnce(
      new ForbiddenException('Exceeds plan limit'),
    );
    await expect(
      svc.scale('user-1', 'proj-scale-1', { replicas: 3 }, 'org-1'),
    ).rejects.toThrow(ForbiddenException);

    // CRON_JOB rejected for multi-replica scaling
    projectRow.appType = 'CRON_JOB';
    await expect(
      svc.scale('user-1', 'proj-scale-1', { replicas: 2 }, 'org-1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('configures Caddy round_robin load balancing and active health checks for multi-replica routes', async () => {
    const proxy = new ProxyService();
    const caddyCalls: Array<{ method: string; path: string; body?: any }> = [];
    jest.spyOn(proxy, 'ensureCaddyServer').mockResolvedValue(true);
    jest
      .spyOn(proxy as any, 'caddyRequest')
      .mockImplementation(async (...args: any[]) => {
        const [method, endpointPath, body] = args as [string, string, any];
        caddyCalls.push({ method, path: endpointPath, body });
        return { ok: true, status: 200, text: '' };
      });

    const ok = await proxy.registerRoute('scale-demo.localhost', [4010, 4011], {
      healthCheckPath: '/health',
    });
    expect(ok).toBe(true);

    const postCall = caddyCalls.find((c) => c.method === 'POST');
    expect(postCall?.body?.handle?.[0]).toMatchObject({
      handler: 'reverse_proxy',
      upstreams: [
        { dial: 'host.docker.internal:4010' },
        { dial: 'host.docker.internal:4011' },
      ],
      load_balancing: { selection_policy: { policy: 'round_robin' } },
      health_checks: {
        active: { uri: '/health', interval: '15s', timeout: '3s' },
        passive: { fail_duration: '30s', max_fails: 3 },
      },
    });
  });
});
