import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ActivityService } from '../activity/activity.service';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';

describe('Super Admin (SRS 3.16)', () => {
  describe('AdminGuard', () => {
    const guard = new AdminGuard();
    const ctxWithRole = (role?: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ user: role ? { id: 'u1', role } : undefined }),
        }),
      }) as any;

    it('allows SUPER_ADMIN only and rejects USER or legacy ADMIN', () => {
      expect(guard.canActivate(ctxWithRole('SUPER_ADMIN'))).toBe(true);
      expect(() => guard.canActivate(ctxWithRole('ADMIN'))).toThrow(
        ForbiddenException,
      );
      expect(() => guard.canActivate(ctxWithRole('USER'))).toThrow(
        ForbiddenException,
      );
      expect(() => guard.canActivate(ctxWithRole())).toThrow(
        ForbiddenException,
      );
    });
  });

  function buildAdminService(overrides: Record<string, any> = {}) {
    const recordAudit = jest.fn().mockResolvedValue(undefined);
    const prisma: any = {
      user: {
        count: jest.fn().mockResolvedValue(5),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      refreshToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      project: {
        count: jest.fn().mockResolvedValue(3),
        findUnique: jest.fn(),
        update: jest.fn(),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { cpuLimit: 1.5, memoryLimitMb: 1536, replicas: 3 },
          _count: { _all: 3 },
        }),
        groupBy: jest
          .fn()
          .mockResolvedValue([
            { framework: 'nextjs', status: 'ACTIVE', _count: { _all: 2 } },
          ]),
      },
      deployment: { count: jest.fn().mockResolvedValue(10) },
      databaseInstance: {
        count: jest.fn().mockResolvedValue(2),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { cpuLimit: 1, memoryLimitMb: 1024, storageUsedMb: 2048 },
          _count: { _all: 2 },
        }),
      },
      storageBucket: {
        count: jest.fn().mockResolvedValue(1),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { sizeMb: 500, usedMb: 12 },
          _count: { _all: 1 },
        }),
      },
      cloudPod: {
        count: jest.fn().mockResolvedValue(1),
        aggregate: jest.fn().mockResolvedValue({
          _sum: { cpuLimit: 0.5, memoryMb: 512 },
          _count: { _all: 1 },
        }),
      },
      backgroundWorker: { count: jest.fn().mockResolvedValue(1) },
      containerMetric: {
        aggregate: jest.fn().mockResolvedValue({
          _avg: { cpuPercent: 12.5, memoryMb: 256 },
          _count: { _all: 20 },
        }),
      },
      paymentTransaction: {
        aggregate: jest.fn().mockResolvedValue({ _sum: { amountEtb: 4500 } }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      supportTicket: {
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      notification: { create: jest.fn().mockResolvedValue({}) },
      platformAnnouncement: {
        count: jest.fn().mockResolvedValue(1),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
      subscription: {
        count: jest.fn().mockResolvedValue(2),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      plan: {
        findUnique: jest.fn(),
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'pro', name: 'Pro', priceEtb: 1500 }]),
        update: jest.fn(),
      },
      systemSetting: {
        findMany: jest.fn().mockResolvedValue([]),
        upsert: jest.fn().mockResolvedValue({}),
      },
      securityAuditReport: {
        groupBy: jest
          .fn()
          .mockResolvedValue([{ severity: 'PASS', _count: { _all: 4 } }]),
      },
      ...overrides,
    };
    const activity = { recordAudit } as unknown as ActivityService;
    const appRunner: any = {
      stopApp: jest.fn().mockResolvedValue(undefined),
      removeProjectProxyRoute: jest.fn().mockResolvedValue(undefined),
    };
    return {
      service: new AdminService(prisma, activity, appRunner),
      prisma,
      recordAudit,
      appRunner,
    };
  }

  it('suspends a USER, revokes refresh tokens, and prevents suspending SUPER_ADMIN', async () => {
    const { service, prisma, recordAudit } = buildAdminService();
    prisma.user.findUnique
      .mockResolvedValueOnce({
        id: 'sa-1',
        role: 'SUPER_ADMIN',
        email: 'superadmin@gmail.com',
      })
      .mockResolvedValueOnce({
        id: 'u-1',
        role: 'USER',
        email: 'dev@semay.et',
      });
    prisma.user.update.mockResolvedValue({
      id: 'u-1',
      email: 'dev@semay.et',
      role: 'USER',
      status: 'SUSPENDED',
    });

    await expect(
      service.updateUserStatus('sa-other', 'a@b.com', 'sa-1', 'SUSPENDED'),
    ).rejects.toThrow(BadRequestException);

    const updated = await service.updateUserStatus(
      'sa-other',
      'a@b.com',
      'u-1',
      'SUSPENDED',
    );
    expect(updated.status).toBe('SUSPENDED');
    expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_SUSPENDED', category: 'admin' }),
    );
  });

  it('handles project oversight, support ticket notifications, announcements, and reports', async () => {
    const { service, prisma, recordAudit, appRunner } = buildAdminService();
    prisma.project.findUnique.mockResolvedValue({ id: 'p1', name: 'my-app' });
    prisma.project.update.mockResolvedValue({
      id: 'p1',
      name: 'my-app',
      status: 'STOPPED',
      archivedAt: null,
    });
    const proj = await service.updateProjectOversight(
      'sa1',
      'sa@gmail.com',
      'p1',
      {
        status: 'STOPPED',
      },
    );
    expect(proj.status).toBe('STOPPED');
    expect(appRunner.stopApp).toHaveBeenCalled();

    prisma.supportTicket.findUnique.mockResolvedValue({
      id: 't1',
      userId: 'u1',
      organizationId: 'o1',
      subject: 'Deploy help',
    });
    prisma.supportTicket.update.mockResolvedValue({
      id: 't1',
      status: 'RESOLVED',
    });
    await service.updateSupportTicket('sa1', 'sa@gmail.com', 't1', {
      status: 'RESOLVED',
      resolutionNote: 'Fixed build env',
    });
    expect(prisma.notification.create).toHaveBeenCalled();

    prisma.platformAnnouncement.create.mockResolvedValue({
      id: 'a1',
      title: 'Maintenance',
      severity: 'MAINTENANCE',
    });
    await service.createAnnouncement('sa1', 'sa@gmail.com', {
      title: 'Maintenance',
      message: 'Window at 02:00 UTC',
      severity: 'MAINTENANCE',
    });

    const csv = await service.exportReportCsv('sa1', 'sa@gmail.com', 'summary');
    expect(csv).toContain('section,key,metric,value');
    expect(csv).toContain('summary,totalRevenueEtb,value,4500');
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'ADMIN_REPORT_GENERATED' }),
    );
  });

  it('counts both FAILED and ERROR deployments in getOverview', async () => {
    const { service, prisma } = buildAdminService();
    await service.getOverview();
    expect(prisma.deployment.count).toHaveBeenCalledWith({
      where: { status: { in: ['FAILED', 'ERROR'] } },
    });
  });

  it('serializes object values when escaping CSV cells', () => {
    const { service } = buildAdminService();

    const csvService = service as unknown as {
      escapeCsvCell(value: unknown): string;
    };
    expect(csvService.escapeCsvCell({ key: 'value' })).toBe(
      '"{""key"":""value""}"',
    );
  });
});
