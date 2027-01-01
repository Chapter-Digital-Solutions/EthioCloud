import { inspect } from 'node:util';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { execFile } from 'child_process';
import * as net from 'net';
import * as os from 'os';
import { ActivityService } from '../activity/activity.service';
import { PrismaService } from '../common/prisma/prisma.service';
import type { AppRunnerService } from '../deployments/app-runner.service';
import type { DeploymentsService } from '../deployments/deployments.service';
import { Inject } from '@nestjs/common';
import { EmailService } from '../common/email/email.service';

export const ADMIN_APP_RUNNER = 'ADMIN_APP_RUNNER';
export const ADMIN_DEPLOYMENTS = 'ADMIN_DEPLOYMENTS';
import {
  AdminUpdatePlanDto,
  AdminUpdateProjectDto,
  AdminUpdateSubscriptionDto,
  AdminUpdateSupportTicketDto,
  AdminUpsertPlanDto,
  CreateAnnouncementDto,
  UpdateAnnouncementDto,
  UpdateSystemConfigDto,
} from './dto/admin.dto';

export interface ServiceProbeResult {
  name: string;
  status: 'HEALTHY' | 'DEGRADED' | 'DOWN' | 'UNCONFIGURED';
  latencyMs: number | null;
  detail: string;
}

