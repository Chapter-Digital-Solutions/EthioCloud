import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { getCurrentRequestMeta } from '../common/util/request-meta.util';
import { assertPublicHttpUrl } from '../common/config/url-safety';

export type ActivityCategory =
  | 'auth'
  | 'team'
  | 'api_key'
  | 'billing'
  | 'admin'
  | 'deploy'
  | 'database'
  | 'storage'
  | 'domain'
  | 'project'
  | 'security';

export interface RecordAuditInput {
  organizationId?: string | null;
  actorUserId?: string | null;
  actorEmail?: string | null;
  category: ActivityCategory;
  action: string;
  title: string;
  subtitle: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, any>;
}

export interface NotifyUserInput {
  userId: string;
  organizationId?: string | null;
  category: ActivityCategory;
  title: string;
  subtitle: string;
}

@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(private readonly prisma: PrismaService) {}

  private scrubMetadata(value: any, depth = 0): any {
    if (depth > 4 || value === null || value === undefined) return value;
    if (Array.isArray(value)) {
      return value.slice(0, 50).map((v) => this.scrubMetadata(v, depth + 1));
    }
    if (typeof value === 'object') {
      const out: Record<string, any> = {};
      for (const [k, v] of Object.entries(value).slice(0, 50)) {
        out[k] =
          /secret|password|token|api[-_]?key|authorization|credential/i.test(k)
            ? '[redacted]'
            : this.scrubMetadata(v, depth + 1);
      }
      return out;
    }
    if (typeof value === 'string') return value.slice(0, 500);
    return value;
  }

  async recordAudit(input: RecordAuditInput): Promise<void> {
    try {
      const reqMeta = getCurrentRequestMeta();
      await this.prisma.auditLog.create({
        data: {
          organizationId: input.organizationId ?? null,
          actorUserId: input.actorUserId ?? null,
          actorEmail: input.actorEmail?.slice(0, 255) ?? null,
          category: input.category.slice(0, 50),
          action: input.action.slice(0, 100),
          title: input.title.slice(0, 255),
          subtitle: input.subtitle.slice(0, 2000),
          ipAddress:
            (input.ipAddress ?? reqMeta.ipAddress)?.slice(0, 64) ?? null,
          userAgent:
            (input.userAgent ?? reqMeta.userAgent)?.slice(0, 255) ?? null,
          metadata: input.metadata
            ? this.scrubMetadata(input.metadata)
            : undefined,
        },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to write audit log: ${err?.message || err}`);
    }
  }

  async notifyUser(input: NotifyUserInput): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          userId: input.userId,
          organizationId: input.organizationId ?? null,
          category: input.category,
          title: input.title.slice(0, 255),
          subtitle: input.subtitle.slice(0, 2000),
        },
      });
    } catch (err: any) {
      this.logger.warn(`Failed to create notification: ${err?.message || err}`);
    }
  }

  async notifyWorkspace(input: {
    organizationId: string;
    category: ActivityCategory;
    title: string;
    subtitle: string;
  }): Promise<void> {
    try {
      const members = await this.prisma.organizationMember.findMany({
        where: { organizationId: input.organizationId },
        select: { userId: true },
      });
      if (members.length === 0) return;

      await this.prisma.notification.createMany({
        data: members.map((m) => ({
          userId: m.userId,
          organizationId: input.organizationId,
          category: input.category,
          title: input.title.slice(0, 255),
          subtitle: input.subtitle.slice(0, 2000),
        })),
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to create workspace notifications: ${err?.message || err}`,
      );
    }
  }

  async listAuditLogs(
    userId: string,
    organizationId?: string,
    category?: string,
    limit = 50,
  ) {
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const scopeFilter = organizationId
      ? {
          OR: [
            { organizationId },
            { organizationId: null, actorUserId: userId },
          ],
        }
      : { actorUserId: userId };

    return this.prisma.auditLog.findMany({
      where: {
        ...scopeFilter,
        ...(category && category !== 'all' ? { category } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
    });
  }

  async listNotifications(
    userId: string,
    organizationId?: string,
    onlyUnread = false,
  ) {
    const where: any = {
      userId,
      ...(organizationId
        ? { OR: [{ organizationId }, { organizationId: null }] }
        : {}),
      ...(onlyUnread ? { readAt: null } : {}),
    };

    const [items, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 60,
      }),
      this.prisma.notification.count({
        where: {
          userId,
          readAt: null,
          ...(organizationId
            ? { OR: [{ organizationId }, { organizationId: null }] }
            : {}),
        },
      }),
    ]);

    return { items, unreadCount };
  }

  async markNotificationRead(userId: string, id: string) {
    const existing = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!existing) {
      throw new NotFoundException('Notification not found.');
    }
    if (existing.readAt) {
      return existing;
    }
    return this.prisma.notification.update({
      where: { id },
      data: { readAt: new Date() },
    });
  }

  async markAllNotificationsRead(userId: string, organizationId?: string) {
    const result = await this.prisma.notification.updateMany({
      where: {
        userId,
        readAt: null,
        ...(organizationId
          ? { OR: [{ organizationId }, { organizationId: null }] }
          : {}),
      },
      data: { readAt: new Date() },
    });
    return { updated: result.count };
  }

  async notifyWebhook(
    organizationId: string | null | undefined,
    event: 'deployment.ready' | 'deployment.failed' | 'domain.verified',
    payload: Record<string, any>,
  ): Promise<void> {
    if (!organizationId) return;
    try {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { name: true, webhookUrl: true, webhookEvents: true },
      });
      if (!org?.webhookUrl) return;
      if (
        Array.isArray(org.webhookEvents) &&
        org.webhookEvents.length > 0 &&
        !org.webhookEvents.includes(event)
      ) {
        return;
      }

      // Re-validate at dispatch time (stored URLs may predate validation)
      // and refuse redirects so a public URL cannot bounce into the LAN.
      const target = assertPublicHttpUrl(org.webhookUrl, 'Webhook URL');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      await fetch(target.toString(), {
        redirect: 'error',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          event,
          workspace: org.name,
          timestamp: new Date().toISOString(),
          text: `[${org.name}] ${event}: ${payload.message || JSON.stringify(payload)}`,
        }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));
    } catch (err: any) {
      this.logger.warn(
        `Webhook dispatch failed for ${event}: ${err?.message || err}`,
      );
    }
  }
}
