import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import * as tls from 'tls';
import * as crypto from 'crypto';
import * as net from 'net';

/**
 * Strict public-hostname validation. Rejects wildcards, IP literals,
 * underscores, empty/overlong labels, leading/trailing hyphens, numeric
 * TLDs, whitespace/control/brace placeholder injection, and anything that
 * is not a plain dotted hostname. Caddy config is JSON, but host values
 * also flow into route ids and redirect Location templates, so they are
 * validated before they ever reach Caddy.
 */
export function isValidHostname(host: string): boolean {
  if (!host || typeof host !== 'string') return false;
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  if (h.length < 4 || h.length > 253) return false;
  if (net.isIP(h)) return false;
  if (!/^[a-z0-9.-]+$/.test(h)) return false;
  const labels = h.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false;
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld) && tld !== 'localhost' && tld !== 'local') {
    return false;
  }
  return true;
}

export function isValidPort(port: unknown): port is number {
  return (
    typeof port === 'number' &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535
  );
}

/**
 * Parse a configured port env var. A missing/malformed value falls back to
 * the environment-appropriate default (443/80 in production, where Caddy is
 * published on the standard ports; 8443/8080 in local dev) instead of
 * silently probing a port nothing listens on.
 */
export function configuredPort(
  raw: string | undefined,
  productionDefault: number,
  devDefault: number,
): number {
  const parsed = Number(raw);
  if (isValidPort(parsed)) return parsed;
  return process.env.NODE_ENV === 'production' ? productionDefault : devDefault;
}

/** EDGE_IPV4 is only published/accepted when it is a real IPv4 literal. */
export function parseEdgeIpv4(raw: string | undefined): string | null {
  const value = (raw || '').trim();
  if (!value || value === '0.0.0.0' || !net.isIPv4(value)) return null;
  return value;
}

/**
 * Second-level public suffixes where the registrable (apex) domain has
 * three labels, e.g. `example.co.et` / `example.co.uk`. Apex detection by
 * label count alone mislabels those as subdomains and would tell the user
 * to add a CNAME at a root that cannot hold one. This is a deliberately
 * small list covering Ethiopia + common ccTLD patterns, not the full PSL.
 */
const SECOND_LEVEL_SUFFIXES = new Set([
  'co.et', 'com.et', 'org.et', 'net.et', 'gov.et', 'edu.et', 'mil.et',
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au',
  'co.nz', 'com.br', 'com.cn', 'com.tw', 'co.jp', 'co.kr', 'co.in',
  'com.mx', 'co.za', 'com.ng', 'co.ke', 'com.gh', 'com.eg', 'co.tz',
]);