const DEFAULT_SYSTEM_CONFIG = {
  maintenanceMode: false,
  signupsEnabled: true,
  requireEmailVerification: true,
  defaultCpuLimit: 0.5,
  defaultMemoryLimitMb: 512,
  supportEmail: 'atoradepuda694@gmail.com',
};

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
    @Optional()
    @Inject(ADMIN_APP_RUNNER)
    private readonly appRunner?: AppRunnerService,
    @Optional()
    @Inject(ADMIN_DEPLOYMENTS)
    private readonly deployments?: DeploymentsService,
    @Optional() private readonly email?: EmailService,
  ) {}

  private async audit(
    actorUserId: string,
    actorEmail: string | undefined,
    action: string,
    title: string,
    subtitle: string,
  ) {
    if (!this.activity) return;
    await this.activity.recordAudit({
      actorUserId,
      actorEmail,
      category: 'admin',
      action,
      title,
      subtitle,
    });
  }

  // 1. Overview
  async getOverview() {
    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      totalProjects,
      activeProjects,
      totalDeployments,
      readyDeployments,
      failedDeployments,
      totalDatabases,
      totalBuckets,
      revenueAgg,
      openTickets,
      activeAnnouncements,
      activeSubscriptions,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: 'ACTIVE' } }),
      this.prisma.user.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.project.count(),
      this.prisma.project.count({
        where: { status: 'ACTIVE', archivedAt: null },
      }),
      this.prisma.deployment.count(),
      this.prisma.deployment.count({ where: { status: 'READY' } }),
      this.prisma.deployment.count({
        where: { status: { in: ['FAILED', 'ERROR'] } },
      }),
      this.prisma.databaseInstance.count(),
      this.prisma.storageBucket.count(),
      this.prisma.paymentTransaction.aggregate({
        where: { status: 'SUCCESS' },
        _sum: { amountEtb: true },
      }),
      this.prisma.supportTicket.count({
        where: { status: { in: ['OPEN', 'IN_PROGRESS'] } },
      }),
      this.prisma.platformAnnouncement.count({ where: { active: true } }),
      this.prisma.subscription.count({ where: { status: 'ACTIVE' } }),
    ]);

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        suspended: suspendedUsers,
      },
      projects: {
        total: totalProjects,
        active: activeProjects,
      },
      deployments: {
        total: totalDeployments,
        ready: readyDeployments,
        failed: failedDeployments,
      },
      databases: totalDatabases,
      buckets: totalBuckets,
      revenueEtb: revenueAgg._sum.amountEtb || 0,
      openTickets,
      activeAnnouncements,
      activeSubscriptions,
    };
  }

  // 2. User Management (FR-ADM-001, FR-ADM-002)
  async listUsers(search?: string, status?: string, page = 1, limit = 100) {
    const q = search?.trim();
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
    const safePage = Math.max(Number(page) || 1, 1);
    return this.prisma.user.findMany({
      where: {
        ...(status && status !== 'ALL' ? { status } : {}),
        ...(q
          ? {
              OR: [
                { email: { contains: q, mode: 'insensitive' } },
                { firstName: { contains: q, mode: 'insensitive' } },
                { lastName: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        status: true,
        emailVerified: true,
        twoFactorEnabled: true,
        createdAt: true,
        _count: {
          select: {
            projects: true,
            databases: true,
            buckets: true,
            memberships: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
  }

  async updateUserStatus(
    adminId: string,
    adminEmail: string | undefined,
    targetUserId: string,
    status: 'ACTIVE' | 'SUSPENDED',
  ) {
    if (adminId === targetUserId && status === 'SUSPENDED') {
      throw new BadRequestException(
        'You cannot suspend your own super admin account.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, role: true, email: true },
    });
    if (!user) {
      throw new NotFoundException('User not found.');
    }
    if (user.role === 'SUPER_ADMIN' && status === 'SUSPENDED') {
      throw new BadRequestException('Cannot suspend a SUPER_ADMIN account.');
    }

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: { status },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
      },
    });

    if (status === 'SUSPENDED') {
      await this.prisma.refreshToken.updateMany({
        where: { userId: targetUserId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    await this.audit(
      adminId,
      adminEmail,
      status === 'SUSPENDED' ? 'USER_SUSPENDED' : 'USER_ACTIVATED',
      status === 'SUSPENDED'
        ? 'User suspended by super admin'
        : 'User restored by super admin',
      `${updated.email} -> ${status}`,
    );

    return updated;
  }

  async verifyUserEmail(
    adminId: string,
    adminEmail: string | undefined,
    targetUserId: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true },
    });
    if (!user) throw new NotFoundException('User not found.');

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: { emailVerified: true },
      select: { id: true, email: true, emailVerified: true },
    });

    await this.audit(
      adminId,
      adminEmail,
      'USER_EMAIL_VERIFIED',
      'User email verified by super admin',
      updated.email,
    );

    return updated;
  }

  // 3. Project Oversight
  async listProjects(search?: string, status?: string, page = 1, limit = 100) {
    const q = search?.trim();
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
    const safePage = Math.max(Number(page) || 1, 1);
    return this.prisma.project.findMany({
      where: {
        ...(status === 'ARCHIVED'
          ? { archivedAt: { not: null } }
          : status && status !== 'ALL'
            ? { status, archivedAt: null }
            : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' } },
                { owner: { email: { contains: q, mode: 'insensitive' } } },
              ],
            }
          : {}),
      },
      select: {
        id: true,
        name: true,
        framework: true,
        branch: true,
        status: true,
        cpuLimit: true,
        memoryLimitMb: true,
        replicas: true,
        archivedAt: true,
        createdAt: true,
        owner: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        organization: { select: { id: true, name: true, slug: true } },
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { id: true, status: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
  }

  async updateProjectOversight(
    adminId: string,
    adminEmail: string | undefined,
    projectId: string,
    dto: AdminUpdateProjectDto,
  ) {
    const existing = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        status: true,
        branch: true,
        containerId: true,
        containerIds: true,
        archivedAt: true,
      },
    });
    if (!existing) throw new NotFoundException('Project not found.');

    const wantsStop = dto.status === 'STOPPED' || dto.archived === true;
    const wantsStart = dto.status === 'ACTIVE' && dto.archived !== true;

    if (wantsStop) {
      // Actually stop containers and remove routing; never just flip a flag.
      if (!this.appRunner) {
        throw new BadRequestException(
          'Container runtime is unavailable; project was not stopped.',
        );
      }
      await this.appRunner.stopApp(
        projectId,
        existing.containerId,
        existing.containerIds,
      );
      await this.appRunner.removeProjectProxyRoute(existing.name);
    }

    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.archived !== undefined
          ? {
              archivedAt: dto.archived ? new Date() : null,
              ...(dto.archived ? { status: 'ARCHIVED' } : {}),
            }
          : {}),
        ...(wantsStop ? { containerId: null, containerIds: [] } : {}),
      },
      select: { id: true, name: true, status: true, archivedAt: true },
    });

    let deploymentId: string | undefined;
    if (wantsStart && !existing.containerId) {
      if (!this.deployments) {
        throw new BadRequestException(
          'Deployment runtime is unavailable; project was not started.',
        );
      }
      const deployment = await this.deployments.triggerDeployment(projectId, {
        branch: existing.branch || 'main',
        commitMessage: 'Started by platform super admin',
      });
      deploymentId = deployment.id;
    }

    await this.audit(
      adminId,
      adminEmail,
      'PROJECT_OVERSIGHT_UPDATED',
      'Project updated by super admin',
      `${updated.name}: status=${updated.status}${dto.archived !== undefined ? `, archived=${dto.archived}` : ''}`,
    );

    return { ...updated, ...(deploymentId ? { deploymentId } : {}) };
  }

  // 4. Platform Resource Monitoring (FR-ADM-003)
  async getPlatformResources() {
    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const usedMemMb = Math.max(0, totalMemMb - freeMemMb);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [
      projectAlloc,
      dbAlloc,
      podAlloc,
      bucketAlloc,
      recentMetricsAgg,
      activePodCount,
      runningWorkerCount,
    ] = await Promise.all([
      this.prisma.project.aggregate({
        where: { status: 'ACTIVE', archivedAt: null },
        _sum: { cpuLimit: true, memoryLimitMb: true, replicas: true },
        _count: { _all: true },
      }),
      this.prisma.databaseInstance.aggregate({
        where: { status: { not: 'DELETED' } },
        _sum: { cpuLimit: true, memoryLimitMb: true, storageUsedMb: true },
        _count: { _all: true },
      }),
      this.prisma.cloudPod.aggregate({
        where: { status: 'RUNNING' },
        _sum: { cpuLimit: true, memoryMb: true },
        _count: { _all: true },
      }),
      this.prisma.storageBucket.aggregate({
        _sum: { sizeMb: true, usedMb: true },
        _count: { _all: true },
      }),
      this.prisma.containerMetric.aggregate({
        where: { createdAt: { gte: since24h } },
        _avg: { cpuPercent: true, memoryMb: true },
        _count: { _all: true },
      }),
      this.prisma.cloudPod.count({ where: { status: 'RUNNING' } }),
      this.prisma.backgroundWorker.count({ where: { status: 'RUNNING' } }),
    ]);

    const allocatedVcpu =
      Math.round(
        ((projectAlloc._sum?.cpuLimit || 0) +
          (dbAlloc._sum?.cpuLimit || 0) +
          (podAlloc._sum?.cpuLimit || 0)) *
          100,
      ) / 100;

    const allocatedMemoryMb =
      (projectAlloc._sum?.memoryLimitMb || 0) +
      (dbAlloc._sum?.memoryLimitMb || 0) +
      (podAlloc._sum?.memoryMb || 0);

    return {
      host: {
        hostname: os.hostname(),
        platform: `${os.platform()} ${os.arch()}`,
        cpuCount: os.cpus().length,
        loadAvg: os.loadavg().map((n) => Math.round(n * 100) / 100),
        totalMemMb,
        usedMemMb,
        freeMemMb,
        uptimeSeconds: Math.round(os.uptime()),
      },
      allocated: {
        vcpu: allocatedVcpu,
        memoryMb: allocatedMemoryMb,
        activeProjects: projectAlloc._count._all,
        projectReplicas: projectAlloc._sum?.replicas || 0,
        databases: dbAlloc._count?._all || 0,
        databaseStorageGb:
          Math.round(((dbAlloc._sum?.storageUsedMb || 0) / 1024) * 100) / 100,
        buckets: bucketAlloc._count._all,
        bucketQuotaMb: bucketAlloc._sum?.sizeMb || 0,
        bucketUsedMb: Math.round((bucketAlloc._sum?.usedMb || 0) * 100) / 100,
        runningPods: activePodCount,
        runningWorkers: runningWorkerCount,
      },
      telemetry24h: {
        samples: recentMetricsAgg._count._all,
        avgCpuPercent:
          Math.round((recentMetricsAgg._avg.cpuPercent || 0) * 100) / 100,
        avgMemoryMb:
          Math.round((recentMetricsAgg._avg.memoryMb || 0) * 100) / 100,
      },
    };
  }

  // 5. Subscription & Plan Management (FR-ADM-004)
  async listPlans() {
    return this.prisma.plan.findMany({
      include: {
        _count: { select: { subscriptions: true, payments: true } },
      },
      orderBy: { priceEtb: 'asc' },
    });
  }

  async createPlan(
    adminId: string,
    adminEmail: string | undefined,
    dto: AdminUpsertPlanDto,
  ) {
    const id = dto.id.trim().toLowerCase();
    const existing = await this.prisma.plan.findUnique({ where: { id } });
    if (existing) {
      throw new ConflictException(`Plan '${id}' already exists.`);
    }

    const created = await this.prisma.plan.create({
      data: {
        id,
        name: dto.name.trim(),
        priceEtb: dto.priceEtb,
        maxProjects: dto.maxProjects,
        maxMemoryMb: dto.maxMemoryMb,
        maxCpu: dto.maxCpu,
        maxStorageMb: dto.maxStorageMb,
        maxDatabases: dto.maxDatabases,
        description: dto.description?.trim() || null,
      },
    });

    await this.audit(
      adminId,
      adminEmail,
      'PLAN_CREATED',
      'Subscription plan created',
      `${created.id} (${created.priceEtb} ETB)`,
    );

    return created;
  }

  async updatePlan(
    adminId: string,
    adminEmail: string | undefined,
    planId: string,
    dto: AdminUpdatePlanDto,
  ) {
    const existing = await this.prisma.plan.findUnique({
      where: { id: planId },
    });
    if (!existing) throw new NotFoundException('Plan not found.');

    const updated = await this.prisma.plan.update({
      where: { id: planId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.priceEtb !== undefined ? { priceEtb: dto.priceEtb } : {}),
        ...(dto.maxProjects !== undefined
          ? { maxProjects: dto.maxProjects }
          : {}),
        ...(dto.maxMemoryMb !== undefined
          ? { maxMemoryMb: dto.maxMemoryMb }
          : {}),
        ...(dto.maxCpu !== undefined ? { maxCpu: dto.maxCpu } : {}),
        ...(dto.maxStorageMb !== undefined
          ? { maxStorageMb: dto.maxStorageMb }
          : {}),
        ...(dto.maxDatabases !== undefined
          ? { maxDatabases: dto.maxDatabases }
          : {}),
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
      },
    });

    await this.audit(
      adminId,
      adminEmail,
      'PLAN_UPDATED',
      'Subscription plan updated',
      `${updated.id}: ${updated.priceEtb} ETB, ${updated.maxProjects} apps, ${updated.maxMemoryMb}MB RAM`,
    );

    return updated;
  }

  async listSubscriptions(page = 1, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
    const safePage = Math.max(Number(page) || 1, 1);
    return this.prisma.subscription.findMany({
      include: {
        user: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
        organization: { select: { id: true, name: true, slug: true } },
        plan: { select: { id: true, name: true, priceEtb: true } },
      },
      orderBy: { updatedAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
  }

  async updateSubscription(
    adminId: string,
    adminEmail: string | undefined,
    id: string,
    dto: AdminUpdateSubscriptionDto,
  ) {
    const existing = await this.prisma.subscription.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
    if (!existing) throw new NotFoundException('Subscription not found.');

    if (dto.planId) {
      const plan = await this.prisma.plan.findUnique({
        where: { id: dto.planId },
      });
      if (!plan) throw new NotFoundException(`Plan '${dto.planId}' not found.`);
    }

    const updated = await this.prisma.subscription.update({
      where: { id },
      data: {
        ...(dto.planId ? { planId: dto.planId } : {}),
        ...(dto.status ? { status: dto.status } : {}),
      },
      include: {
        plan: { select: { id: true, name: true, priceEtb: true } },
        user: { select: { email: true } },
        organization: { select: { name: true } },
      },
    });

    await this.audit(
      adminId,
      adminEmail,
      'SUBSCRIPTION_UPDATED',
      'Subscription updated by super admin',
      `${existing.user.email} -> plan=${updated.planId}, status=${updated.status}`,
    );

    return updated;
  }

  // 6. Support Management
  async listSupportTickets(status?: string, page = 1, limit = 100) {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
    const safePage = Math.max(Number(page) || 1, 1);
    const tickets = await this.prisma.supportTicket.findMany({
      where: status && status !== 'ALL' ? { status } : {},
      orderBy: { createdAt: 'desc' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });
    const userIds = Array.from(new Set(tickets.map((t) => t.userId)));
    const orgIds = Array.from(
      new Set(tickets.map((t) => t.organizationId).filter(Boolean)),
    ) as string[];

    const [users, orgs] = await Promise.all([
      userIds.length > 0
        ? this.prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, email: true, firstName: true, lastName: true },
          })
        : Promise.resolve([]),
      orgIds.length > 0
        ? this.prisma.organization.findMany({
            where: { id: { in: orgIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);

    const userMap = new Map(users.map((u) => [u.id, u]));
    const orgMap = new Map(orgs.map((o) => [o.id, o]));

    return tickets.map((t) => ({
      ...t,
      user: userMap.get(t.userId) || null,
      organization: t.organizationId
        ? orgMap.get(t.organizationId) || null
        : null,
    }));
  }

  async updateSupportTicket(
    adminId: string,
    adminEmail: string | undefined,
    id: string,
    dto: AdminUpdateSupportTicketDto,
  ) {
    const ticket = await this.prisma.supportTicket.findUnique({
      where: { id },
    });
    if (!ticket) throw new NotFoundException('Support ticket not found.');

    const updated = await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status: dto.status,
        ...(dto.resolutionNote !== undefined
          ? { resolutionNote: dto.resolutionNote.trim() || null }
          : {}),
      },
    });

    await this.prisma.notification
      .create({
        data: {
          userId: ticket.userId,
          organizationId: ticket.organizationId,
          category: 'support',
          title: `Support ticket ${dto.status.toLowerCase().replace('_', ' ')}`,
          subtitle: `${ticket.subject}${dto.resolutionNote ? ` — ${dto.resolutionNote.trim()}` : ''}`,
        },
      })
      .catch(() => {});

    if (dto.resolutionNote?.trim() && this.email) {
      void (async () => {
        const author = await (this.prisma.user as any)?.findUnique?.({
          where: { id: ticket.userId },
          select: { email: true },
        })?.catch?.(() => null);
        if (author?.email) {
          await this.email!.sendSupportReplyEmail(
            author.email,
            ticket.subject,
            dto.resolutionNote!.trim(),
          );
        }
      })().catch(() => undefined);
    }

    await this.audit(
      adminId,
      adminEmail,
      'SUPPORT_TICKET_UPDATED',
      'Support ticket updated by super admin',
      `${ticket.subject} -> ${dto.status}`,
    );

    return updated;
  }

  // 7. System Audit Logs (FR-ADM-005)
  async listAuditLogs(params?: {
    category?: string;
    search?: string;
    limit?: number;
  }) {
    const limit = Math.min(Math.max(Number(params?.limit || 80), 1), 250);
    const q = params?.search?.trim();
    const logs = await this.prisma.auditLog.findMany({
      where: {
        ...(params?.category && params.category !== 'ALL'
          ? { category: params.category }
          : {}),
        ...(q
          ? {
              OR: [
                { action: { contains: q, mode: 'insensitive' } },
                { title: { contains: q, mode: 'insensitive' } },
                { subtitle: { contains: q, mode: 'insensitive' } },
                { actorEmail: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return logs;
  }

  // 8. System Configuration
  async getSystemConfig() {
    const rows = await this.prisma.systemSetting.findMany();
    const map = new Map<string, any>(rows.map((r) => [r.key, r.value]));
    return {
      maintenanceMode:
        typeof map.get('maintenanceMode') === 'boolean'
          ? map.get('maintenanceMode')
          : DEFAULT_SYSTEM_CONFIG.maintenanceMode,
      signupsEnabled:
        typeof map.get('signupsEnabled') === 'boolean'
          ? map.get('signupsEnabled')
          : DEFAULT_SYSTEM_CONFIG.signupsEnabled,
      requireEmailVerification:
        typeof map.get('requireEmailVerification') === 'boolean'
          ? map.get('requireEmailVerification')
          : DEFAULT_SYSTEM_CONFIG.requireEmailVerification,
      defaultCpuLimit:
        typeof map.get('defaultCpuLimit') === 'number'
          ? map.get('defaultCpuLimit')
          : DEFAULT_SYSTEM_CONFIG.defaultCpuLimit,
      defaultMemoryLimitMb:
        typeof map.get('defaultMemoryLimitMb') === 'number'
          ? map.get('defaultMemoryLimitMb')
          : DEFAULT_SYSTEM_CONFIG.defaultMemoryLimitMb,
      supportEmail:
        typeof map.get('supportEmail') === 'string'
          ? map.get('supportEmail')
          : DEFAULT_SYSTEM_CONFIG.supportEmail,
    };
  }

  async updateSystemConfig(
    adminId: string,
    adminEmail: string | undefined,
    dto: UpdateSystemConfigDto,
  ) {
    const entries = Object.entries(dto).filter(([, v]) => v !== undefined);
    await Promise.all(
      entries.map(([key, value]) =>
        this.prisma.systemSetting.upsert({
          where: { key },
          update: { value: value, updatedById: adminId },
          create: { key, value: value, updatedById: adminId },
        }),
      ),
    );

    const nextConfig = await this.getSystemConfig();
    await this.audit(
      adminId,
      adminEmail,
      'SYSTEM_CONFIG_UPDATED',
      'System configuration updated',
      entries.map(([k, v]) => `${k}=${String(v)}`).join(', ') || 'updated',
    );
    return nextConfig;
  }

  // 9. Platform Announcements (FR-ADM-006)
  async listAnnouncements() {
    return this.prisma.platformAnnouncement.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async getActiveAnnouncements() {
    const now = new Date();
    const [announcements, config] = await Promise.all([
      this.prisma.platformAnnouncement.findMany({
        where: {
          active: true,
          AND: [
            { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
            { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
      this.getSystemConfig(),
    ]);
    return {
      maintenanceMode: config.maintenanceMode,
      announcements,
    };
  }

  async createAnnouncement(
    adminId: string,
    adminEmail: string | undefined,
    dto: CreateAnnouncementDto,
  ) {
    if (
      dto.startsAt &&
      dto.endsAt &&
      new Date(dto.endsAt) <= new Date(dto.startsAt)
    ) {
      throw new BadRequestException('Announcement end must be after its start.');
    }
    const created = await this.prisma.platformAnnouncement.create({
      data: {
        title: dto.title.trim(),
        message: dto.message.trim(),
        severity: dto.severity || 'INFO',
        active: dto.active ?? true,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : new Date(),
        endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
        createdById: adminId,
      },
    });

    await this.audit(
      adminId,
      adminEmail,
      'ANNOUNCEMENT_CREATED',
      'Platform announcement published',
      `[${created.severity}] ${created.title}`,
    );

    return created;
  }

  async updateAnnouncement(
    adminId: string,
    adminEmail: string | undefined,
    id: string,
    dto: UpdateAnnouncementDto,
  ) {
    const existing = await this.prisma.platformAnnouncement.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Announcement not found.');

    const updated = await this.prisma.platformAnnouncement.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.message !== undefined ? { message: dto.message.trim() } : {}),
        ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.startsAt !== undefined
          ? { startsAt: dto.startsAt ? new Date(dto.startsAt) : new Date() }
          : {}),
        ...(dto.endsAt !== undefined
          ? { endsAt: dto.endsAt ? new Date(dto.endsAt) : null }
          : {}),
      },
    });

    await this.audit(
      adminId,
      adminEmail,
      'ANNOUNCEMENT_UPDATED',
      'Platform announcement updated',
      `${updated.title} (active=${updated.active})`,
    );

    return updated;
  }

  async deleteAnnouncement(
    adminId: string,
    adminEmail: string | undefined,
    id: string,
  ) {
    const existing = await this.prisma.platformAnnouncement.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Announcement not found.');

    await this.prisma.platformAnnouncement.delete({ where: { id } });
    await this.audit(
      adminId,
      adminEmail,
      'ANNOUNCEMENT_DELETED',
      'Platform announcement deleted',
      existing.title,
    );
    return { deleted: true };
  }

  // 10. Service Health & Infrastructure (FR-ADM-007)
  private async probePostgres(): Promise<ServiceProbeResult> {
    const t0 = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return {
        name: 'PostgreSQL Database',
        status: 'HEALTHY',
        latencyMs: Date.now() - t0,
        detail: 'Primary database accepting queries.',
      };
    } catch (err: any) {
      return {
        name: 'PostgreSQL Database',
        status: 'DOWN',
        latencyMs: Date.now() - t0,
        detail: err?.message || 'Connection failed',
      };
    }
  }

  private async probeRedis(): Promise<ServiceProbeResult> {
    let host = process.env.REDIS_HOST || '127.0.0.1';
    let port = Number(process.env.REDIS_PORT || 6381);
    let password = process.env.REDIS_PASSWORD || undefined;
    if (process.env.REDIS_URL) {
      try {
        const parsed = new URL(process.env.REDIS_URL);
        host = parsed.hostname || host;
        if (parsed.port) port = Number(parsed.port);
        if (parsed.password) password = decodeURIComponent(parsed.password);
      } catch {
        // Ignore malformed REDIS_URL and use host/port env defaults
      }
    }
    const t0 = Date.now();
    return new Promise((resolve) => {
      const socket = net.createConnection({ host, port });
      const timer = setTimeout(() => {
        socket.destroy();
        resolve({
          name: 'Redis Queue & Cache',
          status: 'DOWN',
          latencyMs: Date.now() - t0,
          detail: `Timed out reaching ${host}:${port}`,
        });
      }, 2500);

      socket.on('connect', () => {
        if (password) {
          const byteLen = Buffer.byteLength(password, 'utf8');
          socket.write(
            `*2\r\n$4\r\nAUTH\r\n$${byteLen}\r\n${password}\r\n*1\r\n$4\r\nPING\r\n`,
          );
        } else {
          socket.write('*1\r\n$4\r\nPING\r\n');
        }
      });
      socket.on('data', (chunk) => {
        clearTimeout(timer);
        const reply = chunk.toString();
        socket.destroy();
        resolve({
          name: 'Redis Queue & Cache',
          status: reply.includes('PONG') ? 'HEALTHY' : 'DEGRADED',
          latencyMs: Date.now() - t0,
          detail: `${host}:${port} (${reply.trim().replace(/\r?\n/g, ' ')})`,
        });
      });
      socket.on('error', (err) => {
        clearTimeout(timer);
        resolve({
          name: 'Redis Queue & Cache',
          status: 'DOWN',
          latencyMs: Date.now() - t0,
          detail: err.message,
        });
      });
    });
  }

  private async probeHttpService(
    name: string,
    url: string,
    okDetail: string,
  ): Promise<ServiceProbeResult> {
    const t0 = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      const latencyMs = Date.now() - t0;
      if (res.ok || res.status < 500) {
        return {
          name,
          status: res.ok ? 'HEALTHY' : 'DEGRADED',
          latencyMs,
          detail: `${okDetail} (HTTP ${res.status})`,
        };
      }
      return {
        name,
        status: 'DOWN',
        latencyMs,
        detail: `HTTP ${res.status}`,
      };
    } catch (err: any) {
      return {
        name,
        status: 'DOWN',
        latencyMs: Date.now() - t0,
        detail: err?.message || 'Unreachable',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeDocker(): Promise<ServiceProbeResult> {
    const t0 = Date.now();
    return new Promise((resolve) => {
      execFile(
        'docker',
        ['version', '--format', '{{.Server.Version}}'],
        { timeout: 4000 },
        (err, stdout, stderr) => {
          const latencyMs = Date.now() - t0;
          if (err) {
            resolve({
              name: 'Docker Container Engine',
              status: 'DOWN',
              latencyMs,
              detail: (stderr || err.message).trim().slice(0, 120),
            });
            return;
          }
          resolve({
            name: 'Docker Container Engine',
            status: 'HEALTHY',
            latencyMs,
            detail: `Engine v${stdout.trim() || 'unknown'}`,
          });
        },
      );
    });
  }

  async getServiceHealth() {
    const minioSsl = process.env.MINIO_USE_SSL === 'true' ? 'https' : 'http';
    const minioHost = process.env.MINIO_ENDPOINT || 'localhost';
    const minioPort = process.env.MINIO_PORT || '9000';
    const caddyUrl = process.env.CADDY_ADMIN_URL || 'http://localhost:2019';

    const [postgres, redis, minio, caddy, docker] = await Promise.all([
      this.probePostgres(),
      this.probeRedis(),
      this.probeHttpService(
        'MinIO Object Storage',
        `${minioSsl}://${minioHost}:${minioPort}/minio/health/live`,
        `${minioHost}:${minioPort}`,
      ),
      this.probeHttpService(
        'Caddy Edge Proxy',
        `${caddyUrl.replace(/\/$/, '')}/config/`,
        caddyUrl,
      ),
      this.probeDocker(),
    ]);

    const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
    const gemini: ServiceProbeResult = {
      name: 'Gemini AI Gateway',
      status: geminiConfigured ? 'HEALTHY' : 'UNCONFIGURED',
      latencyMs: null,
      detail: geminiConfigured
        ? `API key configured (${process.env.GEMINI_MODEL || 'gemini-2.5-flash'})`
        : 'GEMINI_API_KEY not configured in API environment.',
    };

    const services = [postgres, redis, minio, caddy, docker, gemini];
    const overallStatus = services.some((s) => s.status === 'DOWN')
      ? 'DEGRADED'
      : 'HEALTHY';

    return {
      overallStatus,
      checkedAt: new Date().toISOString(),
      apiUptimeSeconds: Math.round(process.uptime()),
      apiMemoryRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      services,
    };
  }

  // 11. Administrative Reports & Export (FR-ADM-008)
  private escapeCsvCell(value: unknown): string {
    let raw: string;
    if (typeof value === 'string') {
      raw = value;
    } else if (value === null || value === undefined) {
      raw = '';
    } else if (typeof value === 'object') {
      try {
        raw = JSON.stringify(value) ?? '';
      } catch {
        raw = Object.prototype.toString.call(value);
      }
    } else {
      raw = inspect(value);
    }

    // Neutralize spreadsheet formula injection (=, +, -, @, tab/CR prefixes).
    if (/^[=+\-@\t\r]/.test(raw)) {
      raw = `'${raw}`;
    }
    if (/[",\r\n]/.test(raw) || raw.trim() !== raw) {
      return `"${raw.replace(/"/g, '""')}"`;
    }
    return raw;
  }

  async generateReport(
    adminId: string,
    adminEmail: string | undefined,
    reportType = 'summary',
  ) {
    const normalizedType = (reportType || 'summary').trim().toLowerCase();
    const includeDeployments =
      normalizedType === 'summary' || normalizedType === 'deployments';
    const includeRevenue =
      normalizedType === 'summary' || normalizedType === 'revenue';
    const includeSecurity =
      normalizedType === 'summary' || normalizedType === 'security';

    const [
      overview,
      resources,
      deploymentsByFramework,
      paymentsByProvider,
      paymentsByPlan,
      plans,
      securityCounts,
    ] = await Promise.all([
      this.getOverview(),
      this.getPlatformResources(),
      includeDeployments
        ? this.prisma.project.groupBy({
            by: ['framework', 'status'],
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeRevenue
        ? this.prisma.paymentTransaction.groupBy({
            by: ['provider', 'status'],
            _sum: { amountEtb: true },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeRevenue
        ? this.prisma.paymentTransaction.groupBy({
            by: ['planId'],
            where: { status: 'SUCCESS' },
            _sum: { amountEtb: true },
            _count: { _all: true },
          })
        : Promise.resolve([]),
      includeRevenue
        ? this.prisma.plan.findMany({
            select: { id: true, name: true, priceEtb: true },
          })
        : Promise.resolve([]),
      includeSecurity
        ? this.prisma.securityAuditReport.groupBy({
            by: ['severity'],
            _count: { _all: true },
          })
        : Promise.resolve([]),
    ]);

    const planNameMap = new Map(plans.map((p) => [p.id, p.name]));
    const deploySuccessRate =
      overview.deployments.total > 0
        ? Math.round(
            (overview.deployments.ready / overview.deployments.total) * 1000,
          ) / 10
        : 0;

    await this.audit(
      adminId,
      adminEmail,
      'ADMIN_REPORT_GENERATED',
      'Administrative report generated',
      `type=${normalizedType}`,
    );

    return {
      generatedAt: new Date().toISOString(),
      reportType: normalizedType,
      summary: {
        totalUsers: overview.users.total,
        activeUsers: overview.users.active,
        suspendedUsers: overview.users.suspended,
        totalProjects: overview.projects.total,
        activeProjects: overview.projects.active,
        totalDeployments: overview.deployments.total,
        readyDeployments: overview.deployments.ready,
        failedDeployments: overview.deployments.failed,
        deploySuccessRatePercent: deploySuccessRate,
        totalRevenueEtb: overview.revenueEtb,
        activeSubscriptions: overview.activeSubscriptions,
        openSupportTickets: overview.openTickets,
        allocatedVcpu: resources.allocated.vcpu,
        allocatedMemoryMb: resources.allocated.memoryMb,
      },
      deploymentsByFramework: deploymentsByFramework.map((r) => ({
        framework: r.framework,
        status: r.status,
        count: r._count._all,
      })),
      paymentsByProvider: paymentsByProvider.map((r) => ({
        provider: r.provider,
        status: r.status,
        transactions: r._count._all,
        amountEtb: r._sum.amountEtb || 0,
      })),
      revenueByPlan: paymentsByPlan.map((r) => ({
        planId: r.planId,
        planName: planNameMap.get(r.planId) || r.planId,
        transactions: r._count._all,
        amountEtb: r._sum.amountEtb || 0,
      })),
      securityBySeverity: securityCounts.map((r) => ({
        severity: r.severity,
        count: r._count._all,
      })),
    };
  }

  async exportReportCsv(
    adminId: string,
    adminEmail: string | undefined,
    reportType = 'summary',
  ): Promise<string> {
    const report = await this.generateReport(adminId, adminEmail, reportType);
    const lines: string[] = ['section,key,metric,value'];
    const rowLine = (section: string, key: unknown, metric: unknown, val: unknown) =>
      [section, key, metric, val].map((c) => this.escapeCsvCell(c)).join(',');

    for (const [k, v] of Object.entries(report.summary)) {
      lines.push(rowLine('summary', k, 'value', v));
    }
    for (const row of report.deploymentsByFramework) {
      lines.push(rowLine('projects', row.framework, row.status, row.count));
    }
    for (const row of report.revenueByPlan) {
      lines.push(rowLine('revenue_by_plan', row.planId, 'amount_etb', row.amountEtb));
      lines.push(rowLine('revenue_by_plan', row.planId, 'transactions', row.transactions));
    }
    for (const row of report.paymentsByProvider) {
      lines.push(rowLine('payments', `${row.provider}_${row.status}`, 'amount_etb', row.amountEtb));
    }
    for (const row of report.securityBySeverity) {
      lines.push(rowLine('security', row.severity, 'findings', row.count));
    }

    return lines.join('\n');
  }

  // --- Must-have sprint: orgs, suspension, credits, abuse, errors, email ---
  async listOrganizations(search?: string) {
    const q = search?.trim();
    return this.prisma.organization.findMany({
      where: q ? { OR: [
        { name: { contains: q, mode: 'insensitive' } },
        { slug: { contains: q, mode: 'insensitive' } },
        { owner: { email: { contains: q, mode: 'insensitive' } } },
      ] } : {},
      select: {
        id: true, name: true, slug: true, suspendedAt: true, suspendReason: true,
        creditBalanceEtb: true, createdAt: true,
        owner: { select: { id: true, email: true } },
        subscriptions: { select: { planId: true, status: true, currentPeriodEnd: true }, take: 1 },
        _count: { select: { projects: true, members: true } },
      },
      orderBy: { createdAt: 'desc' }, take: 200,
    });
  }

  async setOrganizationSuspended(adminId: string, adminEmail: string | undefined, orgId: string, suspended: boolean, reason?: string) {
    if (suspended && !reason?.trim()) throw new BadRequestException('A suspension reason is required.');
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true } });
    if (!org) throw new NotFoundException('Organization not found.');
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: suspended
        ? { suspendedAt: new Date(), suspendReason: reason!.trim().slice(0, 1000) }
        : { suspendedAt: null, suspendReason: null },
      select: { id: true, name: true, suspendedAt: true, suspendReason: true },
    });
    await this.audit(adminId, adminEmail, suspended ? 'ORG_SUSPENDED' : 'ORG_UNSUSPENDED',
      suspended ? 'Workspace suspended by super admin' : 'Workspace restored by super admin',
      `${org.name}${reason ? `: ${reason.trim()}` : ''}`);
    return updated;
  }

  async overrideOrganizationPlan(adminId: string, adminEmail: string | undefined, orgId: string, planId: string, days: number, reason?: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required for a manual plan override.');
    const plan = await this.prisma.plan.findUnique({ where: { id: planId } });
    if (!plan) throw new NotFoundException(`Plan '${planId}' not found.`);
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true, ownerId: true } });
    if (!org) throw new NotFoundException('Organization not found.');
    const safeDays = Math.min(Math.max(Math.floor(days) || 30, 1), 366);
    const end = new Date(Date.now() + safeDays * 86400000);
    const sub = await this.prisma.subscription.upsert({
      where: { organizationId: orgId },
      create: { userId: org.ownerId, organizationId: orgId, planId, status: 'ACTIVE', provider: 'ADMIN_OVERRIDE', currentPeriodStart: new Date(), currentPeriodEnd: plan.priceEtb === 0 ? null : end },
      update: { planId, status: 'ACTIVE', provider: 'ADMIN_OVERRIDE', currentPeriodStart: new Date(), currentPeriodEnd: plan.priceEtb === 0 ? null : end, cancelledAt: null },
    });
    await this.audit(adminId, adminEmail, 'ADMIN_PLAN_OVERRIDE', 'Manual plan override by super admin',
      `${org.name} -> ${planId} for ${safeDays} day(s): ${reason.trim()}`);
    return sub;
  }

  async grantOrganizationCredit(adminId: string, adminEmail: string | undefined, orgId: string, amountEtb: number, reason?: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required for a credit grant.');
    const amount = Math.floor(Number(amountEtb));
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) throw new BadRequestException('Credit amount must be between 1 and 1,000,000 ETB.');
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, name: true } });
    if (!org) throw new NotFoundException('Organization not found.');
    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data: { creditBalanceEtb: { increment: amount } },
      select: { id: true, name: true, creditBalanceEtb: true },
    });
    await this.audit(adminId, adminEmail, 'ADMIN_CREDIT_GRANTED', 'ETB credit granted by super admin',
      `${org.name} +${amount} ETB (balance ${updated.creditBalanceEtb}): ${reason.trim()}`);
    return updated;
  }

  async listAbuseQueue() {
    const [flags, reports] = await Promise.all([
      (this.prisma as any).abuseFlag.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
      (this.prisma as any).abuseReport.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
    ]);
    return { flags, reports };
  }

  async reviewAbuseFlag(adminId: string, adminEmail: string | undefined, flagId: string, action: 'DISMISS' | 'TAKEDOWN', note?: string) {
    const flag = await (this.prisma as any).abuseFlag.findUnique({ where: { id: flagId } });
    if (!flag) throw new NotFoundException('Abuse flag not found.');
    if (action === 'TAKEDOWN') {
      if (flag.projectId) {
        const project = await this.prisma.project.findUnique({
          where: { id: flag.projectId },
          select: { id: true, name: true, containerId: true, containerIds: true },
        });
        if (project) {
          if (this.appRunner) {
            await this.appRunner.stopApp(project.id, project.containerId, project.containerIds).catch(() => undefined);
            await this.appRunner.removeProjectProxyRoute(project.name).catch(() => undefined);
          }
          await this.prisma.project.update({ where: { id: project.id }, data: { status: 'STOPPED', containerId: null, containerIds: [] } });
          await this.prisma.customDomain.updateMany({
            where: { projectId: project.id },
            data: { sslStatus: 'BLOCKED_ABUSE' },
          }).catch(() => undefined);
        }
      }
    }
    const updated = await (this.prisma as any).abuseFlag.update({
      where: { id: flagId },
      data: { status: action === 'TAKEDOWN' ? 'ACTIONED' : 'DISMISSED', reviewedById: adminId, reviewNote: note?.slice(0, 1000) || null },
    });
    await this.audit(adminId, adminEmail, action === 'TAKEDOWN' ? 'ABUSE_TAKEDOWN' : 'ABUSE_DISMISSED',
      action === 'TAKEDOWN' ? 'Abuse takedown by super admin' : 'Abuse flag dismissed by super admin',
      `${flag.kind} ${flag.projectId || ''} ${note || ''}`.trim());
    return updated;
  }

  async listErrorEvents(status?: string) {
    return (this.prisma as any).errorEvent.findMany({
      where: status && status !== 'ALL' ? { status } : {},
      orderBy: { lastSeenAt: 'desc' }, take: 200,
    });
  }

  async resolveErrorEvent(adminId: string, adminEmail: string | undefined, id: string) {
    const updated = await (this.prisma as any).errorEvent.update({ where: { id }, data: { status: 'RESOLVED' } });
    await this.audit(adminId, adminEmail, 'ERROR_RESOLVED', 'Error event resolved', updated.fingerprint);
    return updated;
  }

  async listEmailDeliveries(status?: string) {
    return (this.prisma as any).emailDelivery.findMany({
      where: status && status !== 'ALL' ? { status } : {},
      orderBy: { createdAt: 'desc' }, take: 200,
    });
  }

  async getOpsSummary() {
    const dayAgo = new Date(Date.now() - 86400000);
    const [orgs, suspendedOrgs, failed24h, queued, aiAgg, openFlags, openReports, errors24h, emailFailed24h] = await Promise.all([
      this.prisma.organization.count(),
      this.prisma.organization.count({ where: { suspendedAt: { not: null } } }),
      this.prisma.deployment.count({ where: { status: { in: ['FAILED', 'ERROR'] }, createdAt: { gte: dayAgo } } }),
      this.prisma.deployment.count({ where: { status: { in: ['QUEUED', 'BUILDING'] } } }),
      (this.prisma as any).modelRouterLog?.aggregate
        ? (this.prisma as any).modelRouterLog.aggregate({ where: { createdAt: { gte: dayAgo } }, _sum: { costUsd: true }, _count: true }).catch(() => null)
        : Promise.resolve(null),
      (this.prisma as any).abuseFlag.count({ where: { status: 'OPEN' } }).catch(() => 0),
      (this.prisma as any).abuseReport.count({ where: { status: 'OPEN' } }).catch(() => 0),
      (this.prisma as any).errorEvent.count({ where: { lastSeenAt: { gte: dayAgo }, status: 'OPEN' } }).catch(() => 0),
      (this.prisma as any).emailDelivery.count({ where: { status: 'FAILED', createdAt: { gte: dayAgo } } }).catch(() => 0),
    ]);
    return {
      organizations: orgs, suspendedOrganizations: suspendedOrgs,
      failedDeployments24h: failed24h, queuedOrBuilding: queued,
      aiSpendUsd24h: aiAgg?._sum?.costUsd ?? null, aiCalls24h: aiAgg?._count ?? null,
      openAbuseFlags: openFlags, openAbuseReports: openReports,
      openErrors24h: errors24h, failedEmails24h: emailFailed24h,
    };
  }
}
