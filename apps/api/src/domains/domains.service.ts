import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
  HttpException,
  HttpStatus,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as dns from 'dns';
import { execFile } from 'child_process';
import { PrismaService } from '../common/prisma/prisma.service';
import { ProxyService, isValidHostname, isApexDomain } from './proxy.service';
import { BillingService } from '../billing/billing.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';
import { SharedRateLimiter } from '../common/guards/rate-limit.helper';

/** A malformed env value must never silently disable a limit/timer. */
function positiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** DNS answers that definitively mean "record not there" (vs. a transient
 * resolver failure, which must never unverify a paying tenant). */
const DNS_ABSENT_CODES = new Set(['ENOTFOUND', 'ENODATA']);

export type DnsProofState = 'present' | 'absent' | 'unknown';

@Injectable()
export class DomainsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DomainsService.name);
  private tlsPollTimer: NodeJS.Timeout | null = null;
  private ownershipTimer: NodeJS.Timeout | null = null;
  private ownershipInitialTimer: NodeJS.Timeout | null = null;
  private ownershipCheckRunning = false;
  // Same Redis-backed (in-memory fallback) limiter the deploy/media/auth
  // guards use; keyed per organization (falling back to user) below.
  private readonly verifyLimiter = new SharedRateLimiter('domain-verify');

  constructor(
    private prisma: PrismaService,
    private proxy: ProxyService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly billing?: BillingService,
  ) {}

  /** Platform-owned names can never be claimed as custom domains: a tenant
   * registering e.g. victim.<BASE_DOMAIN> could otherwise pass CNAME
   * verification against the platform's own wildcard DNS and hijack the
   * victim's route. */
  private assertDomainClaimable(domain: string): void {
    if (!isValidHostname(domain)) {
      throw new BadRequestException(
        `'${domain}' is not a valid domain name (e.g. app.yourdomain.com). Wildcards, IP addresses, ports and paths are not allowed.`,
      );
    }
    const baseDomain = (process.env.BASE_DOMAIN || '').toLowerCase();
    const platformRoots = ['semay.et', 'semay.app', baseDomain].filter(Boolean);
    for (const root of platformRoots) {
      if (domain === root || domain.endsWith(`.${root}`)) {
        throw new BadRequestException(
          `'${domain}' is a Semay platform domain and cannot be added as a custom domain.`,
        );
      }
    }
    if (
      this.proxy.isLocalDomain(domain) &&
      process.env.NODE_ENV === 'production'
    ) {
      throw new BadRequestException(
        'Local (.localhost/.local) domains are only available in development.',
      );
    }
  }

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

    // Continuous ownership monitor: daily by default, configurable via
    // DOMAIN_OWNERSHIP_CHECK_INTERVAL_MS (0 disables). First run shortly
    // after boot so a restart does not leave stale claims unchecked for a
    // full interval; the method itself guards against overlap.
    const rawInterval = process.env.DOMAIN_OWNERSHIP_CHECK_INTERVAL_MS;
    if (rawInterval !== '0') {
      const intervalMs = Math.max(
        60_000,
        positiveInt(rawInterval, 24 * 60 * 60_000),
      );
      this.ownershipInitialTimer = setTimeout(
        () => {
          this.runOwnershipMonitor().catch((err) =>
            this.logger.warn(`Domain ownership check skipped: ${err?.message}`),
          );
        },
        Math.min(intervalMs, 5 * 60_000),
      );
      this.ownershipInitialTimer.unref?.();
      this.ownershipTimer = setInterval(() => {
        this.runOwnershipMonitor().catch((err) =>
          this.logger.warn(`Domain ownership check skipped: ${err?.message}`),
        );
      }, intervalMs);
      this.ownershipTimer.unref?.();
    }
  }

  async onModuleDestroy() {
    if (this.tlsPollTimer) {
      clearInterval(this.tlsPollTimer);
      this.tlsPollTimer = null;
    }
    if (this.ownershipTimer) {
      clearInterval(this.ownershipTimer);
      this.ownershipTimer = null;
    }
    if (this.ownershipInitialTimer) {
      clearTimeout(this.ownershipInitialTimer);
      this.ownershipInitialTimer = null;
    }
    await this.verifyLimiter.close().catch(() => {});
  }

  /** Configured public edge IPv4 (A-record target), or null when the
   * operator has not published one. Tolerates partial proxy mocks. */
  private edgeIpv4(): string | null {
    const fromProxy =
      typeof this.proxy.getEdgeIpv4 === 'function'
        ? this.proxy.getEdgeIpv4()
        : (this.proxy.getTlsConfig?.() as any)?.edgeIpv4;
    return typeof fromProxy === 'string' && fromProxy ? fromProxy : null;
  }

  async reconcileProvisioningDomains(now: Date = new Date()) {
    const pending = await this.prisma.customDomain.findMany({
      where: { verified: true, sslStatus: 'PROVISIONING' },
      orderBy: { updatedAt: 'asc' },
      take: 20,
    });
    // A cert still not active long after provisioning started is a failure
    // the user must see and retry (Sync Route / re-verify), not an eternal
    // "provisioning" spinner. updatedAt is stamped when PROVISIONING is set.
    const timeoutMs =
      positiveInt(process.env.DOMAIN_TLS_PROVISIONING_TIMEOUT_HOURS, 24) *
      60 *
      60_000;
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
      } else if (
        dom.updatedAt &&
        now.getTime() - new Date(dom.updatedAt).getTime() > timeoutMs
      ) {
        await this.prisma.customDomain.update({
          where: { id: dom.id },
          data: { sslStatus: 'FAILED' },
        });
        this.logger.warn(
          `TLS provisioning for ${dom.domain} exceeded ${timeoutMs / 3_600_000}h; marked FAILED (retry via Sync Route).`,
        );
      }
    }
  }

  /**
   * Check DNS ownership proof for a domain: CNAME to the project's Semay
   * host (or platform edge), TXT token at _semay.<domain>, or — when the
   * operator configured EDGE_IPV4 — an A record pointing at the edge
   * (the only traffic option for apex domains, which cannot CNAME).
   *
   * 'absent' only when every checked record type definitively does not
   * prove ownership; a transient resolver failure yields 'unknown' so
   * callers never unverify a tenant because DNS hiccuped.
   */
  async dnsProofState(
    domain: string,
    expectedTarget: string,
    verificationToken: string,
  ): Promise<DnsProofState> {
    return (await this.dnsProof(domain, expectedTarget, verificationToken))
      .state;
  }

  /**
   * Like dnsProofState, but also reports HOW ownership was proven.
   * `traffic` (CNAME/A to the edge) means visitors and ACME can reach
   * Caddy; `txt` proves ownership only — no traffic flows and no
   * certificate can be issued until a CNAME/A record is added, so
   * callers must not report TLS as merely "provisioning" for TXT-only.
   */
  async dnsProof(
    domain: string,
    expectedTarget: string,
    verificationToken: string,
  ): Promise<{ state: DnsProofState; kind: 'traffic' | 'txt' | null }> {
    let sawUnknown = false;
    const noteError = (err: any) => {
      if (!DNS_ABSENT_CODES.has(err?.code)) sawUnknown = true;
    };

    try {
      const cnames = await dns.promises.resolveCname(domain);
      const tlsCfg = this.proxy.getTlsConfig();
      const baseDomain = (tlsCfg.baseDomain || '').toLowerCase();
      const isAllowedTarget = (raw: string) => {
        const target = raw.trim().replace(/\.+$/, '').toLowerCase();
        if (!target) return false;
        if (target === expectedTarget.toLowerCase()) return true;
        if (target === 'edge.semay.et' || target === 'edge.semay.app') {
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
      if (cnames.some(isAllowedTarget)) return { state: 'present', kind: 'traffic' };
    } catch (err) {
      noteError(err);
    }

    const edgeIpv4 = this.edgeIpv4();
    if (edgeIpv4) {
      try {
        const addresses = await dns.promises.resolve4(domain);
        if (addresses.some((a) => a.trim() === edgeIpv4)) return { state: 'present', kind: 'traffic' };
      } catch (err) {
        noteError(err);
      }
    }

    try {
      const txtRecords = await dns.promises.resolveTxt(`_semay.${domain}`);
      const flat = txtRecords.flat().map((v) => v.trim());
      if (flat.includes(verificationToken)) return { state: 'present', kind: 'txt' };
    } catch (err) {
      noteError(err);
    }

    return { state: sawUnknown ? 'unknown' : 'absent', kind: null };
  }

  /**
   * Scheduled ownership monitor (see onModuleInit for the timer):
   *  - verified domains whose DNS proof definitively disappeared are
   *    unverified and unrouted (route pruning is the backstop if Caddy
   *    is unreachable at that moment);
   *  - unverified claims older than DOMAIN_UNVERIFIED_TTL_DAYS (default
   *    7) expire and free the name for its real owner.
   * Transient DNS failures ('unknown') change nothing. Overlap-guarded
   * and unit-testable: pass `now`, mock prisma/DNS like the specs do.
   */
  async runOwnershipMonitor(now: Date = new Date()) {
    const summary = {
      skipped: false,
      checked: 0,
      unverified: 0,
      unknown: 0,
      expired: 0,
    };
    if (this.ownershipCheckRunning) {
      return { ...summary, skipped: true };
    }
    this.ownershipCheckRunning = true;
    try {
      const verified = await this.prisma.customDomain.findMany({
        where: { verified: true },
        include: { project: { select: { id: true, name: true } } },
        orderBy: { updatedAt: 'asc' },
        take: 500,
      });
      for (const dom of verified) {
        const isLocal = this.proxy.isLocalDomain(dom.domain);
        if (isLocal && process.env.NODE_ENV !== 'production') continue;
        summary.checked += 1;
        let state: DnsProofState;
        if (isLocal) {
          // Verified local name in production: no public proof can exist.
          state = 'absent';
        } else {
          try {
            this.assertDomainClaimable(dom.domain);
            state = await this.dnsProofState(
              dom.domain,
              this.proxy.getSubdomainHost(dom.project.name),
              dom.verificationToken,
            );
          } catch (err: any) {
            // Platform-domain claim (or other claimability failure) can
            // never be legitimate; anything else is treated as unknown.
            state = err instanceof BadRequestException ? 'absent' : 'unknown';
          }
        }
        if (state === 'present') continue;
        if (state === 'unknown') {
          summary.unknown += 1;
          this.logger.warn(
            `Ownership check for ${dom.domain} inconclusive (DNS error); keeping verified.`,
          );
          continue;
        }
        // Proof definitively gone: unverify in DB first so the route
        // pruning reconciler agrees the route is stale, then unroute.
        await this.prisma.customDomain.update({
          where: { id: dom.id },
          data: { verified: false, sslStatus: 'PENDING' },
        });
        const unrouted = await this.proxy
          .removeRoute(dom.domain)
          .catch(() => false);
        await this.reapplyProjectFirewall(dom.project.id);
        summary.unverified += 1;
        this.logger.warn(
          `Domain ${dom.domain} lost DNS ownership proof; unverified${unrouted ? ' and unrouted' : ' (route removal unconfirmed; pruning reconciler will remove it)'}.`,
        );
      }

      const ttlDays = positiveInt(process.env.DOMAIN_UNVERIFIED_TTL_DAYS, 7);
      const cutoff = new Date(now.getTime() - ttlDays * 24 * 60 * 60_000);
      const staleClaims = await this.prisma.customDomain.findMany({
        where: { verified: false, createdAt: { lt: cutoff } },
        select: { id: true, domain: true, projectId: true },
        orderBy: { createdAt: 'asc' },
        take: 500,
      });
      for (const claim of staleClaims) {
        // Conditional delete: a claim verified between listing and here
        // (count 0) is left completely alone, route included.
        const deleted = await this.prisma.customDomain.deleteMany({
          where: { id: claim.id, verified: false, createdAt: { lt: cutoff } },
        });
        if (deleted.count === 1) {
          summary.expired += 1;
          // Unverified claims should have no route; remove defensively so
          // an expired name never keeps serving the old claimant's app.
          await this.proxy.removeRoute(claim.domain).catch(() => false);
          if ((claim as any).projectId) {
            await this.reapplyProjectFirewall((claim as any).projectId);
          }
          this.logger.log(
            `Expired unverified domain claim ${claim.domain} (older than ${ttlDays} days); name freed.`,
          );
        }
      }
      return summary;
    } finally {
      this.ownershipCheckRunning = false;
    }
  }

  /**
   * Re-sync a project's Caddy firewall routes with its current verified
   * domain set. Firewall matchers embed hostnames, so every domain
   * add/verify/remove/unverify must re-apply: otherwise a newly verified
   * domain escapes the IP blocklist, and a removed domain that another
   * tenant later claims would still match the old project's block route.
   * Best-effort: failures are logged, and syncAllRoutes() re-applies all
   * firewalls (and prunes stale fw-* routes) on boot as the backstop.
   */
  async reapplyProjectFirewall(projectId: string): Promise<boolean> {
    try {
      if (
        typeof this.proxy.applyProjectFirewall !== 'function' ||
        !this.prisma.projectFirewallConfig?.findUnique
      ) {
        return false;
      }
      const [project, config, domains] = await Promise.all([
        this.prisma.project.findUnique({
          where: { id: projectId },
          select: { name: true },
        }),
        this.prisma.projectFirewallConfig.findUnique({ where: { projectId } }),
        this.prisma.customDomain.findMany({
          where: { projectId, verified: true },
          select: { domain: true },
        }),
      ]);
      if (!project || !config) return false;
      return await this.proxy.applyProjectFirewall(
        project.name,
        domains.map((d: any) => d.domain),
        Array.isArray(config.blockedIps) ? config.blockedIps : [],
        Boolean(config.enabled),
        { blockBots: Boolean(config.blockBots) },
      );
    } catch (err: any) {
      this.logger.warn(
        `Firewall re-apply for project ${projectId} failed: ${err?.message || err}`,
      );
      return false;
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

  /**
   * Re-register every route the DB says should exist, then prune Caddy
   * `route-*` ids the DB no longer backs (removed/unverified domains,
   * renamed or stopped projects, legacy route ids). The keep-set is:
   * verified custom domains, ACTIVE project subdomains, and hostnames of
   * READY preview deployments — everything else serving traffic is stale.
   * If the DB or Caddy list cannot be read, nothing is pruned.
   */
  async syncAllRoutes() {
    const ready = await this.proxy.ensureCaddyServer();
    if (!ready) return { prunedRoutes: [] as string[], pruneSkipped: true };

    const projects = await this.prisma.project.findMany({
      where: { status: 'ACTIVE' },
      select: {
        id: true,
        name: true,
        containerId: true,
        containerIds: true,
        healthCheckPath: true,
      },
    });

    const keepHosts = new Set<string>();
    for (const proj of projects) {
      const host = this.proxy.getSubdomainHost(proj.name);
      keepHosts.add(host);
      const hasContainer =
        Boolean(proj.containerId) || (proj.containerIds?.length ?? 0) > 0;
      if (!hasContainer) continue;
      const ports = await this.resolveProjectHostPorts(proj);
      if (ports.length > 0) {
        await this.registerProjectRoute(host, ports, proj.healthCheckPath);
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
      // Archived projects are stopped for good; keeping their domain
      // routes would serve (or squat) traffic the DB says is gone.
      if ((dom.project as any)?.status === 'ARCHIVED') continue;
      keepHosts.add(dom.domain);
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

    // Preview deployments get their own route-* hosts outside this
    // service; keep those backed by a READY preview deployment.
    try {
      const previews = await this.prisma.deployment.findMany({
        where: { status: 'READY', environment: 'PREVIEW', url: { not: null } },
        select: { url: true },
        take: 500,
      });
      for (const dep of previews) {
        try {
          const host = new URL(dep.url as string).hostname.toLowerCase();
          if (host) keepHosts.add(host);
        } catch {}
      }
    } catch (err: any) {
      // Without the preview keep-set, pruning could kill live previews.
      this.logger.warn(
        `Route pruning skipped: could not load preview deployments (${err?.message || err}).`,
      );
      return { prunedRoutes: [] as string[], pruneSkipped: true };
    }

    // Firewalls: Caddy config may have been wiped/rebuilt while routes
    // above were re-registered, so re-apply every enabled project's
    // IP/bot routes (they insert ahead of app routes) and compute the
    // fw-* keep-set so stale firewall routes (renamed/deleted projects,
    // disabled configs) are pruned instead of blocking a name's next
    // owner. If configs cannot be loaded, fw pruning is skipped
    // (undefined keep-set) rather than guessed.
    let keepFirewallIds: string[] | undefined;
    try {
      if (this.prisma.projectFirewallConfig?.findMany) {
        const configs = await this.prisma.projectFirewallConfig.findMany({
          where: { enabled: true },
          include: { project: { select: { id: true, name: true } } },
          take: 1000,
        });
        keepFirewallIds = [];
        for (const cfg of configs) {
          const blockedIps = Array.isArray(cfg.blockedIps)
            ? cfg.blockedIps
            : [];
          if (blockedIps.length === 0 && !cfg.blockBots) continue;
          const applied = await this.reapplyProjectFirewall(cfg.projectId);
          if (
            applied &&
            typeof this.proxy.firewallRouteIds === 'function' &&
            cfg.project?.name
          ) {
            const ids = this.proxy.firewallRouteIds(cfg.project.name);
            if (blockedIps.length > 0) keepFirewallIds.push(ids.ipId);
            if (cfg.blockBots) keepFirewallIds.push(ids.botId);
          } else {
            // Could not confirm this project's routes; do not prune any
            // fw-* route this boot rather than risk stripping blocks.
            keepFirewallIds = undefined;
            break;
          }
        }
      }
    } catch (err: any) {
      this.logger.warn(
        `Firewall re-apply/prune skipped: could not load firewall configs (${err?.message || err}).`,
      );
      keepFirewallIds = undefined;
    }

    const prune =
      typeof this.proxy.pruneStaleRoutes === 'function'
        ? await this.proxy.pruneStaleRoutes(
            Array.from(keepHosts),
            keepFirewallIds,
          )
        : null;
    if (!prune) {
      this.logger.warn(
        'Route pruning skipped: Caddy route list unavailable; stale routes may remain until next sync.',
      );
      return { prunedRoutes: [] as string[], pruneSkipped: true };
    }
    return { prunedRoutes: prune.pruned, pruneSkipped: false };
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
    const aRecordTarget = this.edgeIpv4();
    return domains.map((d) => ({
      ...d,
      expectedTarget: this.proxy.getSubdomainHost(d.project.name),
      isLocalDomain: this.proxy.isLocalDomain(d.domain),
      // Apex domains cannot CNAME: publish the A-record target when the
      // operator configured EDGE_IPV4, null (honest "none") otherwise.
      aRecordTarget,
      isApex: isApexDomain(d.domain),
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

    const domains = await this.prisma.customDomain.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
    });
    const aRecordTarget = this.edgeIpv4();
    return domains.map((d) => ({
      ...d,
      expectedTarget: this.proxy.getSubdomainHost(project.name),
      isLocalDomain: this.proxy.isLocalDomain(d.domain),
      aRecordTarget,
      isApex: isApexDomain(d.domain),
    }));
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

    const domain = (rawDomain || '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/+$/, '')
      .replace(/\.$/, '');

    // Reject ports, paths, userinfo, queries and placeholder braces outright
    // instead of silently stripping them into a different domain.
    if (/[\s/:?#@{}]/.test(domain)) {
      throw new BadRequestException(
        'Please enter a plain domain name (e.g. app.yourdomain.com) without port, path or credentials.',
      );
    }
    this.assertDomainClaimable(domain);

    // Plan domain quota + Birr Spend Guard (paid-resource gate).
    if (this.billing) {
      await this.billing.assertCanAddDomain(userId, organizationId);
    }

    const existing = await this.prisma.customDomain.findUnique({
      where: { domain },
    });
    if (existing) {
      throw new ConflictException(`Domain '${domain}' is already registered.`);
    }

    const verificationToken = `semay-verify=${crypto.randomBytes(12).toString('hex')}`;

    let created;
    try {
      created = await this.prisma.customDomain.create({
        data: {
          projectId,
          domain,
          verified: false,
          sslStatus: 'PENDING',
          verificationToken,
        },
      });
    } catch (err: any) {
      // Lost a race against a concurrent claim of the same name (the
      // findUnique above cannot close that window): same 409 as the
      // pre-check, never a 500 leaking the Prisma error.
      if (err?.code === 'P2002') {
        throw new ConflictException(
          `Domain '${domain}' is already registered.`,
        );
      }
      throw err;
    }
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'domain',
      action: 'DOMAIN_ADDED',
      title: 'Custom domain added',
      subtitle: `${domain} -> ${project.name}`,
    });
    return {
      ...created,
      expectedTarget: this.proxy.getSubdomainHost(project.name),
      isLocalDomain: this.proxy.isLocalDomain(domain),
      aRecordTarget: this.edgeIpv4(),
      isApex: isApexDomain(domain),
    };
  }

  async verifyDomain(
    userId: string,
    domainId: string,
    organizationId?: string,
  ) {
    // Verification triggers outbound DNS lookups and Caddy writes; throttle
    // per organization (falling back to the user) like the deploy guard.
    const limit = positiveInt(process.env.DOMAIN_VERIFY_RATE_LIMIT_MAX, 10);
    const windowMs = positiveInt(
      process.env.DOMAIN_VERIFY_RATE_LIMIT_WINDOW_MS,
      60_000,
    );
    const { allowed, retryAfterSec } = await this.verifyLimiter.consume(
      organizationId || userId,
      limit,
      windowMs,
    );
    if (!allowed) {
      throw new HttpException(
        `Too many domain verification attempts. Please wait ${retryAfterSec} seconds before verifying again.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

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

    const expectedTarget = this.proxy.getSubdomainHost(record.project.name);

    // .localhost/.local verify directly ONLY outside production; in
    // production they would claim internal names without any DNS proof.
    const isLocal = this.proxy.isLocalDomain(record.domain);
    if (isLocal && process.env.NODE_ENV === 'production') {
      throw new BadRequestException(
        'Local (.localhost/.local) domains cannot be verified in production.',
      );
    }
    this.assertDomainClaimable(record.domain);
    const proof = isLocal
      ? { state: 'present' as DnsProofState, kind: 'traffic' as const }
      : await this.dnsProof(
          record.domain,
          expectedTarget,
          record.verificationToken,
        );
    const proofState = proof.state;

    if (proofState !== 'present') {
      // Continuous ownership: a previously verified domain whose DNS proof
      // definitively disappeared loses verification and its route. A
      // transient resolver failure ('unknown') must not unverify anyone.
      if (record.verified && proofState === 'absent') {
        try {
          await this.prisma.customDomain.update({
            where: { id: record.id },
            data: { verified: false, sslStatus: 'PENDING' },
          });
        } catch (err: any) {
          this.logger.warn(
            `Failed to unverify ${record.domain} after DNS proof disappeared: ${err?.message || err}`,
          );
        }
        await this.proxy.removeRoute?.(record.domain)?.catch?.(() => false);
        await this.reapplyProjectFirewall(record.projectId);
      }
      const aRecordTarget = this.edgeIpv4();
      throw new BadRequestException(
        proofState === 'unknown'
          ? `DNS lookup for '${record.domain}' could not be completed (resolver error). Nothing was changed; please retry in a few minutes.`
          : `DNS verification failed for '${record.domain}'. Add a CNAME pointing to '${expectedTarget}'${aRecordTarget ? `, an A record pointing to '${aRecordTarget}'` : ''} or a TXT record at '_semay.${record.domain}' with value '${record.verificationToken}'.`,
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

    // The verified host set changed: firewall matchers must include it.
    await this.reapplyProjectFirewall(record.projectId);

    let sslStatus: string;
    if (!routeSynced) {
      sslStatus = 'PENDING_PROXY';
    } else if (proof.kind === 'txt') {
      // Ownership proven, but no CNAME/A points traffic (or ACME) at the
      // edge, so TLS cannot provision until traffic DNS is added.
      sslStatus = 'PENDING_DNS';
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
    return { ...updated, proofKind: proof.kind };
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

    if (synced) {
      await this.reapplyProjectFirewall(record.projectId);
    }
    if (
      synced &&
      ['PENDING_PROXY', 'FAILED', 'PROVISIONING', 'PENDING_DNS'].includes(
        record.sslStatus,
      )
    ) {
      let sslStatus: string;
      if (this.proxy.isLocalDomain(record.domain)) {
        sslStatus = 'LOCAL_INTERNAL';
      } else if (await this.proxy.isDomainTlsActive(record.domain)) {
        sslStatus = 'SECURED';
      } else {
        // Still TXT-only? Then traffic DNS is the blocker, not ACME.
        const proof = await this.dnsProof(
          record.domain,
          this.proxy.getSubdomainHost(record.project.name),
          record.verificationToken,
        ).catch(() => null);
        sslStatus = proof?.kind === 'txt' ? 'PENDING_DNS' : 'PROVISIONING';
      }
      await this.prisma.customDomain.update({
        where: { id: record.id },
        data: { sslStatus },
      });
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

    const cleanTarget = (targetDomain || '').trim();
    // Reject Caddy placeholder injection, whitespace and credentials; the
    // stored target is rebuilt from parsed URL parts, never stored raw.
    if (!cleanTarget || /[{}\s]/.test(cleanTarget)) {
      throw new BadRequestException(
        'Please provide a valid target domain different from the source domain.',
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(
        /^https?:\/\//i.test(cleanTarget)
          ? cleanTarget
          : `https://${cleanTarget}`,
      );
    } catch {
      throw new BadRequestException(
        'Please provide a valid target domain different from the source domain.',
      );
    }
    const normalizedHost = parsed.hostname.toLowerCase().replace(/\.$/, '');
    if (
      parsed.username ||
      parsed.password ||
      !isValidHostname(normalizedHost) ||
      normalizedHost === record.domain.toLowerCase() ||
      (parsed.port && parsed.port !== '80' && parsed.port !== '443')
    ) {
      throw new BadRequestException(
        'Please provide a valid target domain different from the source domain.',
      );
    }
    // No redirects onto platform domains or (in production) local names.
    this.assertDomainClaimable(normalizedHost);

    const code = statusCode === 302 ? 302 : 301;
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const storedTarget = `${parsed.protocol}//${normalizedHost}${path}${parsed.search}`;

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
      proxySynced = await this.proxy.removeRoute(record.domain);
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

    // Delete the DB record first: from that moment the route-pruning
    // reconciler considers any lingering Caddy route stale and removes
    // it on the next sync, even if Caddy is unreachable right now.
    await this.prisma.customDomain.delete({ where: { id: domainId } });
    const proxySynced = await this.proxy
      .removeRoute(record.domain)
      .catch(() => false);
    // Drop the host from the project's firewall matcher too, so a future
    // claimant of this name is not blocked by this project's rules.
    await this.reapplyProjectFirewall(record.projectId);
    return {
      success: true,
      proxySynced: Boolean(proxySynced),
      message: proxySynced
        ? `Domain '${record.domain}' removed and its proxy route deleted.`
        : `Domain '${record.domain}' removed from Semay, but the proxy route could not be confirmed removed (Caddy unreachable). It no longer has a verified record, so the route-pruning reconciler will delete it on the next route sync (at latest on API restart).`,
    };
  }
}
