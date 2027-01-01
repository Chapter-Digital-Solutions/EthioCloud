import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as http from 'http';
import * as https from 'https';
import * as argon2 from 'argon2';
import { PrismaService } from '../common/prisma/prisma.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';

/**
 * Deployment protection (Vercel-style password gate) for preview URLs,
 * optionally also the production Semay subdomain.
 *
 * Enforcement point, honestly: a separate Caddy route (id `auth-<hash>`)
 * inserted ahead of the app route, carrying only an `authentication`
 * (http_basic) handler and NOT marked terminal. Unauthenticated requests
 * get Caddy's 401 challenge; authenticated ones fall through to the
 * existing reverse_proxy route. The app container itself is untouched, so
 * this protects the public URL only — direct container/host ports were
 * already not public. Custom domains are NOT covered (their routes are
 * synced by DomainsService); the UI says so.
 *
 * Storage without a schema migration: one SystemSetting row per project,
 * key `preview-protection:<projectId>`. Admin system-config reads explicit
 * keys only, so these rows never surface there. A dedicated table is the
 * proper home (see slice report); the value shape below is the migration
 * source. Only an Argon2id PHC hash is stored; the plaintext password and
 * the hash are never returned by any API.
 */
export interface DeploymentProtectionConfig {
  enabled: boolean;
  username: string;
  passwordHash: string;
  includeProduction: boolean;
  updatedAt: string;
  updatedById?: string;
}

export interface DeploymentProtectionStatus {
  enabled: boolean;
  username: string | null;
  includeProduction: boolean;
  updatedAt: string | null;
  /** Hosts whose Caddy auth route was synced in this call (if any). */
  enforcedHosts: string[];
  /** Set when config is saved but Caddy could not be reached/updated. */
  syncError: string | null;
  enforcement: string;
}

const ENFORCEMENT_NOTE =
  'Enforced by Caddy HTTP Basic Auth in front of preview URLs' +
  ' (and the Semay production subdomain when enabled). Custom domains are not covered.';

export function protectionSettingKey(projectId: string): string {
  return `preview-protection:${projectId}`;
}

export function protectionRouteId(host: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(host.toLowerCase())
    .digest('hex')
    .slice(0, 16);
  return `auth-${hash}`;
}

/** Pure Caddy route payload; exported for tests. */
export function buildProtectionRoute(
  host: string,
  username: string,
  passwordHash: string,
) {
  return {
    '@id': protectionRouteId(host),
    match: [{ host: [host.toLowerCase()] }],
    handle: [
      {
        handler: 'authentication',
        providers: {
          http_basic: {
            hash: { algorithm: 'argon2id' },
            accounts: [{ username, password: passwordHash }],
            // Browsers cache Basic credentials per realm; a stable realm
            // keeps one prompt per protected host.
            realm: 'Semay protected deployment',
          },
        },
      },
    ],
    // Deliberately not terminal: after successful auth Caddy continues to
    // the app reverse_proxy route for this host.
  };
}

@Injectable()
export class DeploymentProtectionService {
  private readonly logger = new Logger(DeploymentProtectionService.name);
  private readonly caddyAdminUrl =
    process.env.CADDY_ADMIN_URL || 'http://localhost:2019';
  private readonly serverName = 'semay_http';

