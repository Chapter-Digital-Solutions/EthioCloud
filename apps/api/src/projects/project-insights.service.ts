import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as net from 'net';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { AppRunnerService } from '../deployments/app-runner.service';
import { ProxyService } from '../domains/proxy.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';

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
  ) {}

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

  private percentile(values: number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(
      sorted.length - 1,
      Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
    );
    return Math.round(sorted[idx] * 1000) / 1000;
  }

  private normalizeIpOrCidr(entry: string): string {
    const trimmed = entry.trim();
    const [ip, prefixStr] = trimmed.split('/');
    const ipVersion = net.isIP(ip);
    if (!ipVersion) {
      throw new BadRequestException(`Invalid IP address or CIDR: '${entry}'`);
    }
    if (prefixStr !== undefined) {
      const prefix = Number(prefixStr);
      const maxPrefix = ipVersion === 4 ? 32 : 128;
      if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) {
        throw new BadRequestException(`Invalid CIDR prefix in '${entry}'`);
      }
      return `${ip}/${prefix}`;
    }
    return ip;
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

    const dayKey = new Date().toISOString().slice(0, 10);
    const visitorHash = crypto
      .createHash('sha256')
      .update(
        `${input.projectId}|${input.ip || 'anon'}|${input.userAgent || ''}|${dayKey}`,
      )
      .digest('hex');

    const cleanPath = (input.path || '/').slice(0, 255);
    const cleanRef = input.referrer
      ? input.referrer
          .replace(/^https?:\/\//i, '')
          .split('/')[0]
          .slice(0, 255)
      : 'Direct';
    const cleanCountry = (input.country || 'ET').toUpperCase().slice(0, 16);

    return this.prisma.projectPageView.create({
      data: {
        projectId: input.projectId,
        path: cleanPath,
        referrer: cleanRef,
        country: cleanCountry,
        visitorHash,
      },
    });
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
  }) {
    const project = await this.prisma.project.findUnique({
      where: { id: input.projectId },
      select: { id: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return this.prisma.projectWebVital.create({
      data: {
        projectId: input.projectId,
        path: (input.path || '/').slice(0, 255),
        lcp: typeof input.lcp === 'number' ? input.lcp : null,
        cls: typeof input.cls === 'number' ? input.cls : null,
        inp: typeof input.inp === 'number' ? input.inp : null,
        fcp: typeof input.fcp === 'number' ? input.fcp : null,
        ttfb: typeof input.ttfb === 'number' ? input.ttfb : null,
        device: (input.device || 'desktop').slice(0, 32),
      },
    });
  }

  async getAnalytics(
    userId: string,
    projectId: string,
    range = '7d',
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    const since = this.getRangeStart(range);

    const rows = await this.prisma.projectPageView.findMany({
      where: { projectId, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
    });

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

    const dailyMap = new Map<
      string,
      { views: number; visitors: Set<string> }
    >();
    for (const r of rows) {
      const day = r.createdAt.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      if (!dailyMap.has(day)) {
        dailyMap.set(day, { views: 0, visitors: new Set() });
      }
      const entry = dailyMap.get(day)!;
      entry.views += 1;
      entry.visitors.add(r.visitorHash);
    }

    return {
      range,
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
      dailySeries: Array.from(dailyMap.entries()).map(([day, val]) => ({
        day,
        views: val.views,
        visitors: val.visitors.size,
      })),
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

    const rows = await this.prisma.projectWebVital.findMany({
      where: { projectId, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });

    const numList = (k: 'lcp' | 'cls' | 'inp' | 'fcp' | 'ttfb') =>
      rows.map((r) => r[k]).filter((v): v is number => typeof v === 'number');

    const lcpP75 = this.percentile(numList('lcp'), 75);
    const clsP75 = this.percentile(numList('cls'), 75);
    const inpP75 = this.percentile(numList('inp'), 75);
    const fcpP75 = this.percentile(numList('fcp'), 75);
    const ttfbP75 = this.percentile(numList('ttfb'), 75);

    // Real Experience Score (0-100) weighted across LCP, CLS, INP
    let score = 100;
    if (rows.length > 0) {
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
      sampleCount: rows.length,
      score: rows.length > 0 ? score : null,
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
    const containerIds = Array.from(
      new Set(
        [
          ...(project.containerIds || []),
          ...(project.containerId ? [project.containerId] : []),
        ].filter(Boolean),
      ),
    );
    if (containerIds.length === 0) {
      return {
        containerId: null,
        containerIds: [],
        status: project.status,
        lines: [],
        fetchedAt: new Date().toISOString(),
      };
    }

    const perReplica = await Promise.all(
      containerIds.map(async (cid, idx) => {
        const replicaLines = await this.appRunner.getRuntimeLogs(cid, tail);
        return containerIds.length > 1
          ? replicaLines.map((l) => `[r${idx + 1}] ${l}`)
          : replicaLines;
      }),
    );
    const lines = perReplica.flat().slice(-tail);
    return {
      containerId: project.containerId || containerIds[0],
      containerIds,
      status: project.status,
      lines,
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
    const pairs: Array<{ key: string; value: string; isSecret: boolean }> = [
      { key: 'SEMAY_STORAGE_BUCKET', value: bucket.name, isSecret: false },
      {
        key: 'SEMAY_STORAGE_ENDPOINT',
        value: bucket.endpointUrl,
        isSecret: false,
      },
      {
        key: 'SEMAY_STORAGE_ACCESS_KEY',
        value: bucket.accessKey,
        isSecret: true,
      },
      { key: 'SEMAY_STORAGE_SECRET_KEY', value: plainSecret, isSecret: true },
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
      message: `Bucket '${bucket.name}' attached to '${project.name}' (SEMAY_STORAGE_* env vars injected).`,
    };
  }

  async getFirewall(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    await this.assertProject(userId, projectId, organizationId);
    let config = await this.prisma.projectFirewallConfig.findUnique({
      where: { projectId },
    });
    if (!config) {
      config = await this.prisma.projectFirewallConfig.create({
        data: {
          projectId,
          enabled: true,
          ddosProtection: true,
          blockBots: false,
          blockedIps: [],
          rateLimitRpm: 120,
          rateLimitPath: '/api/*',
        },
      });
    }
    return config;
  }

  async updateFirewall(
    userId: string,
    projectId: string,
    dto: FirewallUpdateInput,
    organizationId?: string,
  ) {
    const project = await this.assertProject(userId, projectId, organizationId);
    const existing = await this.getFirewall(userId, projectId, organizationId);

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
      subtitle: `${project.name} · ${updated.blockedIps.length} blocked IPs · ${updated.rateLimitRpm} req/min`,
    });

    return {
      ...updated,
      proxySynced,
    };
  }
}
