import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as dns from 'dns';
import * as net from 'net';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { AppRunnerService } from '../deployments/app-runner.service';
import { ProxyService } from '../domains/proxy.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';
import { resolveEncryptionSecret } from '../common/config/secrets';
import { redactSecrets } from '../common/util/redact.util';
import { EdgeCacheService } from '../platform/edge-cache.service';
import {
  assertLogDrainHostResolvesPublic,
  assertLogDrainUrl,
  generateLogDrainSecret,
  maskLogDrainUrl,
  signLogDrainPayload,
} from './log-drain.util';

export const ANALYTICS_RETENTION_DAYS = Math.max(
  7,
  Number(process.env.ANALYTICS_RETENTION_DAYS || 90),
);

/** What the analytics pipeline collects, disclosed to project owners. */
export const ANALYTICS_PRIVACY_DISCLOSURE = {
  collected: [
    'Page path only (query string and fragment are stripped before storage)',
    'Referrer host only (never the full referring URL)',
    'Country code when the edge provides one, otherwise "Unknown"',
    'A daily-rotating HMAC of IP + user-agent for unique-visitor counts; the raw IP and user-agent are never stored',
    'Core Web Vitals numbers (LCP/CLS/INP/FCP/TTFB) and a coarse device class (mobile/tablet/desktop)',
  ],
  notCollected: [
    'No cookies, no local-storage identifiers, no fingerprinting',
    'No raw IP addresses, user-agents, query strings, or form input',
    'Visitors sending Do-Not-Track or Global Privacy Control are not recorded at all',
    'Known bots/crawlers are not recorded as page views',
  ],
  retentionDays: ANALYTICS_RETENTION_DAYS,
  note: 'Events older than the retention window are pruned automatically. Anyone who knows a project id can submit events for it, so treat counts as directional, not billing-grade.',
};

interface LogDrainConfig {
  url: string;
  secretEnc: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastDeliveryAt?: string | null;
  lastDeliveryStatus?: string | null;
  lastBatchHash?: string | null;
}

export interface FirewallUpdateInput {
  enabled?: boolean;
  ddosProtection?: boolean;
  blockBots?: boolean;
  blockedIps?: string[];
  rateLimitRpm?: number;
  rateLimitPath?: string;
}