  constructor(
    @Optional() private readonly prisma?: PrismaService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  private db(): any {
    if (!this.prisma) {
      throw new BadRequestException(
        'Deployment protection storage is unavailable.',
      );
    }
    return this.prisma;
  }

  async getConfig(
    projectId: string,
  ): Promise<DeploymentProtectionConfig | null> {
    const row = await this.db()
      .systemSetting?.findUnique?.({
        where: { key: protectionSettingKey(projectId) },
      })
      .catch(() => null);
    const value = row?.value;
    if (!value || typeof value !== 'object') return null;
    if (typeof value.passwordHash !== 'string' || !value.passwordHash) {
      return null;
    }
    return {
      enabled: Boolean(value.enabled),
      username:
        typeof value.username === 'string' && value.username
          ? value.username
          : 'preview',
      passwordHash: value.passwordHash,
      includeProduction: Boolean(value.includeProduction),
      updatedAt:
        typeof value.updatedAt === 'string' ? value.updatedAt : '',
      updatedById: value.updatedById,
    };
  }

  private async assertProjectAccess(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.db().project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
      select: { id: true, name: true, organizationId: true },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project;
  }

  private toStatus(
    config: DeploymentProtectionConfig | null,
    enforcedHosts: string[] = [],
    syncError: string | null = null,
  ): DeploymentProtectionStatus {
    return {
      enabled: Boolean(config?.enabled),
      username: config?.enabled ? config.username : null,
      includeProduction: Boolean(config?.includeProduction),
      updatedAt: config?.updatedAt || null,
      enforcedHosts,
      syncError,
      enforcement: ENFORCEMENT_NOTE,
    };
  }

  async getStatus(
    userId: string,
    projectId: string,
    organizationId?: string,
  ): Promise<DeploymentProtectionStatus> {
    await this.assertProjectAccess(userId, projectId, organizationId);
    return this.toStatus(await this.getConfig(projectId));
  }

  /**
   * Enable or rotate protection. A password is required when enabling for
   * the first time or rotating; omitting it while already enabled keeps
   * the existing hash (e.g. toggling includeProduction).
   */
  async setProtection(
    userId: string,
    projectId: string,
    input: {
      enabled: boolean;
      username?: string;
      password?: string;
      includeProduction?: boolean;
    },
    organizationId?: string,
  ): Promise<DeploymentProtectionStatus> {
    const project = await this.assertProjectAccess(
      userId,
      projectId,
      organizationId,
    );
    const existing = await this.getConfig(projectId);

    if (!input.enabled) {
      // Always include the production host: a stale prod gate must not
      // survive just because the config row is already gone. If Caddy
      // cannot be updated the config is still deleted (so the user is
      // not trapped), but syncError says plainly that live URLs may
      // still ask for the password until the next deployment removes
      // the stale gate — never a clean "public again" claim.
      const hosts = new Set(
        await this.liveProtectedHosts(project, existing),
      );
      hosts.add(this.subdomainHost(project.name));
      const removed: string[] = [];
      let syncError: string | null = null;
      for (const host of hosts) {
        const ok = await this.removeHostRoute(host);
        if (ok) removed.push(host);
        else
          syncError =
            'Protection is off in Semay, but Caddy could not be updated for every host, so live URLs may still ask for the password until the next deployment.';
      }
      if (existing) {
        await this.db().systemSetting.deleteMany({
          where: { key: protectionSettingKey(projectId) },
        });
      }
      void this.activity?.recordAudit({
        organizationId: project.organizationId,
        actorUserId: userId,
        category: 'deploy',
        action: 'DEPLOYMENT_PROTECTION_DISABLED',
        title: `Turned off deployment protection for ${project.name}`,
        subtitle: syncError
          ? 'Caddy sync failed; stale gate may remain until next deploy'
          : 'Preview URLs are public again',
      });
      return this.toStatus(null, removed, syncError);
    }

    const username = (input.username || existing?.username || 'preview')
      .trim()
      .slice(0, 64);
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(username)) {
      throw new BadRequestException(
        'Protection username may contain letters, numbers, dot, dash and underscore.',
      );
    }
    let passwordHash = existing?.passwordHash;
    if (input.password !== undefined && input.password !== '') {
      if (
        typeof input.password !== 'string' ||
        input.password.length < 8 ||
        input.password.length > 256
      ) {
        throw new BadRequestException(
          'Protection password must be 8–256 characters.',
        );
      }
      passwordHash = await argon2.hash(input.password, {
        type: argon2.argon2id,
        memoryCost: 65536,
        timeCost: 3,
        parallelism: 4,
      });
    }
    if (!passwordHash) {
      throw new BadRequestException(
        'Set a protection password (at least 8 characters) to enable deployment protection.',
      );
    }

    const config: DeploymentProtectionConfig = {
      enabled: true,
      username,
      passwordHash,
      includeProduction: Boolean(input.includeProduction),
      updatedAt: new Date().toISOString(),
      updatedById: userId,
    };
    await this.db().systemSetting.upsert({
      where: { key: protectionSettingKey(projectId) },
      create: {
        key: protectionSettingKey(projectId),
        value: config as any,
        description: 'Semay deployment protection (per-project)',
        updatedById: userId,
      },
      update: { value: config as any, updatedById: userId },
    });

    // Sync already-live hosts now; future deploys sync in AppRunner.
    const hosts = await this.liveProtectedHosts(project, config);
    const enforced: string[] = [];
    let syncError: string | null = null;
    for (const host of hosts) {
      const ok = await this.syncHostRoute(host, config);
      if (ok) enforced.push(host);
      else
        syncError =
          'Protection is saved but Caddy could not be updated right now; it will be applied on the next deployment. Until then live URLs may still be open.';
    }
    if (!config.includeProduction) {
      // Turning production protection back off must un-gate the prod host.
      const removedProd = await this.removeHostRoute(
        this.subdomainHost(project.name),
      ).catch(() => false);
      if (!removedProd && existing?.includeProduction && !syncError) {
        syncError =
          'Protection is saved, but the production subdomain gate could not be removed in Caddy right now; it may still ask for the password until the next deployment.';
      }
    }
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: existing?.enabled
        ? 'DEPLOYMENT_PROTECTION_UPDATED'
        : 'DEPLOYMENT_PROTECTION_ENABLED',
      title: `${existing?.enabled ? 'Updated' : 'Enabled'} deployment protection for ${project.name}`,
      subtitle: config.includeProduction
        ? 'Previews + production subdomain'
        : 'Previews only',
    });
    return this.toStatus(config, enforced, syncError);
  }

  /** Delete stored config (project deletion cleanup). */
  async deleteForProject(projectId: string): Promise<void> {
    await this.db()
      .systemSetting?.deleteMany?.({
        where: { key: protectionSettingKey(projectId) },
      })
      .catch(() => {});
  }

  private slugify(name: string): string {
    return (
      name
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 63)
        .replace(/-$/, '') || 'app'
    );
  }

  private subdomainHost(projectName: string): string {
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    return `${this.slugify(projectName)}.${baseDomain}`;
  }

  /** Hosts currently serving this project that protection should cover. */
  private async liveProtectedHosts(
    project: { id: string; name: string },
    config?: DeploymentProtectionConfig | null,
  ): Promise<string[]> {
    const hosts = new Set<string>();
    const cfg = config ?? (await this.getConfig(project.id));
    const deployments = await this.db()
      .deployment?.findMany?.({
        where: {
          projectId: project.id,
          environment: 'PREVIEW',
          status: 'READY',
          url: { not: null },
        },
        select: { url: true },
        take: 50,
      })
      .catch(() => []);
    for (const dep of deployments || []) {
      try {
        const host = new URL(dep.url).hostname;
        if (host) hosts.add(host.toLowerCase());
      } catch {}
    }
    if (cfg?.includeProduction) hosts.add(this.subdomainHost(project.name));
    return Array.from(hosts);
  }

  /**
   * Called by AppRunner right after a route is registered. Fail-open is
   * NOT acceptable silently: returns false and logs loudly so the deploy
   * log can warn that the URL is not actually gated.
   */
  async syncForDeploy(
    projectId: string,
    host: string,
    kind: 'PREVIEW' | 'PRODUCTION',
  ): Promise<boolean> {
    try {
      const config = await this.getConfig(projectId);
      if (!config?.enabled) {
        // Ensure a stale auth route never outlives disabling protection.
        await this.removeHostRoute(host).catch(() => false);
        return true;
      }
      if (kind === 'PRODUCTION' && !config.includeProduction) {
        await this.removeHostRoute(host).catch(() => false);
        return true;
      }
      return await this.syncHostRoute(host, config);
    } catch (err: any) {
      this.logger.error(
        `Deployment protection sync failed for ${host}: ${err?.message || err}`,
      );
      return false;
    }
  }

  async removeForHost(host: string): Promise<boolean> {
    return this.removeHostRoute(host);
  }

  private async syncHostRoute(
    host: string,
    config: DeploymentProtectionConfig,
  ): Promise<boolean> {
    const cleanHost = host.trim().toLowerCase();
    if (!/^[a-z0-9.-]+$/.test(cleanHost) || !cleanHost.includes('.')) {
      return false;
    }
    await this.caddyRequest('DELETE', `/id/${protectionRouteId(cleanHost)}`).catch(
      () => null,
    );
    const route = buildProtectionRoute(
      cleanHost,
      config.username,
      config.passwordHash,
    );
    // Insert at index 0 so auth runs before the app route (firewall pattern).
    const res = await this.caddyRequest(
      'PUT',
      `/config/apps/http/servers/${this.serverName}/routes/0`,
      route,
    ).catch(() => null);
    if (res?.ok) return true;
    const append = await this.caddyRequest(
      'POST',
      `/config/apps/http/servers/${this.serverName}/routes`,
      route,
    ).catch(() => null);
    if (!append?.ok) {
      this.logger.warn(
        `Caddy rejected protection route for ${cleanHost}: ${append?.text || res?.text || 'unreachable'}`,
      );
    }
    return Boolean(append?.ok);
  }

  private async removeHostRoute(host: string): Promise<boolean> {
    const cleanHost = host.trim().toLowerCase();
    if (!cleanHost) return true;
    const res = await this.caddyRequest(
      'DELETE',
      `/id/${protectionRouteId(cleanHost)}`,
    ).catch(() => null);
    return Boolean(res && (res.ok || res.status === 404));
  }

  /** Same transport as ProxyService: native http avoids undici Sec-Fetch 403s. */
  private caddyRequest(
    method: string,
    endpointPath: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const target = new URL(`${this.caddyAdminUrl}${endpointPath}`);
      const client = target.protocol === 'https:' ? https : http;
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const req = client.request(
        {
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: target.pathname,
          method,
          headers: {
            Accept: 'application/json',
            ...(payload !== undefined
              ? {
                  'Content-Type': 'application/json',
                  'Content-Length': Buffer.byteLength(payload),
                }
              : {}),
          },
          timeout: 5000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () =>
            resolve({
              ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
              status: res.statusCode || 0,
              text: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      req.on('error', reject);
      req.on('timeout', () => req.destroy(new Error('Caddy admin timeout')));
      if (payload !== undefined) req.write(payload);
      req.end();
    });
  }
}
