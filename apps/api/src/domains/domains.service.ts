import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as dns from 'dns';
import { execFile } from 'child_process';
import { PrismaService } from '../common/prisma/prisma.service';
import { ProxyService } from './proxy.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';

@Injectable()
export class DomainsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DomainsService.name);
  private tlsPollTimer: NodeJS.Timeout | null = null;

  constructor(
    private prisma: PrismaService,
    private proxy: ProxyService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined
    ) {
      return;
    }
    setTimeout(() => {
      this.syncAllRoutes().catch((err) =>
        this.logger.warn(
          `Initial Caddy route sync skipped: ${err?.message || err}`,
        ),
      );
    }, 1000);
    this.tlsPollTimer = setInterval(() => {
      this.reconcileProvisioningDomains().catch((err) =>
        this.logger.warn(`TLS reconciliation skipped: ${err?.message}`),
      );
    }, 5 * 60_000);
    this.tlsPollTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.tlsPollTimer) {
      clearInterval(this.tlsPollTimer);
      this.tlsPollTimer = null;
    }
  }

  async reconcileProvisioningDomains() {
    const pending = await this.prisma.customDomain.findMany({
      where: { verified: true, sslStatus: 'PROVISIONING' },
      take: 20,
    });
    for (const dom of pending) {
      if (this.proxy.isLocalDomain(dom.domain)) {
        await this.prisma.customDomain.update({
          where: { id: dom.id },
          data: { sslStatus: 'LOCAL_INTERNAL' },
        });
        continue;
      }
      const tlsReady = await this.proxy.isDomainTlsActive(dom.domain);
      if (tlsReady) {
        await this.prisma.customDomain.update({
          where: { id: dom.id },
          data: { sslStatus: 'SECURED' },
        });
      }
    }
  }

  private getDockerContainerHostPort(
    containerId?: string | null,
  ): Promise<number | null> {
    if (!containerId) return Promise.resolve(null);
    return new Promise((resolve) => {
      execFile(
        'docker',
        ['port', containerId],
        { timeout: 3000 },
        (err, stdout) => {
          if (err || !stdout) return resolve(null);
          const match = stdout.match(/:(\d+)\s*$/m);
          if (match) {
            const port = Number(match[1]);
            return resolve(port > 0 ? port : null);
          }
          resolve(null);
        },
      );
    });
  }

  private async resolveProjectHostPorts(project: {
    containerId?: string | null;
    containerIds?: string[] | null;
    deployments?: Array<{ containerId?: string | null; url?: string | null }>;
  }): Promise<number[]> {
    const containerIds = Array.from(
      new Set(
        [
          ...(project.containerIds || []),
          project.containerId,
          project.deployments?.[0]?.containerId,
        ].filter((c): c is string => Boolean(c)),
      ),
    );
    const resolved = await Promise.all(
      containerIds.map((cid) => this.getDockerContainerHostPort(cid)),
    );
    const ports = Array.from(
      new Set(resolved.filter((p): p is number => p !== null && p > 0)),
    );
    if (ports.length > 0) return ports;

    const latestUrl = project.deployments?.[0]?.url;
    const portMatch = latestUrl?.match(/:(\d+)/);
    if (portMatch) {
      const parsed = Number(portMatch[1]);
      const tlsCfg = this.proxy.getTlsConfig();
      if (
        parsed > 0 &&
        parsed !== tlsCfg.httpPort &&
        parsed !== tlsCfg.httpsPort &&
        parsed !== 80 &&
        parsed !== 443
      ) {
        return [parsed];
      }
    }
    return [];
  }

  private registerProjectRoute(
    host: string,
    ports: number[],
    healthCheckPath?: string | null,
  ): Promise<boolean> {
    if (ports.length === 1 && !healthCheckPath) {
      return this.proxy.registerRoute(host, ports[0]);
    }
    const upstream: number | number[] = ports.length === 1 ? ports[0] : ports;
    return this.proxy.registerRoute(
      host,
      upstream,
      healthCheckPath ? { healthCheckPath } : undefined,
    );
  }

  async syncAllRoutes() {
    const ready = await this.proxy.ensureCaddyServer();
    if (!ready) return;

    const projects = await this.prisma.project.findMany({
      where: {
        status: 'ACTIVE',
        OR: [
          { containerId: { not: null } },
          { containerIds: { isEmpty: false } },
        ],
      },
      select: {
        id: true,
        name: true,
        containerId: true,
        containerIds: true,
        healthCheckPath: true,
      },
    });

    for (const proj of projects) {
      const ports = await this.resolveProjectHostPorts(proj);
      if (ports.length > 0) {
        await this.registerProjectRoute(
          this.proxy.getSubdomainHost(proj.name),
          ports,
          proj.healthCheckPath,
        );
      }
    }

    const verifiedDomains = await this.prisma.customDomain.findMany({
      where: { verified: true },
      include: {
        project: {
          include: {
            deployments: {
              where: { status: 'READY', environment: 'PRODUCTION' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    for (const dom of verifiedDomains) {
      if (dom.redirectTo) {
        await this.proxy.registerRedirect(
          dom.domain,
          dom.redirectTo,
          dom.redirectStatusCode || 301,
        );
      } else {
        const ports = await this.resolveProjectHostPorts(dom.project);
        if (ports.length > 0) {
          await this.registerProjectRoute(
            dom.domain,
            ports,
            dom.project.healthCheckPath,
          );
        }
      }
    }
  }

  async getTlsStatus() {
    const config = this.proxy.getTlsConfig();
    const caddyReachable = await this.proxy.isCaddyReachable();
    return {
      ...config,
      caddyReachable,
    };
  }

  async findAllForUser(userId: string, organizationId?: string) {
    const domains = await this.prisma.customDomain.findMany({
      where: { project: workspaceWhere(userId, organizationId) },
      include: { project: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return domains.map((d) => ({
      ...d,
      expectedTarget: this.proxy.getSubdomainHost(d.project.name),
      isLocalDomain: this.proxy.isLocalDomain(d.domain),
    }));
  }

  async findForProject(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    return this.prisma.customDomain.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async addDomain(
    userId: string,
    projectId: string,
    rawDomain: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    const domain = rawDomain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');

    if (!domain || !domain.includes('.')) {
      throw new BadRequestException(
        'Please enter a valid domain name (e.g. app.yourdomain.com).',
      );
    }

    const existing = await this.prisma.customDomain.findUnique({
      where: { domain },
    });
    if (existing) {
      throw new ConflictException(`Domain '${domain}' is already registered.`);
    }

    const verificationToken = `semay-verify=${crypto.randomBytes(12).toString('hex')}`;

    const created = await this.prisma.customDomain.create({
      data: {
        projectId,
        domain,
        verified: false,
        sslStatus: 'PENDING',
        verificationToken,
      },
    });
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'domain',
      action: 'DOMAIN_ADDED',
      title: 'Custom domain added',
      subtitle: `${domain} -> ${project.name}`,
    });
    return created;
  }

  async verifyDomain(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
      include: {
        project: {
          include: {
            deployments: {
              where: { status: 'READY', environment: 'PRODUCTION' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    if (!record) throw new NotFoundException('Custom domain not found');

    let dnsVerified = false;
    const expectedTarget = this.proxy.getSubdomainHost(record.project.name);

    // Allow .localhost / .local domains to verify directly in local dev
    const isLocal = this.proxy.isLocalDomain(record.domain);
    if (isLocal) {
      dnsVerified = true;
    } else {
      try {
        const cnames = await dns.promises.resolveCname(record.domain);
        const tlsCfg = this.proxy.getTlsConfig();
        const baseDomain = (tlsCfg.baseDomain || '').toLowerCase();
        const isAllowedTarget = (raw: string) => {
          const target = raw.trim().replace(/\.+$/, '').toLowerCase();
          if (!target) return false;
          if (target === expectedTarget.toLowerCase()) return true;
          if (
            target === 'edge.semay.et' ||
            target === 'edge.semay.app' ||
            target.endsWith('.semay.app') ||
            target.endsWith('.semay.et')
          ) {
            return true;
          }
          if (
            baseDomain &&
            !this.proxy.isLocalDomain(baseDomain) &&
            (target === baseDomain || target.endsWith(`.${baseDomain}`))
          ) {
            return true;
          }
          return false;
        };
        if (cnames.some(isAllowedTarget)) {
          dnsVerified = true;
        }
      } catch {}

      if (!dnsVerified) {
        try {
          const txtRecords = await dns.promises.resolveTxt(
            `_semay.${record.domain}`,
          );
          const flat = txtRecords.flat();
          if (flat.includes(record.verificationToken)) {
            dnsVerified = true;
          }
        } catch {}
      }
    }

    if (!dnsVerified) {
      throw new BadRequestException(
        `DNS verification failed for '${record.domain}'. Add a CNAME pointing to '${expectedTarget}' or a TXT record at '_semay.${record.domain}' with value '${record.verificationToken}'.`,
      );
    }

    let routeSynced = false;
    if (record.redirectTo) {
      routeSynced = await this.proxy.registerRedirect(
        record.domain,
        record.redirectTo,
        record.redirectStatusCode || 301,
      );
    } else {
      const hostPorts = await this.resolveProjectHostPorts(record.project);
      if (hostPorts.length > 0) {
        routeSynced = await this.registerProjectRoute(
          record.domain,
          hostPorts,
          record.project.healthCheckPath,
        );
      }
    }

    let sslStatus: string;
    if (!routeSynced) {
      sslStatus = 'PENDING_PROXY';
    } else if (isLocal) {
      sslStatus = 'LOCAL_INTERNAL';
    } else {
      const tlsReady = await this.proxy.isDomainTlsActive(record.domain);
      sslStatus = tlsReady ? 'SECURED' : 'PROVISIONING';
    }

    const updated = await this.prisma.customDomain.update({
      where: { id: record.id },
      data: {
        verified: true,
        sslStatus,
      },
    });
    void this.activity?.recordAudit({
      organizationId: record.project.organizationId,
      actorUserId: userId,
      category: 'domain',
      action: 'DOMAIN_VERIFIED',
      title: 'Domain SSL verified',
      subtitle: `${record.domain} (${sslStatus})`,
    });
    void this.activity?.notifyWebhook(
      record.project.organizationId,
      'domain.verified',
      {
        domain: record.domain,
        projectId: record.projectId,
        sslStatus: updated.sslStatus,
        message: `Domain ${record.domain} verified (${updated.sslStatus})`,
      },
    );
    return updated;
  }

  async syncDomainRoute(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
      include: {
        project: {
          include: {
            deployments: {
              where: { status: 'READY', environment: 'PRODUCTION' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });
    if (!record) throw new NotFoundException('Custom domain not found');
    if (!record.verified) {
      throw new BadRequestException(
        'Verify DNS ownership before syncing route.',
      );
    }

    let synced = false;
    if (record.redirectTo) {
      synced = await this.proxy.registerRedirect(
        record.domain,
        record.redirectTo,
        record.redirectStatusCode || 301,
      );
    } else {
      const hostPorts = await this.resolveProjectHostPorts(record.project);
      if (hostPorts.length === 0) {
        throw new BadRequestException(
          'No running production deployment port found for this project.',
        );
      }
      synced = await this.registerProjectRoute(
        record.domain,
        hostPorts,
        record.project.healthCheckPath,
      );
    }

    return { success: synced, domain: record.domain, proxySynced: synced };
  }

  async setRedirect(
    userId: string,
    domainId: string,
    targetDomain: string,
    statusCode = 301,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
    });
    if (!record) throw new NotFoundException('Custom domain not found');
    if (!record.verified) {
      throw new BadRequestException(
        'Verify DNS ownership before configuring a redirect.',
      );
    }

    const cleanTarget = targetDomain.trim().replace(/\/+$/, '');
    let normalizedHost = '';
    if (cleanTarget) {
      try {
        const parsed = new URL(
          /^https?:\/\//i.test(cleanTarget)
            ? cleanTarget
            : `http://${cleanTarget}`,
        );
        normalizedHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      } catch {
        normalizedHost = cleanTarget
          .replace(/^https?:\/\//i, '')
          .replace(/\/.*$/, '')
          .replace(/:\d+$/, '')
          .toLowerCase();
      }
    }
    if (
      !cleanTarget ||
      !normalizedHost ||
      normalizedHost === record.domain.toLowerCase()
    ) {
      throw new BadRequestException(
        'Please provide a valid target domain different from the source domain.',
      );
    }

    const code = statusCode === 302 ? 302 : 301;
    const storedTarget =
      cleanTarget.startsWith('http://') || cleanTarget.startsWith('https://')
        ? cleanTarget
        : cleanTarget.toLowerCase();

    const updated = await this.prisma.customDomain.update({
      where: { id: domainId },
      data: {
        redirectTo: storedTarget,
        redirectStatusCode: code,
      },
    });

    const registered = await this.proxy.registerRedirect(
      record.domain,
      storedTarget,
      code,
    );
    return {
      success: true,
      domain: record.domain,
      redirectTo: storedTarget,
      statusCode: code,
      proxySynced: registered,
      record: updated,
    };
  }

  async clearRedirect(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
      include: {
        project: {
          include: {
            deployments: {
              where: { status: 'READY', environment: 'PRODUCTION' },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          },
        },
      },
    });
    if (!record) throw new NotFoundException('Custom domain not found');

    const updated = await this.prisma.customDomain.update({
      where: { id: domainId },
      data: {
        redirectTo: null,
        redirectStatusCode: null,
      },
    });

    let proxySynced = false;
    const hostPorts = await this.resolveProjectHostPorts(record.project);
    if (record.verified && hostPorts.length > 0) {
      proxySynced = await this.registerProjectRoute(
        record.domain,
        hostPorts,
        record.project.healthCheckPath,
      );
    } else {
      await this.proxy.removeRoute(record.domain);
      proxySynced = true;
    }

    return {
      success: true,
      domain: record.domain,
      cleared: true,
      proxySynced,
      record: updated,
    };
  }

  async removeDomain(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    const record = await this.prisma.customDomain.findFirst({
      where: { id: domainId, project: workspaceWhere(userId, organizationId) },
    });
    if (!record) throw new NotFoundException('Custom domain not found');

    await this.proxy.removeRoute(record.domain);
    await this.prisma.customDomain.delete({ where: { id: domainId } });
    return { success: true, message: `Domain '${record.domain}' removed.` };
  }
}
