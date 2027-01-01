import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import * as net from 'net';
import { PrismaService } from '../prisma/prisma.service';
import { sanitizeForErrorLog } from '../abuse/abuse.util';

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

@Injectable()
export class OpsService {
  private readonly logger = new Logger(OpsService.name);
  private lastAlertAt = 0;
  private lastHealthStoreAt = 0;

  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async recordError(err: any, route?: string, statusCode?: number) {
    if (!this.prisma) return;
    const message = sanitizeForErrorLog(err?.message || err, 1000);
    const stack = sanitizeForErrorLog(err, 4000);
    const fingerprint = crypto.createHash('sha256')
      .update(`${message.split('\n')[0]}|${route || ''}`).digest('hex').slice(0, 64);
    try {
      const existing = await (this.prisma as any).errorEvent.findUnique({ where: { fingerprint } });
      if (existing) {
        await (this.prisma as any).errorEvent.update({
          where: { fingerprint },
          data: { count: { increment: 1 }, lastSeenAt: new Date(), status: 'OPEN', message, stack, route: route || null, statusCode: statusCode || null },
        });
      } else {
        await (this.prisma as any).errorEvent.create({
          data: { fingerprint, message, stack, route: route || null, statusCode: statusCode || null },
        });
      }
      await this.maybeAlert('error', message);
    } catch (e: any) {
      this.logger.warn(`Error recording failed: ${e?.message || e}`);
    }
  }

  private async maybeAlert(kind: string, detail: string) {
    const webhook = process.env.SEMAY_ALERT_WEBHOOK_URL;
    if (!webhook) return;
    const now = Date.now();
    if (now - this.lastAlertAt < 15 * 60 * 1000) return; // dedupe
    // Spike check for errors: only alert when threshold crossed in last hour.
    if (kind === 'error' && this.prisma) {
      const threshold = Number(process.env.SEMAY_ERROR_ALERT_THRESHOLD || 20);
      const recent = await (this.prisma as any).errorEvent
        .aggregate({ where: { lastSeenAt: { gte: new Date(now - 3600000) } }, _sum: { count: true } })
        .catch(() => null);
      if ((recent?._sum?.count || 0) < threshold) return;
    }
    this.lastAlertAt = now;
    try {
      await withTimeout(fetch(webhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: 'semay', kind, detail: detail.slice(0, 500), at: new Date().toISOString() }),
      }), 5000);
    } catch { /* alerting must never break the request path */ }
  }

  private async probeDb(): Promise<string> {
    if (!this.prisma) return 'unconfigured';
    try { await withTimeout((this.prisma as any).$queryRaw`SELECT 1`, 3000); return 'ok'; }
    catch { return 'down'; }
  }

  private probeTcp(host: string, port: number): Promise<string> {
    return new Promise((resolve) => {
      const socket = net.connect({ host, port });
      const done = (v: string) => { socket.destroy(); resolve(v); };
      socket.setTimeout(2500, () => done('down'));
      socket.on('connect', () => done('ok'));
      socket.on('error', () => done('down'));
    });
  }

  async healthReady() {
    const redisHost = (process.env.REDIS_HOST || '').replace(/^rediss?:\/\//i, '').split(':')[0];
    const redisPort = Number(process.env.REDIS_PORT || 6379);
    const minioEndpoint = process.env.MINIO_ENDPOINT || process.env.S3_ENDPOINT || '';
    const [db, redis, storage] = await Promise.all([
      this.probeDb(),
      redisHost ? this.probeTcp(redisHost, redisPort) : Promise.resolve('unconfigured'),
      minioEndpoint
        ? withTimeout(fetch(`${minioEndpoint.replace(/\/$/, '')}/minio/health/live`), 3000)
            .then((r) => (r.ok ? 'ok' : 'degraded')).catch(() => 'down')
        : Promise.resolve('unconfigured'),
    ]);
    const components = { database: db, redis, storage };
    const overall = db === 'down' ? 'down'
      : Object.values(components).some((v) => v === 'down' || v === 'degraded') ? 'degraded' : 'ok';
    const now = Date.now();
    if (this.prisma && now - this.lastHealthStoreAt > 60000) {
      this.lastHealthStoreAt = now;
      await (this.prisma as any).healthCheckResult?.create?.({ data: { overall, components } }).catch(() => undefined);
      if (overall === 'down') void this.maybeAlert('health', `Health check down: ${JSON.stringify(components)}`);
    }
    return { status: overall, service: 'semay-api', components, timestamp: new Date().toISOString() };
  }

  async statusHistory() {
    const current = await this.healthReady();
    const history = this.prisma
      ? await (this.prisma as any).healthCheckResult.findMany({ orderBy: { checkedAt: 'desc' }, take: 50 }).catch(() => [])
      : [];
    return { current, history };
  }

  async reportAbuse(body: any) {
    const target = String(body?.target || '').trim().slice(0, 255);
    const category = String(body?.category || 'OTHER').trim().slice(0, 60).toUpperCase();
    const description = String(body?.description || '').trim().slice(0, 4000);
    const reporterEmail = String(body?.reporterEmail || '').trim().slice(0, 255) || null;
    if (!target || description.length < 10) {
      throw new BadRequestException('Target and a description (10+ characters) are required.');
    }
    if (!this.prisma) throw new BadRequestException('Abuse reporting is unavailable right now.');
    // Resolve target without leaking existence details in the response.
    const slug = target.replace(/^https?:\/\//, '').split('.')[0].toLowerCase();
    const project = await this.prisma.project.findFirst({
      where: { OR: [{ name: slug }, { domains: { some: { domain: target.toLowerCase() } } }] },
      select: { id: true, organizationId: true, ownerId: true },
    }).catch(() => null);
    const report = await (this.prisma as any).abuseReport.create({
      data: { target, projectId: project?.id || null, category, description, reporterEmail },
    });
    if (project) {
      await (this.prisma as any).abuseFlag.create({
        data: {
          organizationId: project.organizationId, projectId: project.id, userId: project.ownerId,
          kind: 'REPORT', severity: 'MEDIUM',
          detail: `Public abuse report (${category}): ${description.slice(0, 500)}`,
        },
      }).catch(() => undefined);
    }
    return { received: true, id: report.id, message: 'Thank you. Our team will review this report.' };
  }
}