export function isApexDomain(host: string): boolean {
  const labels = (host || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .split('.')
    .filter(Boolean);
  if (labels.length === 2) return true;
  if (labels.length === 3) {
    return SECOND_LEVEL_SUFFIXES.has(labels.slice(1).join('.'));
  }
  return false;
}

/**
 * User-Agent pattern for the bot shield. Deliberately limited to known
 * vulnerability scanners / aggressive scrapers. Generic tokens (`bot`,
 * `crawler`, `curl/`, `python-requests`, `go-http-client`,
 * `headlesschrome`) must NOT be here: they match legitimate API clients,
 * uptime monitors, search engines and webhook senders, so blocking them
 * would break the tenant's own integrations while claiming "bot
 * protection". UA matching is trivially spoofed anyway; this only stops
 * unsophisticated scanner noise.
 */
export const SCANNER_USER_AGENT_PATTERN =
  '(?i)(nikto|sqlmap|masscan|nmap|dirbuster|gobuster|wpscan|zgrab|nuclei|hydra|nessus|openvas|acunetix|netsparker|scrapy)';

@Injectable()
export class ProxyService implements OnModuleInit {
  private readonly logger = new Logger(ProxyService.name);
  private readonly caddyAdminUrl =
    process.env.CADDY_ADMIN_URL || 'http://localhost:2019';
  private readonly serverName = 'semay_http';

  async onModuleInit() {
    await this.ensureCaddyServer();
  }

  /**
   * Uses Node's native http/https module instead of global fetch() (undici),
   * because undici injects `Sec-Fetch-Mode: cors` without an Origin header,
   * which Caddy's Admin API rejects with 403 Forbidden.
   */
  private caddyRequest(
    method: string,
    endpointPath: string,
    body?: unknown,
  ): Promise<{ ok: boolean; status: number; text: string }> {
    return new Promise((resolve, reject) => {
      const target = new URL(
        endpointPath.startsWith('http')
          ? endpointPath
          : `${this.caddyAdminUrl}${endpointPath.startsWith('/') ? '' : '/'}${endpointPath}`,
      );
      const client = target.protocol === 'https:' ? https : http;
      const payload = body !== undefined ? JSON.stringify(body) : undefined;
      const headers: Record<string, string | number> = {
        Accept: 'application/json',
      };
      if (payload !== undefined) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = Buffer.byteLength(payload);
      }

      const req = client.request(
        {
          hostname: target.hostname,
          port: target.port || (target.protocol === 'https:' ? 443 : 80),
          path: `${target.pathname}${target.search}`,
          method,
          headers,
          timeout: 5000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(Buffer.from(c)));
          res.on('end', () => {
            const status = res.statusCode || 0;
            const text = Buffer.concat(chunks).toString('utf8');
            resolve({
              ok: status >= 200 && status < 300,
              status,
              text,
            });
          });
        },
      );

      req.on('timeout', () => {
        req.destroy(new Error('Caddy Admin API request timed out'));
      });
      req.on('error', reject);
      if (payload !== undefined) {
        req.write(payload);
      }
      req.end();
    });
  }

  isLocalDomain(host: string): boolean {
    const lower = (host || '').trim().toLowerCase();
    return (
      lower === 'localhost' ||
      lower.endsWith('.localhost') ||
      lower.endsWith('.local')
    );
  }

  getTlsConfig() {
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    const cfToken = process.env.CLOUDFLARE_API_TOKEN || '';
    const wildcardTlsEnabled =
      Boolean(cfToken) && !this.isLocalDomain(baseDomain);

    const mode: 'CLOUDFLARE_DNS' | 'ACME_HTTP' | 'INTERNAL_TLS' =
      wildcardTlsEnabled
        ? 'CLOUDFLARE_DNS'
        : !this.isLocalDomain(baseDomain)
          ? 'ACME_HTTP'
          : 'INTERNAL_TLS';

    return {
      baseDomain,
      cloudflareConfigured: Boolean(cfToken),
      wildcardTlsEnabled,
      mode,
      httpPort: configuredPort(process.env.CADDY_PUBLIC_PORT, 80, 8080),
      httpsPort: configuredPort(process.env.CADDY_HTTPS_PORT, 443, 8443),
      edgeIpv4: this.getEdgeIpv4(),
    };
  }

  /**
   * Public IPv4 of the edge (Caddy) host, when the operator configured one
   * via EDGE_IPV4. Apex domains cannot CNAME, so this is the A-record
   * target published to users; null means no A-record target exists and
   * the UI must say so honestly instead of inventing one.
   */
  getEdgeIpv4(): string | null {
    return parseEdgeIpv4(process.env.EDGE_IPV4);
  }

  async isCaddyReachable(): Promise<boolean> {
    try {
      const res = await this.caddyRequest('GET', '/config/');
      return res.ok;
    } catch {
      return false;
    }
  }

  async isDomainTlsActive(domain: string): Promise<boolean> {
    if (!isValidHostname(domain)) return false;
    if (this.isLocalDomain(domain)) {
      // Local names get Caddy's internal CA; they are never publicly trusted.
      return process.env.NODE_ENV !== 'production';
    }
    const tlsCfg = this.getTlsConfig();
    const caddyUrl = new URL(this.caddyAdminUrl);
    const host = caddyUrl.hostname || '127.0.0.1';
    // Probe the port Caddy actually serves HTTPS on in this deployment
    // (443 in production via CADDY_HTTPS_PORT, 8443 in local dev).
    const port = isValidPort(tlsCfg.httpsPort)
      ? tlsCfg.httpsPort
      : configuredPort(process.env.CADDY_HTTPS_PORT, 443, 8443);

    return new Promise((resolve) => {
      const socket = tls.connect(
        {
          host,
          port,
          servername: domain,
          rejectUnauthorized: true,
          timeout: 2500,
        },
        () => {
          const authorized = socket.authorized;
          socket.destroy();
          resolve(Boolean(authorized));
        },
      );
      socket.on('error', () => {
        socket.destroy();
        resolve(false);
      });
      socket.on('timeout', () => {
        socket.destroy();
        resolve(false);
      });
    });
  }

  async ensureCaddyServer(): Promise<boolean> {
    try {
      const tlsCfg = this.getTlsConfig();
      const cfToken = process.env.CLOUDFLARE_API_TOKEN || '';

      const policies: any[] = [
        {
          subjects: ['localhost', '*.localhost', '*.local'],
          issuers: [{ module: 'internal' }],
        },
      ];

      if (tlsCfg.wildcardTlsEnabled) {
        policies.unshift({
          subjects: [`*.${tlsCfg.baseDomain}`, tlsCfg.baseDomain],
          issuers: [
            {
              module: 'acme',
              challenges: {
                dns: {
                  provider: {
                    name: 'cloudflare',
                    api_token: cfToken,
                  },
                },
              },
            },
          ],
        });
      }

      const rootRes = await this.caddyRequest('GET', '/config/');
      if (!rootRes.ok) {
        this.logger.warn(
          `Caddy Admin API returned HTTP ${rootRes.status}: ${rootRes.text}`,
        );
        return false;
      }

      let currentConfig: any = null;
      try {
        currentConfig = rootRes.text ? JSON.parse(rootRes.text) : null;
      } catch {
        currentConfig = null;
      }

      const disableRedirects = tlsCfg.mode === 'INTERNAL_TLS';

      if (
        !currentConfig ||
        typeof currentConfig !== 'object' ||
        !currentConfig.apps
      ) {
        const loadRes = await this.caddyRequest('POST', '/load', {
          apps: {
            http: {
              servers: {
                [this.serverName]: {
                  listen: [':80', ':443'],
                  automatic_https: { disable_redirects: disableRedirects },
                  routes: [],
                },
              },
            },
            tls: {
              automation: { policies },
            },
          },
        });
        if (!loadRes.ok) {
          this.logger.warn(
            `Failed to bootstrap Caddy config (${loadRes.status}): ${loadRes.text}`,
          );
          return false;
        }
        this.logger.log(
          `Initialized Caddy HTTP proxy server '${this.serverName}' (HTTP :80 + HTTPS :443, mode=${tlsCfg.mode}).`,
        );
        return true;
      }

      const serverRes = await this.caddyRequest(
        'GET',
        `/config/apps/http/servers/${this.serverName}`,
      );
      if (!serverRes.ok) {
        const createServerRes = await this.caddyRequest(
          'PUT',
          `/config/apps/http/servers/${this.serverName}`,
          {
            listen: [':80', ':443'],
            automatic_https: { disable_redirects: disableRedirects },
            routes: [],
          },
        );
        if (!createServerRes.ok) {
          // Fallback if apps.http itself didn't exist yet
          await this.caddyRequest('PUT', '/config/apps/http', {
            servers: {
              [this.serverName]: {
                listen: [':80', ':443'],
                automatic_https: { disable_redirects: disableRedirects },
                routes: [],
              },
            },
          });
        }
        this.logger.log(
          `Initialized Caddy HTTP proxy server '${this.serverName}' (HTTP :80 + HTTPS :443, mode=${tlsCfg.mode}).`,
        );
      } else {
        let existing: any = null;
        try {
          existing = JSON.parse(serverRes.text);
        } catch {
          existing = null;
        }
        const listenList: string[] = Array.isArray(existing?.listen)
          ? existing.listen
          : [];
        const currentDisableRedirects = Boolean(
          existing?.automatic_https?.disable_redirects,
        );
        if (
          !listenList.includes(':443') ||
          currentDisableRedirects !== disableRedirects
        ) {
          await this.caddyRequest(
            'PUT',
            `/config/apps/http/servers/${this.serverName}/listen`,
            [':80', ':443'],
          );
          await this.caddyRequest(
            'PUT',
            `/config/apps/http/servers/${this.serverName}/automatic_https`,
            { disable_redirects: disableRedirects },
          );
        }
      }

      await this.caddyRequest('PUT', '/config/apps/tls', {
        automation: { policies },
      });
      await this.ensureStorageRoute();
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Caddy Admin API not reachable yet (${err.message}). Routes will sync when Caddy is up.`,
      );
      return false;
    }
  }

  /**
   * Public S3 hostname (MINIO_PUBLIC_ENDPOINT, e.g. https://storage.example.et)
   * routed to the internal MinIO service so presigned/object URLs handed to
   * browsers and tenant apps are actually reachable. Route id is not
   * `route-*`, so the domain pruning reconciler never deletes it.
   */
  async ensureStorageRoute(): Promise<boolean> {
    const publicEndpoint = (process.env.MINIO_PUBLIC_ENDPOINT || '').trim();
    if (!publicEndpoint) return false;
    let host = '';
    try {
      host = new URL(publicEndpoint).hostname.toLowerCase();
    } catch {
      this.logger.warn(
        `MINIO_PUBLIC_ENDPOINT is not a valid URL; storage route skipped.`,
      );
      return false;
    }
    if (!isValidHostname(host)) return false;
    const upstreamHost = process.env.MINIO_ENDPOINT || 'minio';
    const upstreamPort = Number(process.env.MINIO_PORT || 9000);
    if (!isValidPort(upstreamPort)) return false;
    await this.caddyRequest('DELETE', `/id/storage-public`).catch(() => {});
    const res = await this.caddyRequest(
      'POST',
      `/config/apps/http/servers/${this.serverName}/routes`,
      {
        '@id': 'storage-public',
        match: [{ host: [host] }],
        handle: [
          {
            handler: 'reverse_proxy',
            upstreams: [{ dial: `${upstreamHost}:${upstreamPort}` }],
          },
        ],
        terminal: true,
      },
    );
    if (!res.ok) {
      this.logger.warn(
        `Caddy storage route registration failed for ${host}: ${res.text}`,
      );
      return false;
    }
    this.logger.log(
      `Registered Caddy storage route: ${host} -> ${upstreamHost}:${upstreamPort}`,
    );
    return true;
  }

  private routeIdFor(host: string): string {
    // Hash suffix prevents collisions such as a.b.com vs a-b.com, which
    // would otherwise overwrite each other's Caddy route.
    const slug = host
      .toLowerCase()
      .replace(/[^a-z0-9]/gi, '-')
      .slice(0, 60);
    const hash = crypto
      .createHash('sha256')
      .update(host.toLowerCase())
      .digest('hex')
      .slice(0, 12);
    return `route-${slug}-${hash}`;
  }

  async registerRoute(
    host: string,
    upstreamPort: number | number[],
    options?: { healthCheckPath?: string },
  ): Promise<boolean> {
    try {
      if (!isValidHostname(host)) {
        this.logger.warn(`Refusing Caddy route for invalid host '${host}'.`);
        return false;
      }
      const ready = await this.ensureCaddyServer();
      if (!ready) return false;
      const routeId = this.routeIdFor(host);
      const ports = (
        Array.isArray(upstreamPort) ? upstreamPort : [upstreamPort]
      ).filter(isValidPort);
      if (ports.length === 0) return false;

      // Remove existing route with same @id if present
      await this.caddyRequest('DELETE', `/id/${routeId}`).catch(() => {});

      const edgeCacheEnabled = process.env.EDGE_CACHE_DISABLED !== '1';
      const edgeCachePort = Number(process.env.EDGE_CACHE_PORT || 4319);
      const edgeCacheDial =
        process.env.EDGE_CACHE_DIAL || `host.docker.internal:${edgeCachePort}`;
      const directDial = `host.docker.internal:${ports[0]}`;

      const reverseProxyHandler: Record<string, any> = {
        handler: 'reverse_proxy',
        upstreams: ports.map((p) => ({ dial: `host.docker.internal:${p}` })),
      };

      if (ports.length === 1 && edgeCacheEnabled) {
        // Single-instance apps go through the real edge cache proxy first.
        // Caddy falls back to the app directly if the proxy is not reachable.
        reverseProxyHandler.upstreams = [
          { dial: edgeCacheDial },
          { dial: directDial },
        ];
        reverseProxyHandler.headers = {
          request: {
            set: {
              'X-Semay-Upstream': [directDial],
            },
          },
        };
        reverseProxyHandler.load_balancing = {
          selection_policy: { policy: 'first' },
          try_duration: '2s',
          try_interval: '250ms',
        };
        reverseProxyHandler.health_checks = {
          passive: { fail_duration: '10s', max_fails: 1 },
        };
      }

      if (ports.length > 1) {
        const healthUri =
          options?.healthCheckPath &&
          /^\/[a-zA-Z0-9/_\-.~%]*$/.test(options.healthCheckPath)
            ? options.healthCheckPath
            : '/';
        reverseProxyHandler.load_balancing = {
          selection_policy: { policy: 'round_robin' },
        };
        reverseProxyHandler.health_checks = {
          active: {
            uri: healthUri,
            interval: '15s',
            timeout: '3s',
          },
          passive: {
            fail_duration: '30s',
            max_fails: 3,
          },
        };
      }

      const routePayload = {
        '@id': routeId,
        match: [{ host: [host] }],
        handle: [reverseProxyHandler],
        terminal: true,
      };

      const res = await this.caddyRequest(
        'POST',
        `/config/apps/http/servers/${this.serverName}/routes`,
        routePayload,
      );

      if (!res.ok) {
        this.logger.warn(
          `Caddy route registration failed for ${host}: ${res.text}`,
        );
        return false;
      }

      this.logger.log(
        `Registered Caddy route: http://${host}:${this.getTlsConfig().httpPort} -> [${ports.map((p) => `localhost:${p}`).join(', ')}]${ports.length > 1 ? ' (round_robin + active health checks)' : ''}`,
      );
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Could not register Caddy route for ${host}: ${err.message}`,
      );
      return false;
    }
  }

  async removeRoute(host: string): Promise<boolean> {
    try {
      if (!isValidHostname(host)) return false;
      const res = await this.caddyRequest(
        'DELETE',
        `/id/${this.routeIdFor(host)}`,
      );
      // Also delete the legacy (pre-hash) route id so upgrades do not leave
      // orphaned routes serving a removed domain.
      const legacyId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;
      await this.caddyRequest('DELETE', `/id/${legacyId}`).catch(() => {});
      return res.ok || res.status === 404;
    } catch {
      return false;
    }
  }

  /**
   * Route-pruning reconciler: list Caddy's routes and delete every
   * `route-*` id whose host is not in `keepHosts` (verified custom domains
   * + live project/preview subdomains, as computed by DomainsService from
   * the DB). Non-`route-*` routes (firewall `fw-*`, console/API routes
   * from the base Caddy config) are never touched.
   *
   * Returns null when the route list could not be read/parsed — in that
   * case nothing is deleted, because pruning blind could take down live
   * tenants. Individual delete failures are reported, not hidden.
   */
  async pruneStaleRoutes(
    keepHosts: string[],
    keepFirewallIds?: string[],
  ): Promise<{ pruned: string[]; failed: string[] } | null> {
    let routes: unknown;
    try {
      const res = await this.caddyRequest(
        'GET',
        `/config/apps/http/servers/${this.serverName}/routes`,
      );
      if (!res.ok) {
        this.logger.warn(
          `Route pruning skipped: Caddy route list returned HTTP ${res.status}.`,
        );
        return null;
      }
      routes = res.text ? JSON.parse(res.text) : [];
    } catch (err: any) {
      this.logger.warn(
        `Route pruning skipped: could not list Caddy routes (${err?.message || err}).`,
      );
      return null;
    }
    // Caddy returns JSON null for an empty routes array.
    if (routes === null) routes = [];
    if (!Array.isArray(routes)) {
      this.logger.warn('Route pruning skipped: unexpected Caddy route list.');
      return null;
    }

    const keepIds = new Set(
      (keepHosts || [])
        .filter((h) => isValidHostname(h))
        .map((h) => this.routeIdFor(h.toLowerCase())),
    );
    // Firewall routes are pruned only when the caller supplies the exact
    // keep-set from the DB (enabled configs). Without it (undefined) fw-*
    // routes are left alone: guessing could strip a tenant's IP blocks,
    // while a stale fw-* route can block a re-claimed domain's new owner,
    // so callers that can compute the set must pass it.
    const keepFwIds =
      keepFirewallIds === undefined ? null : new Set(keepFirewallIds);
    const staleIds = Array.from(
      new Set(
        routes
          .map((r: any) => r?.['@id'])
          .filter(
            (id: unknown): id is string =>
              typeof id === 'string' &&
              ((/^route-[a-z0-9-]+$/.test(id) && !keepIds.has(id)) ||
                (keepFwIds !== null &&
                  /^fw-(bots-)?[a-z0-9-]+$/.test(id) &&
                  !keepFwIds.has(id))),
          ),
      ),
    );

    const pruned: string[] = [];
    const failed: string[] = [];
    for (const id of staleIds) {
      try {
        const res = await this.caddyRequest('DELETE', `/id/${id}`);
        if (res.ok || res.status === 404) pruned.push(id);
        else failed.push(id);
      } catch {
        failed.push(id);
      }
    }
    if (pruned.length > 0) {
      this.logger.log(
        `Pruned ${pruned.length} stale Caddy route(s) not backed by the DB: ${pruned.join(', ')}`,
      );
    }
    if (failed.length > 0) {
      this.logger.warn(
        `Failed to prune ${failed.length} stale Caddy route(s): ${failed.join(', ')}`,
      );
    }
    return { pruned, failed };
  }

  async registerRedirect(
    host: string,
    targetDomain: string,
    statusCode = 301,
  ): Promise<boolean> {
    try {
      if (!isValidHostname(host)) return false;
      // Reject Caddy placeholder injection ({http.request...}), userinfo,
      // whitespace and non-http(s) targets in the Location template.
      if (/[{}\s]/.test(targetDomain)) return false;
      let target: URL;
      try {
        target = new URL(
          /^https?:\/\//i.test(targetDomain)
            ? targetDomain
            : `https://${targetDomain}`,
        );
      } catch {
        return false;
      }
      if (
        target.username ||
        target.password ||
        !isValidHostname(target.hostname) ||
        (target.port && target.port !== '80' && target.port !== '443')
      ) {
        return false;
      }
      const ready = await this.ensureCaddyServer();
      if (!ready) return false;
      const routeId = this.routeIdFor(host);
      await this.caddyRequest('DELETE', `/id/${routeId}`).catch(() => {});

      const location =
        targetDomain.startsWith('http://') ||
        targetDomain.startsWith('https://')
          ? `${targetDomain.replace(/\/+$/, '')}{http.request.uri}`
          : `{http.request.scheme}://${targetDomain}{http.request.uri}`;

      const routePayload = {
        '@id': routeId,
        match: [{ host: [host] }],
        handle: [
          {
            handler: 'static_response',
            status_code: String(statusCode === 302 ? 302 : 301),
            headers: {
              Location: [location],
            },
          },
        ],
        terminal: true,
      };

      const res = await this.caddyRequest(
        'POST',
        `/config/apps/http/servers/${this.serverName}/routes`,
        routePayload,
      );

      if (!res.ok) {
        this.logger.warn(
          `Caddy redirect registration failed for ${host}: ${res.text}`,
        );
        return false;
      }

      this.logger.log(
        `Registered Caddy redirect: ${host} -> ${location} (${statusCode})`,
      );
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Could not register Caddy redirect for ${host}: ${err.message}`,
      );
      return false;
    }
  }

  private slugifyLabel(raw: string, fallback: string): string {
    const slug = (raw || '')
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 63)
      .replace(/-$/, '');
    return slug || fallback;
  }

  getSubdomainHost(projectName: string): string {
    const slug = this.slugifyLabel(projectName, 'app');
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    return `${slug}.${baseDomain}`;
  }

  getPreviewSubdomainHost(projectName: string, previewTag: string): string {
    const slug = this.slugifyLabel(projectName, 'app');
    const safeTag = this.slugifyLabel(previewTag, 'preview');
    const label = `${slug}-${safeTag}`.slice(0, 63).replace(/-$/, '');
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    return `${label}.${baseDomain}`;
  }

  getPublicUrl(projectName: string, fallbackPort: number): string {
    const host = this.getSubdomainHost(projectName);
    if (process.env.BASE_DOMAIN) {
      return `https://${host}`;
    }
    return `http://${host}:${this.getTlsConfig().httpPort}`;
  }

  getPreviewPublicUrl(
    projectName: string,
    previewTag: string,
    fallbackPort: number,
  ): string {
    const host = this.getPreviewSubdomainHost(projectName, previewTag);
    if (process.env.BASE_DOMAIN) {
      return `https://${host}`;
    }
    return `http://${host}:${this.getTlsConfig().httpPort}`;
  }

  /** Caddy route ids for a project's firewall (project names are globally
   * unique slugs, so the name-derived id cannot collide across tenants). */
  firewallRouteIds(projectName: string): { ipId: string; botId: string } {
    const slug = this.slugifyLabel(projectName, 'app');
    const fwHash = crypto
      .createHash('sha256')
      .update(projectName.toLowerCase())
      .digest('hex')
      .slice(0, 12);
    return { ipId: `fw-${slug}-${fwHash}`, botId: `fw-bots-${slug}-${fwHash}` };
  }

  /**
   * Live edge state for a project's firewall routes, read from Caddy.
   * Returns null when Caddy cannot be read — callers must report
   * enforcement as unknown, never assume the stored config is live.
   */
  async getFirewallRouteState(
    projectName: string,
  ): Promise<{ ipRoutePresent: boolean; botRoutePresent: boolean } | null> {
    try {
      const res = await this.caddyRequest(
        'GET',
        `/config/apps/http/servers/${this.serverName}/routes`,
      );
      if (!res.ok) return null;
      const routes = res.text ? JSON.parse(res.text) : [];
      if (!Array.isArray(routes)) return null;
      const { ipId, botId } = this.firewallRouteIds(projectName);
      const ids = new Set(routes.map((r: any) => r?.['@id']));
      return { ipRoutePresent: ids.has(ipId), botRoutePresent: ids.has(botId) };
    } catch {
      return null;
    }
  }

  /** Remove a project's firewall routes (rename/delete/stop cleanup, so a
   * later project reusing the name does not inherit the old IP blocks). */
  async removeProjectFirewall(projectName: string): Promise<boolean> {
    const { ipId, botId } = this.firewallRouteIds(projectName);
    try {
      const [a, b] = await Promise.all([
        this.caddyRequest('DELETE', `/id/${ipId}`),
        this.caddyRequest('DELETE', `/id/${botId}`),
      ]);
      return (a.ok || a.status === 404) && (b.ok || b.status === 404);
    } catch {
      return false;
    }
  }

  async applyProjectFirewall(
    projectName: string,
    customDomains: string[],
    blockedIps: string[],
    enabled: boolean,
    options?: { blockBots?: boolean },
  ): Promise<boolean> {
    try {
      const ready = await this.ensureCaddyServer();
      if (!ready) return false;

      const { ipId: fwId, botId: botFwId } = this.firewallRouteIds(projectName);
      await this.caddyRequest('DELETE', `/id/${fwId}`).catch(() => {});
      await this.caddyRequest('DELETE', `/id/${botFwId}`).catch(() => {});

      const blockBots = Boolean(options?.blockBots);
      if (!enabled || (blockedIps.length === 0 && !blockBots)) {
        return true;
      }

      const hosts = Array.from(
        new Set([this.getSubdomainHost(projectName), ...customDomains]),
      ).filter(isValidHostname);
      if (hosts.length === 0) return false;
      const validBlockedIps = blockedIps.filter((entry) => {
        const parts = String(entry).split('/');
        if (parts.length > 2) return false;
        const [ip, prefix] = parts;
        if (!net.isIP(ip)) return false;
        if (prefix === undefined) return true;
        // Digits only (rejects '' -> 0) and never /0: a /0 block would
        // deny every visitor, which is a lockout, not a firewall rule.
        if (!/^\d+$/.test(prefix)) return false;
        const n = Number(prefix);
        return n >= 1 && n <= (net.isIPv6(ip) ? 128 : 32);
      });

      // Stored entries that are all invalid must not report a clean sync.
      let ok = !(blockedIps.length > 0 && validBlockedIps.length === 0);
      if (validBlockedIps.length > 0) {
        const fwRoute = {
          '@id': fwId,
          match: [
            {
              host: hosts,
              remote_ip: { ranges: validBlockedIps },
            },
          ],
          handle: [
            {
              handler: 'static_response',
              status_code: '403',
              body: 'Access denied by Semay Firewall',
            },
          ],
          terminal: true,
        };
        const res = await this.caddyRequest(
          'PUT',
          `/config/apps/http/servers/${this.serverName}/routes/0`,
          fwRoute,
        );
        if (!res.ok) {
          const appendRes = await this.caddyRequest(
            'POST',
            `/config/apps/http/servers/${this.serverName}/routes`,
            fwRoute,
          );
          ok = ok && appendRes.ok;
        }
      }

      if (blockBots) {
        const botRoute = {
          '@id': botFwId,
          match: [
            {
              host: hosts,
              header_regexp: {
                'User-Agent': {
                  pattern: SCANNER_USER_AGENT_PATTERN,
                },
              },
            },
          ],
          handle: [
            {
              handler: 'static_response',
              status_code: '403',
              body: 'Automated bot traffic blocked by Semay Firewall',
            },
          ],
          terminal: true,
        };
        const res = await this.caddyRequest(
          'PUT',
          `/config/apps/http/servers/${this.serverName}/routes/0`,
          botRoute,
        );
        if (!res.ok) {
          const appendRes = await this.caddyRequest(
            'POST',
            `/config/apps/http/servers/${this.serverName}/routes`,
            botRoute,
          );
          ok = ok && appendRes.ok;
        }
      }
      return ok;
    } catch (err: any) {
      this.logger.warn(
        `Could not sync Caddy firewall for ${projectName}: ${err.message}`,
      );
      return false;
    }
  }
}
