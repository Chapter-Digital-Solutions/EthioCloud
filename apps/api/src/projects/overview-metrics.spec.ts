jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import { BadRequestException } from '@nestjs/common';
import { ProjectsService } from './projects.service';

function makeSvc(overrides: any = {}) {
  const prisma: any = {
    project: { findMany: jest.fn().mockResolvedValue([]) },
    databaseInstance: { findMany: jest.fn().mockResolvedValue([]) },
    storageBucket: { findMany: jest.fn().mockResolvedValue([]) },
    customDomain: { findMany: jest.fn().mockResolvedValue([]) },
    deployment: { findMany: jest.fn().mockResolvedValue([]) },
    ...overrides,
  };
  const svc = new ProjectsService(
    prisma,
    { encrypt: (v: string) => v } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  return { svc, prisma };
}

describe('Overview metrics resilience', () => {
  it('empty workspace returns real zeros, no unavailable sections', async () => {
    const { svc } = makeSvc();
    for (const range of ['1h', '24h', '7d']) {
      const r = await svc.getOverviewMetrics('user-1', range, 'org-1');
      expect(r.counts).toEqual({
        totalApplications: 0,
        runningDeployments: 0,
        databases: 0,
        domains: 0,
      });
      expect(r.unavailable).toEqual([]);
      expect(r.deploymentActivity.every((d: any) => d.count === 0)).toBe(true);
    }
  });

  it('seeded workspace counts match DB rows', async () => {
    const now = new Date();
    const { svc } = makeSvc({
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p1', name: 'app', status: 'ACTIVE', containerId: 'c1',
            cpuLimit: 0.5, replicas: 1,
            deployments: [{ id: 'd1', status: 'READY', createdAt: now }],
            metrics: [{ cpuPercent: 20, memoryMb: 100, memoryLimitMb: 512 }],
          },
        ]),
      },
      databaseInstance: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'db1', name: 'db', type: 'POSTGRES', status: 'ACTIVE', createdAt: now },
        ]),
      },
      deployment: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'd1', status: 'READY', createdAt: now, project: { name: 'app' } },
          { id: 'd2', status: 'ERROR', createdAt: now, project: { name: 'app' } },
        ]),
      },
    });
    const r = await svc.getOverviewMetrics('user-1', '7d', 'org-1');
    expect(r.counts.totalApplications).toBe(1);
    expect(r.counts.runningDeployments).toBe(1);
    expect(r.counts.databases).toBe(1);
    expect(r.monitoring.successRate).toBe(50);
    expect(r.unavailable).toEqual([]);
  });

  it('one failing section degrades independently, never 500s, count is null not zero', async () => {
    const { svc } = makeSvc({
      customDomain: {
        findMany: jest
          .fn()
          .mockRejectedValue(new Error('column custom_domains.redirect_to does not exist')),
      },
      storageBucket: {
        findMany: jest.fn().mockRejectedValue(new Error('relation missing')),
      },
    });
    const r = await svc.getOverviewMetrics('user-1', '7d', 'org-1');
    expect(r.unavailable).toEqual(expect.arrayContaining(['domains', 'storage']));
    expect(r.counts.domains).toBeNull();
    expect(r.counts.totalApplications).toBe(0);
    expect(r.resources.storagePercent).toBeNull();
    expect(r.domains).toEqual([]);
  });

  it('projects query failure marks counts/resources unknown', async () => {
    const { svc } = makeSvc({
      project: { findMany: jest.fn().mockRejectedValue(new Error('db down')) },
    });
    const r = await svc.getOverviewMetrics('user-1', '7d', 'org-1');
    expect(r.unavailable).toContain('projects');
    expect(r.counts.totalApplications).toBeNull();
    expect(r.resources.cpuPercent).toBeNull();
    expect(r.monitoring.activeContainers).toBeNull();
  });

  it('invalid range is a clear 400, not a silent default', async () => {
    const { svc } = makeSvc();
    await expect(svc.getOverviewMetrics('user-1', 'bogus', 'org-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('queries are scoped to the workspace (tenant isolation)', async () => {
    const { svc, prisma } = makeSvc();
    await svc.getOverviewMetrics('user-1', '7d', 'org-42');
    expect(prisma.project.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: 'org-42' }),
      }),
    );
    expect(prisma.databaseInstance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: 'org-42' } }),
    );
  });
});