@Injectable()
export class ProjectInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly appRunner: AppRunnerService,
    private readonly proxy: ProxyService,
    @Optional() private readonly activity?: ActivityService,
    // Optional until PlatformModule exports EdgeCacheService and
    // ProjectsModule imports it; purge endpoints answer 503 until then
    // instead of pretending a purge happened.
    @Optional() private readonly edgeCache?: EdgeCacheService,
  ) {}

  private lastAnalyticsPruneAt = 0;

  private async assertProject(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
      include: {
        domains: { where: { verified: true }, select: { domain: true } },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  private getRangeStart(range: string): Date {
    const days = range === '24h' ? 1 : range === '30d' ? 30 : 7;
    return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  }

  /** Null (not 0) when there are no samples: 0 ms would be a fabricated metric. */
  private percentile(values: number[], p: number): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return Math.round(sorted[idx] * 1000) / 1000;
  }

  private normalizeIpOrCidr(entry: string): string {
    const trimmed = entry.trim();
    const parts = trimmed.split('/');
    if (parts.length > 2) {
      throw new BadRequestException(`Invalid IP address or CIDR: '${entry}'`);
    }
    const [ip, prefixStr] = parts;
    const ipVersion = net.isIP(ip);
    if (!ipVersion) {
      throw new BadRequestException(`Invalid IP address or CIDR: '${entry}'`);
    }
    if (prefixStr !== undefined) {
      // Digits only: Number('') === 0 previously turned '1.2.3.4/' into a
      // /0 block of the entire internet. /0 itself is rejected for the
      // same reason — it denies every visitor, including the owner.
      if (!/^\d+$/.test(prefixStr)) {
        throw new BadRequestException(`Invalid CIDR prefix in '${entry}'`);
      }
      const prefix = Number(prefixStr);
      const maxPrefix = ipVersion === 4 ? 32 : 128;
      if (prefix < 1 || prefix > maxPrefix) {
        throw new BadRequestException(
          prefix === 0
            ? `'${entry}' would block every visitor (a /0 range). Block a narrower range, or stop the project instead.`
            : `Invalid CIDR prefix in '${entry}'`,
        );
      }
      return `${ip}/${prefix}`;
    }
    return ip;
  }

  private clampVital(value: number | undefined, max: number): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return null;
    }
    return Math.min(value, max);
  }

  /**
   * Path-only sanitisation: query strings and fragments routinely carry
   * tokens, emails and search terms, so they are never stored. Anything
   * that is not a plausible path collapses to '/'.
   */
  sanitizeAnalyticsPath(raw?: string): string {
    let path = String(raw || '/')
      .split(/[?#]/)[0]
      .trim();
    if (!path.startsWith('/')) path = `/${path}`;
    // Drop control chars / backslashes / whitespace runs.
    path = path.replace(/[\s\\\u0000-\u001f\u007f]+/g, '-');
    try {
      path = decodeURIComponent(path);
    } catch {
      /* keep the raw form */
    }
    path = path.split(/[?#]/)[0];
    return (path || '/').slice(0, 255);
  }

  private sanitizeReferrerHost(raw?: string): string {
    if (!raw) return 'Direct';
    const host = raw
      .trim()
      .replace(/^https?:\/\//i, '')
      .split(/[/?#]/)[0]
      .toLowerCase();
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)
      ? host.slice(0, 255)
      : 'Direct';
  }

  private sanitizeCountry(raw?: string): string {
    const code = String(raw || '')
      .trim()
      .toUpperCase();
    // Never invent a country: unknown stays unknown.
    return /^[A-Z]{2}$/.test(code) && code !== 'XX' ? code : 'Unknown';
  }

  private sanitizeDevice(raw?: string): string {
    const device = String(raw || '')
      .trim()
      .toLowerCase();
    return ['mobile', 'tablet', 'desktop'].includes(device)
      ? device
      : 'unknown';
  }

  private isBotUserAgent(userAgent?: string): boolean {
    return /bot|crawler|spider|headless|lighthouse|pingdom|uptimerobot|curl\/|wget\//i.test(
      userAgent || '',
    );
  }

  /** Opportunistic retention prune, at most once an hour per process. */
  private async pruneAnalyticsIfDue() {
    const now = Date.now();
    if (now - this.lastAnalyticsPruneAt < 60 * 60_000) return;
    this.lastAnalyticsPruneAt = now;
    const cutoff = new Date(
      now - ANALYTICS_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    );
    await Promise.allSettled([
      this.prisma.projectPageView.deleteMany({
        where: { createdAt: { lt: cutoff } },
      }),
      this.prisma.projectWebVital.deleteMany({
        where: { createdAt: { lt: cutoff } },
      }),
    ]);
  }

  async recordPageView(input: {
    projectId: string;
    path?: string;
    referrer?: string;
    country?: string;
    ip?: string;
    userAgent?: string;
  }) {
    const project = await this.prisma.project.findUnique({
      where: { id: input.projectId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (this.isBotUserAgent(input.userAgent)) {
      return { recorded: false, reason: 'bot' as const };
    }

    const dayKey = new Date().toISOString().slice(0, 10);
    // HMAC with a server-side secret (not a bare hash): an IPv4 address
    // space is small enough to brute-force against an unsalted SHA-256.
    const salt =
      process.env.ANALYTICS_HASH_SALT?.trim() || resolveEncryptionSecret();
    const visitorHash = crypto
      .createHmac('sha256', salt)
      .update(
        `${input.projectId}|${input.ip || 'anon'}|${input.userAgent || ''}|${dayKey}`,
      )
      .digest('hex');

    void this.pruneAnalyticsIfDue();
    const row = await this.prisma.projectPageView.create({
      data: {
        projectId: input.projectId,
        path: this.sanitizeAnalyticsPath(input.path),
        referrer: this.sanitizeReferrerHost(input.referrer),
        country: this.sanitizeCountry(input.country),
        visitorHash,
      },
    });
    return { recorded: true as const, id: row.id };
  }

  async recordWebVital(input: {
    projectId: string;
    path?: string;
    lcp?: number;
    cls?: number;
    inp?: number;
    fcp?: number;
    ttfb?: number;
    device?: string;
    userAgent?: string;
  }) {
    const project = await this.prisma.project.findUnique({
      where: { id: input.projectId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (this.isBotUserAgent(input.userAgent)) {
      return { recorded: false, reason: 'bot' as const };
    }
    const values = {
      lcp: this.clampVital(input.lcp, 600_000),
      cls: this.clampVital(input.cls, 100),
      inp: this.clampVital(input.inp, 600_000),
      fcp: this.clampVital(input.fcp, 600_000),
      ttfb: this.clampVital(input.ttfb, 600_000),
    };
    if (Object.values(values).every((v) => v === null)) {
      return { recorded: false, reason: 'no-metrics' as const };
    }

    void this.pruneAnalyticsIfDue();
    const row = await this.prisma.projectWebVital.create({
      data: {
        projectId: input.projectId,
        path: this.sanitizeAnalyticsPath(input.path),
        ...values,
        device: this.sanitizeDevice(input.device),
      },
    });
    return { recorded: true as const, id: row.id };
  }

  async getAnalytics(
    userId: string,
    projectId: string,
    range = '7d',
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    const since = this.getRangeStart(range);

    // Bounded read: aggregation happens in memory, so an unbounded scan
    // would let one busy (or spammed) project exhaust API memory. The
    // truncation is disclosed to the caller instead of hidden.
    const ANALYTICS_ROW_CAP = 50_000;
    const rows = await this.prisma.projectPageView.findMany({
      where: { projectId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: ANALYTICS_ROW_CAP,
    });
    rows.reverse();

    const uniqueVisitors = new Set(rows.map((r) => r.visitorHash)).size;

    const countBy = (getter: (r: (typeof rows)[number]) => string) => {
      const map = new Map<string, number>();
      for (const r of rows) {
        const key = getter(r);
        map.set(key, (map.get(key) || 0) + 1);
      }
      return Array.from(map.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8);
    };

    // Zero-filled UTC buckets (hourly for 24h, daily otherwise) so gaps
    // render as gaps instead of vanishing, and bucket days match the
    // UTC day used in the visitor hash.
    const hourly = range === '24h';
    const bucketMs = hourly ? 60 * 60_000 : 24 * 60 * 60_000;
    const bucketCount = hourly ? 24 : range === '30d' ? 30 : 7;
    const endBucket = Math.floor(Date.now() / bucketMs) * bucketMs;
    const buckets = Array.from({ length: bucketCount }, (_, i) => ({
      start: endBucket - (bucketCount - 1 - i) * bucketMs,
      views: 0,
      visitors: new Set<string>(),
    }));
    for (const r of rows) {
      const start =
        Math.floor(new Date(r.createdAt).getTime() / bucketMs) * bucketMs;
      const bucket = buckets.find((b) => b.start === start);
      if (!bucket) continue;
      bucket.views += 1;
      bucket.visitors.add(r.visitorHash);
    }
    const dailySeries = buckets.map((b) => {
      const d = new Date(b.start);
      return {
        day: hourly
          ? `${String(d.getUTCHours()).padStart(2, '0')}:00 UTC`
          : d.toISOString().slice(0, 10),
        views: b.views,
        visitors: b.visitors.size,
      };
    });

    return {
      range,
      seriesGranularity: hourly ? 'hour' : 'day',
      // Visitor hashes rotate daily, so a multi-day unique count is a
      // count of visitor-days, not distinct people over the whole range.
      uniqueVisitorsNote:
        'Unique visitors are counted per UTC day (hashes rotate daily), so multi-day totals are visitor-days.',
      truncated: rows.length >= ANALYTICS_ROW_CAP,
      privacy: ANALYTICS_PRIVACY_DISCLOSURE,
      totalPageViews: rows.length,
      uniqueVisitors,
      topPages: countBy((r) => r.path).map(([path, views]) => ({
        path,
        views,
      })),
      countries: countBy((r) => r.country).map(([country, views]) => ({
        country,
        views,
      })),
      referrers: countBy((r) => r.referrer || 'Direct').map(
        ([referrer, views]) => ({ referrer, views }),
      ),
      dailySeries,
    };
  }

  async getSpeedInsights(
    userId: string,
    projectId: string,
    range = '7d',
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    const since = this.getRangeStart(range);

    const SAMPLE_CAP = 1000;
    const fetched = await this.prisma.projectWebVital.findMany({
      where: { projectId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: SAMPLE_CAP + 1,
    });
    const truncated = fetched.length > SAMPLE_CAP;
    const rows = fetched.slice(0, SAMPLE_CAP);

    const numList = (k: 'lcp' | 'cls' | 'inp' | 'fcp' | 'ttfb') =>
      rows.map((r) => r[k]).filter((v): v is number => typeof v === 'number');

    const metricSamples = {
      lcp: numList('lcp').length,
      cls: numList('cls').length,
      inp: numList('inp').length,
      fcp: numList('fcp').length,
      ttfb: numList('ttfb').length,
    };
    const lcpP75 = this.percentile(numList('lcp'), 75);
    const clsP75 = this.percentile(numList('cls'), 75);
    const inpP75 = this.percentile(numList('inp'), 75);
    const fcpP75 = this.percentile(numList('fcp'), 75);
    const ttfbP75 = this.percentile(numList('ttfb'), 75);

    // Semay composite (not a Google score): penalties past the Core Web
    // Vitals "good" thresholds. Only computed when all three core
    // metrics actually have samples — otherwise it would invent a 100.
    let score: number | null = null;
    if (lcpP75 !== null && clsP75 !== null && inpP75 !== null) {
      const lcpPenalty =
        lcpP75 > 2500 ? Math.min(40, (lcpP75 - 2500) / 100) : 0;
      const clsPenalty = clsP75 > 0.1 ? Math.min(30, (clsP75 - 0.1) * 100) : 0;
      const inpPenalty = inpP75 > 200 ? Math.min(30, (inpP75 - 200) / 15) : 0;
      score = Math.max(
        0,
        Math.round(100 - lcpPenalty - clsPenalty - inpPenalty),
      );
    }

    const byRoute = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!byRoute.has(r.path)) byRoute.set(r.path, []);
      byRoute.get(r.path)!.push(r);
    }

    const routes = Array.from(byRoute.entries())
      .map(([path, list]) => ({
        path,
        samples: list.length,
        lcpP75: this.percentile(
          list
            .map((i) => i.lcp)
            .filter((v): v is number => typeof v === 'number'),
          75,
        ),
        clsP75: this.percentile(
          list
            .map((i) => i.cls)
            .filter((v): v is number => typeof v === 'number'),
          75,
        ),
        inpP75: this.percentile(
          list
            .map((i) => i.inp)
            .filter((v): v is number => typeof v === 'number'),
          75,
        ),
      }))
      .sort((a, b) => b.samples - a.samples)
      .slice(0, 10);

    return {
      range,
      // p75 values come from at most the 1,000 most recent samples.
      sampleCap: SAMPLE_CAP,
      truncated,
      metricSamples,
      scoreNote:
        'Semay composite of LCP/CLS/INP p75 vs Core Web Vitals thresholds; shown only when all three have samples. Not a Google score.',
      privacy: ANALYTICS_PRIVACY_DISCLOSURE,
      sampleCount: rows.length,
      score,
      lcpP75,
      clsP75,
      inpP75,
      fcpP75,
      ttfbP75,
      routes,
    };
  }

  async getRuntimeLogs(
    userId: string,
    projectId: string,
    tail = 200,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    // Clamp tail here too: slice(-NaN) returns everything, and an
    // unbounded tail would spawn oversized docker-logs reads.
    const safeTail = Math.min(
      1000,
      Math.max(10, Math.floor(Number(tail)) || 200),
    );
    const containerIds = Array.from(
      new Set(
        [
          ...(project.containerIds || []),
          ...(project.containerId ? [project.containerId] : []),
        ].filter(Boolean),
      ),
    ).slice(0, 10);
    if (containerIds.length === 0) {
      return {
        containerId: null,
        containerIds: [],
        status: project.status,
        lines: [],
        unavailable: false,
        fetchedAt: new Date().toISOString(),
      };
    }

    const perReplica = await Promise.all(
      containerIds.map(async (cid, idx) => {
        const replicaLines = await this.appRunner.getRuntimeLogs(
          cid,
          safeTail,
        );
        return containerIds.length > 1
          ? replicaLines.map((l) => `[r${idx + 1}] ${l}`)
          : replicaLines;
      }),
    );
    const lines = perReplica.flat().slice(-safeTail);
    return {
      containerId: project.containerId || containerIds[0],
      containerIds,
      status: project.status,
      lines,
      // Containers are recorded but produced no lines: either the app
      // truly logged nothing or docker/the container is gone. The UI
      // must not present that as a healthy empty stream.
      unavailable: lines.length === 0,
      fetchedAt: new Date().toISOString(),
    };
  }

  async attachStorageBucket(
    userId: string,
    projectId: string,
    bucketId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const bucket = await this.prisma.storageBucket.findFirst({
      where: { id: bucketId, ...workspaceWhere(userId, organizationId) },
    });
    if (!bucket) {
      throw new NotFoundException('Storage bucket not found');
    }

    const plainSecret = this.encryption.decrypt(bucket.secretKey);
    // Apps must reach storage at the public endpoint when one is configured;
    // the stored endpointUrl may be the internal MinIO address. Strip any
    // legacy /<bucket> suffix so SDKs get the root endpoint.
    const rawPublicEndpoint = (process.env.MINIO_PUBLIC_ENDPOINT || '')
      .trim()
      .replace(/\/+$/, '');
    let endpoint = rawPublicEndpoint
      ? rawPublicEndpoint.startsWith('http')
        ? rawPublicEndpoint
        : `https://${rawPublicEndpoint}`
      : bucket.endpointUrl;
    if (endpoint.endsWith(`/${bucket.name}`)) {
      endpoint = endpoint.slice(0, -bucket.name.length - 1);
    }
    const pairs: Array<{ key: string; value: string; isSecret: boolean }> = [
      { key: 'SEMAY_STORAGE_BUCKET', value: bucket.name, isSecret: false },
      {
        key: 'SEMAY_STORAGE_ENDPOINT',
        value: endpoint,
        isSecret: false,
      },
      {
        key: 'SEMAY_STORAGE_ACCESS_KEY',
        value: bucket.accessKey,
        isSecret: true,
      },
      { key: 'SEMAY_STORAGE_SECRET_KEY', value: plainSecret, isSecret: true },
      // Standard AWS SDK names so off-the-shelf S3 clients work unchanged.
      { key: 'AWS_ACCESS_KEY_ID', value: bucket.accessKey, isSecret: true },
      { key: 'AWS_SECRET_ACCESS_KEY', value: plainSecret, isSecret: true },
      { key: 'AWS_REGION', value: 'us-east-1', isSecret: false },
      { key: 'AWS_ENDPOINT_URL_S3', value: endpoint, isSecret: false },
      { key: 'S3_BUCKET', value: bucket.name, isSecret: false },
    ];

    for (const item of pairs) {
      const storedVal = item.isSecret
        ? this.encryption.encrypt(item.value)
        : item.value;
      await this.prisma.environmentVariable.upsert({
        where: {
          projectId_key_environment: {
            projectId,
            key: item.key,
            environment: 'ALL',
          },
        },
        create: {
          projectId,
          key: item.key,
          value: storedVal,
          environment: 'ALL',
          isSecret: item.isSecret,
        },
        update: {
          value: storedVal,
          isSecret: item.isSecret,
        },
      });
    }

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'storage',
      action: 'BUCKET_ATTACHED',
      title: 'Storage bucket attached to project',
      subtitle: `${bucket.name} -> ${project.name}`,
    });

    return {
      success: true,
      message: `Bucket '${bucket.name}' attached to '${project.name}' (SEMAY_STORAGE_* and AWS_*/S3_BUCKET env vars injected). Redeploy the project to apply them to running containers.`,
    };
  }

  /** Env keys attachStorageBucket injects (environment ALL). */
  private static readonly BUCKET_ENV_KEYS = [
    'SEMAY_STORAGE_BUCKET',
    'SEMAY_STORAGE_ENDPOINT',
    'SEMAY_STORAGE_ACCESS_KEY',
    'SEMAY_STORAGE_SECRET_KEY',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_REGION',
    'AWS_ENDPOINT_URL_S3',
    'S3_BUCKET',
  ];

  /**
   * Which bucket (if any) is attached to this project, derived from the
   * injected SEMAY_STORAGE_BUCKET env var — the actual mechanism the app
   * reads at deploy time, so this cannot drift from reality.
   */
  async getStorageAttachment(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    const vars = await this.prisma.environmentVariable.findMany({
      where: {
        projectId,
        environment: 'ALL',
        key: { in: ProjectInsightsService.BUCKET_ENV_KEYS },
      },
      select: { key: true, value: true },
    });
    const bucketVar = vars.find((v) => v.key === 'SEMAY_STORAGE_BUCKET');
    return {
      bucketName: bucketVar?.value || null,
      envKeysPresent: vars.map((v) => v.key),
    };
  }

  async detachStorageBucket(
    userId: string,
    projectId: string,
    bucketId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const bucket = await this.prisma.storageBucket.findFirst({
      where: { id: bucketId, ...workspaceWhere(userId, organizationId) },
    });
    if (!bucket) {
      throw new NotFoundException('Storage bucket not found');
    }
    const attachment = await this.getStorageAttachment(
      userId,
      projectId,
      organizationId,
    );
    if (attachment.bucketName !== bucket.name) {
      throw new BadRequestException(
        attachment.bucketName
          ? `Bucket '${attachment.bucketName}' is attached to this project, not '${bucket.name}'. Detach that bucket instead; nothing was changed.`
          : `Bucket '${bucket.name}' is not attached to this project; nothing was changed.`,
      );
    }
    const removed = await this.prisma.environmentVariable.deleteMany({
      where: {
        projectId,
        environment: 'ALL',
        key: { in: ProjectInsightsService.BUCKET_ENV_KEYS },
      },
    });
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'storage',
      action: 'BUCKET_DETACHED',
      title: 'Storage bucket detached from project',
      subtitle: `${bucket.name} -/-> ${project.name}`,
    });
    return {
      success: true,
      message: `Bucket '${bucket.name}' detached from '${project.name}' (${removed.count} storage env vars removed). The bucket and its objects are untouched. Redeploy the project to apply the change to running containers.`,
    };
  }

  async getFirewall(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(
      userId,
      projectId,
      organizationId,
    );
    let config = await this.prisma.projectFirewallConfig.findUnique({
      where: { projectId },
    });
    if (!config) {
      config = await this.prisma.projectFirewallConfig.create({
        data: {
          projectId,
          enabled: true,
          // Stored-only toggle; default off so a fresh config never
          // claims DDoS protection the edge does not provide.
          ddosProtection: false,
          blockBots: false,
          blockedIps: [],
          rateLimitRpm: 120,
          rateLimitPath: '/api/*',
        },
      });
    }
    // Enforcement truth from the live edge, not the stored row: null means
    // Caddy could not be read, so the UI must say "unknown", not assume
    // the saved rules are active. Rate-limit/DDoS are never enforced
    // (stock Caddy build has no rate-limit module; no DDoS layer exists).
    const edgeState =
      typeof this.proxy.getFirewallRouteState === 'function'
        ? await this.proxy
            .getFirewallRouteState(project.name)
            .catch(() => null)
        : null;
    const enforcement = {
      blockedIps:
        edgeState === null
          ? null
          : Boolean(
              config.enabled &&
                config.blockedIps.length > 0 &&
                edgeState.ipRoutePresent,
            ),
      blockBots:
        edgeState === null
          ? null
          : Boolean(
              config.enabled && config.blockBots && edgeState.botRoutePresent,
            ),
      rateLimitRpm: false as const,
      ddosProtection: false as const,
    };
    return {
      ...config,
      proxySynced: edgeState === null ? null : true,
      enforcement,
    };
  }

  async updateFirewall(
    userId: string,
    projectId: string,
    dto: FirewallUpdateInput,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const existing = await this.getFirewall(userId, projectId, organizationId);

    if (Array.isArray(dto.blockedIps) && dto.blockedIps.length > 500) {
      throw new BadRequestException(
        'At most 500 blocked IP/CIDR entries are supported per project.',
      );
    }
    const normalizedIps = Array.isArray(dto.blockedIps)
      ? Array.from(
          new Set(
            dto.blockedIps
              .map((ip) => ip.trim())
              .filter(Boolean)
              .map((ip) => this.normalizeIpOrCidr(ip)),
          ),
        )
      : existing.blockedIps;

    const rateLimitRpm =
      typeof dto.rateLimitRpm === 'number'
        ? Math.min(Math.max(Math.round(dto.rateLimitRpm), 10), 10000)
        : existing.rateLimitRpm;

    if (
      typeof dto.rateLimitPath === 'string' &&
      dto.rateLimitPath.trim() &&
      !/^\/[A-Za-z0-9\/_\-.~%*]*$/.test(dto.rateLimitPath.trim())
    ) {
      throw new BadRequestException(
        'Rate-limit route pattern must start with / and contain only path characters (for example /api/*).',
      );
    }
    const rateLimitPath =
      typeof dto.rateLimitPath === 'string' && dto.rateLimitPath.trim()
        ? dto.rateLimitPath.trim().slice(0, 255)
        : existing.rateLimitPath;

    const updated = await this.prisma.projectFirewallConfig.update({
      where: { projectId },
      data: {
        enabled: dto.enabled ?? existing.enabled,
        ddosProtection: dto.ddosProtection ?? existing.ddosProtection,
        blockBots: dto.blockBots ?? existing.blockBots,
        blockedIps: normalizedIps,
        rateLimitRpm,
        rateLimitPath,
      },
    });

    const proxySynced = await this.proxy.applyProjectFirewall(
      project.name,
      project.domains.map((d) => d.domain),
      updated.blockedIps,
      updated.enabled,
      { blockBots: updated.blockBots },
    );

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'FIREWALL_UPDATED',
      title: 'Project firewall updated',
subtitle: `${project.name} · ${updated.blockedIps.length} blocked IPs · bot shield ${updated.blockBots ? 'on' : 'off'} · edge sync ${proxySynced ? 'confirmed' : 'unconfirmed'}`,
    });

    return {
      ...updated,
      proxySynced,
      // Honest enforcement status: IP blocking / bot filtering sync to the
      // proxy; per-path rate limiting and DDoS toggles are stored config
      // that the edge does not enforce yet.
      enforcement: {
        // Only claim enforcement for rules that are enabled, non-empty
        // and confirmed synced to Caddy.
        blockedIps: Boolean(
          proxySynced && updated.enabled && updated.blockedIps.length > 0,
        ),
        blockBots: Boolean(proxySynced && updated.enabled && updated.blockBots),
        rateLimitRpm: false,
        ddosProtection: false,
      },
    };
  }
  // ------------------------------------------------------------------
  // Alerts (derived live from real rows; no push delivery yet)
  // ------------------------------------------------------------------

  /**
   * Current problems for one project, computed from deployments, captured
   * traces, container metrics and web vitals. This is an on-demand check,
   * not a paging system: nothing is sent anywhere until a scheduler /
   * notification wiring calls it (reported as shared wiring).
   */
  async getProjectAlerts(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [deployments, traces, metrics, vitals] = await Promise.all([
      this.prisma.deployment.findMany({
        where: { projectId, createdAt: { gte: since24h } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: { id: true, status: true, branch: true, createdAt: true },
      }),
      this.prisma.requestTrace.findMany({
        where: { projectId, createdAt: { gte: since24h } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          statusCode: true,
          totalMs: true,
          path: true,
          createdAt: true,
        },
      }),
      this.prisma.containerMetric.findMany({
        where: { projectId, createdAt: { gte: since24h } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          cpuPercent: true,
          memoryMb: true,
          memoryLimitMb: true,
          status: true,
          createdAt: true,
        },
      }),
      this.prisma.projectWebVital.findMany({
        where: { projectId, createdAt: { gte: since24h }, lcp: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { lcp: true },
      }),
    ]);

    const alerts: Array<{
      severity: 'critical' | 'warning' | 'info';
      kind: string;
      title: string;
      detail: string;
      evidence: string;
    }> = [];

    const failed = deployments.filter((d) =>
      ['FAILED', 'ERROR'].includes(String(d.status).toUpperCase()),
    );
    if (failed.length > 0) {
      alerts.push({
        severity: 'critical',
        kind: 'deployment-failed',
        title: `${failed.length} failed deployment${failed.length === 1 ? '' : 's'} in the last 24h`,
        detail: `Most recent failure was branch ${failed[0].branch || 'unknown'}. Check the build log before redeploying.`,
        evidence: `${deployments.length} deployment(s) examined`,
      });
    }

    const serverErrors = traces.filter((t) => t.statusCode >= 500);
    if (serverErrors.length > 0) {
      alerts.push({
        severity: 'critical',
        kind: 'trace-5xx',
        title: `${serverErrors.length} captured trace${serverErrors.length === 1 ? '' : 's'} returned 5xx`,
        detail: `Latest: ${serverErrors[0].path} returned ${serverErrors[0].statusCode}. Traces are manual probes, so this is a sample, not an error rate.`,
        evidence: `${traces.length} trace(s) in 24h`,
      });
    }
    const slow = traces.filter((t) => t.totalMs >= 2000);
    if (slow.length > 0 && serverErrors.length === 0) {
      alerts.push({
        severity: 'warning',
        kind: 'trace-slow',
        title: `${slow.length} captured trace${slow.length === 1 ? '' : 's'} took 2s or more`,
        detail: `Slowest probe: ${Math.max(...slow.map((t) => t.totalMs))}ms. Compare the app-processing span against body-read time.`,
        evidence: `${traces.length} trace(s) in 24h`,
      });
    }

    const recent = metrics.slice(0, 3);
    if (recent.length === 3 && recent.every((m) => m.cpuPercent >= 90)) {
      alerts.push({
        severity: 'warning',
        kind: 'cpu-sustained',
        title: 'CPU at or above 90% for the last 3 samples',
        detail:
          'Samples are taken about every 30 seconds. Sustained saturation usually means the app needs a bigger plan or a hot loop fixed.',
        evidence: recent.map((m) => `${Math.round(m.cpuPercent)}%`).join(', '),
      });
    }
    if (
      recent.length === 3 &&
      recent.every(
        (m) => m.memoryLimitMb > 0 && m.memoryMb / m.memoryLimitMb >= 0.9,
      )
    ) {
      alerts.push({
        severity: 'critical',
        kind: 'memory-sustained',
        title: 'Memory at or above 90% of the limit for the last 3 samples',
        detail:
          'The container is close to being OOM-killed. Raise the memory limit or find the leak.',
        evidence: recent
          .map((m) => `${Math.round(m.memoryMb)}/${m.memoryLimitMb} MB`)
          .join(', '),
      });
    }
    if (
      project.status === 'ACTIVE' &&
      project.containerId &&
      metrics.length === 0
    ) {
      alerts.push({
        severity: 'warning',
        kind: 'metrics-missing',
        title: 'No container metrics in the last 24h',
        detail:
          'The project looks active but the metrics collector recorded nothing. Monitoring charts will be empty until collection resumes.',
        evidence: '0 samples in 24h',
      });
    }

    if (vitals.length >= 10) {
      const lcpP75 = this.percentile(
        vitals
          .map((v) => v.lcp)
          .filter((v): v is number => typeof v === 'number'),
        75,
      );
      if (lcpP75 !== null && lcpP75 > 4000) {
        alerts.push({
          severity: 'warning',
          kind: 'lcp-poor',
          title: `Largest Contentful Paint p75 is ${Math.round(lcpP75)}ms`,
          detail:
            'Real visitors wait over 4 seconds for the main content. Check Speed Insights per route.',
          evidence: `${vitals.length} vitals sample(s) in 24h`,
        });
      }
    }

    return {
      projectId,
      projectName: project.name,
      checkedAt: new Date().toISOString(),
      delivery:
        'On-demand only: alerts are computed when this is opened. No email/webhook paging is wired yet.',
      alerts,
    };
  }

  // ------------------------------------------------------------------
  // Edge-cache purge for one project (optionally one path prefix)
  // ------------------------------------------------------------------

  async purgeProjectEdgeCache(
    userId: string,
    projectId: string,
    pathPrefix?: string,
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    if (!this.edgeCache) {
      throw new ServiceUnavailableException(
        'Per-project cache purge is not wired on this server yet (EdgeCacheService is not exported to the projects module). Workspace purge on the Edge Cache page still works.',
      );
    }
    const cleanPrefix = pathPrefix
      ? this.sanitizeAnalyticsPath(pathPrefix)
      : undefined;
    return this.edgeCache.purgeForProject(
      userId,
      organizationId,
      projectId,
      cleanPrefix,
    );
  }

  // ------------------------------------------------------------------
  // Log drain webhook (HMAC-signed, SSRF-guarded)
  //
  // Interim storage: one SystemSetting row per project
  // (key `logDrain:<projectId>`), secret encrypted at rest. A dedicated
  // LogDrain model is the right long-term home and is reported as a
  // schema request; this keeps the feature real without a migration.
  // Delivery is manual ("send recent logs now") plus test-send; a
  // scheduler calling deliverLogDrainBatch() is the remaining wiring
  // for continuous streaming.
  // ------------------------------------------------------------------

  private logDrainKey(projectId: string) {
    return `logDrain:${projectId}`;
  }

  private async readLogDrainConfig(
    projectId: string,
  ): Promise<LogDrainConfig | null> {
    const row = await this.prisma.systemSetting.findUnique({
      where: { key: this.logDrainKey(projectId) },
    });
    if (!row || typeof row.value !== 'object' || row.value === null) {
      return null;
    }
    const value = row.value as unknown as LogDrainConfig;
    return value.url && value.secretEnc ? value : null;
  }

  private async writeLogDrainConfig(
    projectId: string,
    config: LogDrainConfig,
    userId?: string,
  ) {
    await this.prisma.systemSetting.upsert({
      where: { key: this.logDrainKey(projectId) },
      create: {
        key: this.logDrainKey(projectId),
        value: config as any,
        description: 'Per-project log drain webhook (interim storage)',
        updatedById: userId ?? null,
      },
      update: { value: config as any, updatedById: userId ?? null },
    });
  }

  private publicLogDrain(config: LogDrainConfig | null) {
    if (!config) return { configured: false as const };
    return {
      configured: true as const,
      url: maskLogDrainUrl(config.url),
      enabled: config.enabled,
      hasSecret: true,
      createdAt: config.createdAt,
      updatedAt: config.updatedAt,
      lastDeliveryAt: config.lastDeliveryAt ?? null,
      lastDeliveryStatus: config.lastDeliveryStatus ?? null,
      deliveryMode:
        'Manual flush + test-send. Continuous streaming needs a scheduler (not wired yet).',
    };
  }

  async getLogDrain(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    return this.publicLogDrain(await this.readLogDrainConfig(projectId));
  }

  async upsertLogDrain(
    userId: string,
    projectId: string,
    dto: { url: string; enabled?: boolean; rotateSecret?: boolean },
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    let parsed: URL;
    try {
      parsed = assertLogDrainUrl(dto.url || '');
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
    await this.assertDrainHostPublic(parsed);

    const existing = await this.readLogDrainConfig(projectId);
    const now = new Date().toISOString();
    let plainSecret: string | null = null;
    let secretEnc = existing?.secretEnc;
    if (!secretEnc || dto.rotateSecret) {
      plainSecret = generateLogDrainSecret();
      secretEnc = this.encryption.encrypt(plainSecret);
    }
    const config: LogDrainConfig = {
      url: parsed.toString(),
      secretEnc,
      enabled: dto.enabled ?? existing?.enabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastDeliveryAt: existing?.lastDeliveryAt ?? null,
      lastDeliveryStatus: existing?.lastDeliveryStatus ?? null,
      lastBatchHash: existing?.lastBatchHash ?? null,
    };
    await this.writeLogDrainConfig(projectId, config, userId);
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'LOG_DRAIN_UPDATED',
      title: 'Log drain webhook updated',
      subtitle: `${project.name} -> ${maskLogDrainUrl(config.url)}`,
    });
    return {
      ...this.publicLogDrain(config),
      // Shown exactly once, when created or rotated. Never returned again.
      ...(plainSecret
        ? {
            secret: plainSecret,
            secretNote:
              'Copy this signing secret now; it will not be shown again. Verify deliveries with HMAC-SHA256 over "<timestamp>.<body>".',
          }
        : {}),
    };
  }

  async deleteLogDrain(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    await this.prisma.systemSetting
      .delete({ where: { key: this.logDrainKey(projectId) } })
      .catch(() => null);
    return { configured: false as const, deleted: true };
  }

  /** DNS check, isolated so tests can stub resolution. */
  protected async assertDrainHostPublic(url: URL): Promise<void> {
    try {
      await assertLogDrainHostResolvesPublic(url, async (hostname) => {
        const records = await dns.promises.lookup(hostname, { all: true });
        return records.map((r) => r.address);
      });
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
  }

  private async postToLogDrain(
    config: LogDrainConfig,
    payload: Record<string, unknown>,
  ): Promise<{ ok: boolean; status: number | null; error?: string }> {
    const url = assertLogDrainUrl(config.url);
    await this.assertDrainHostPublic(url);
    const body = JSON.stringify(payload);
    const timestamp = new Date().toISOString();
    const secret = this.encryption.decrypt(config.secretEnc);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url.toString(), {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Semay-Log-Drain/1.0',
          'X-Semay-Timestamp': timestamp,
          'X-Semay-Signature': signLogDrainPayload(secret, timestamp, body),
        },
        body,
        signal: controller.signal,
      });
      return { ok: res.ok, status: res.status };
    } catch (err: any) {
      return {
        ok: false,
        status: null,
        error:
          err?.name === 'AbortError'
            ? 'Receiver did not answer within 5 seconds.'
            : `Delivery failed: ${err?.message || 'network error'}`,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async recordDrainDelivery(
    projectId: string,
    config: LogDrainConfig,
    result: { ok: boolean; status: number | null; error?: string },
    batchHash?: string,
  ) {
    const updated: LogDrainConfig = {
      ...config,
      updatedAt: new Date().toISOString(),
      lastDeliveryAt: new Date().toISOString(),
      lastDeliveryStatus: result.ok
        ? `Delivered (HTTP ${result.status})`
        : result.error || `Receiver returned HTTP ${result.status}`,
      ...(batchHash ? { lastBatchHash: batchHash } : {}),
    };
    await this.writeLogDrainConfig(projectId, updated);
    return updated;
  }

  async testLogDrain(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const config = await this.readLogDrainConfig(projectId);
    if (!config) {
      throw new BadRequestException(
        'No log drain is configured for this project.',
      );
    }
    const result = await this.postToLogDrain(config, {
      type: 'semay.log_drain.test',
      projectId,
      projectName: project.name,
      sentAt: new Date().toISOString(),
      lines: [
        'Semay log drain test delivery — if you can read this, signing and routing work.',
      ],
    });
    const updated = await this.recordDrainDelivery(projectId, config, result);
    return { ...result, drain: this.publicLogDrain(updated) };
  }

  /**
   * Send the project's recent runtime log lines to its drain now.
   * Lines are secret-redacted before they leave Semay. Identical repeat
   * batches are skipped via a stored hash (tail overlap can still resend
   * some lines after new output arrives — receivers should dedupe).
   */
  async deliverLogDrainBatch(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const config = await this.readLogDrainConfig(projectId);
    if (!config) {
      throw new BadRequestException(
        'No log drain is configured for this project.',
      );
    }
    if (!config.enabled) {
      throw new BadRequestException('This log drain is disabled.');
    }
    const runtime = await this.getRuntimeLogs(
      userId,
      projectId,
      100,
      organizationId,
    );
    const lines = runtime.lines.map((line) => redactSecrets(line));
    if (lines.length === 0) {
      return {
        ok: true,
        status: null,
        linesSent: 0,
        skipped: 'No runtime log lines to send yet.',
        drain: this.publicLogDrain(config),
      };
    }
    const batchHash = crypto
      .createHash('sha256')
      .update(lines.join('\n'))
      .digest('hex');
    if (config.lastBatchHash === batchHash) {
      return {
        ok: true,
        status: null,
        linesSent: 0,
        skipped:
          'These exact lines were already delivered; nothing new since the last flush.',
        drain: this.publicLogDrain(config),
      };
    }
    const result = await this.postToLogDrain(config, {
      type: 'semay.log_drain.batch',
      projectId,
      projectName: project.name,
      sentAt: new Date().toISOString(),
      lines,
    });
    const updated = await this.recordDrainDelivery(
      projectId,
      config,
      result,
      result.ok ? batchHash : undefined,
    );
    return {
      ...result,
      linesSent: result.ok ? lines.length : 0,
      drain: this.publicLogDrain(updated),
    };
  }
}
