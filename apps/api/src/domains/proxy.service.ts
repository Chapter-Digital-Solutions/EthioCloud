import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import * as http from 'http';
import * as https from 'https';
import * as tls from 'tls';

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
      httpPort: Number(process.env.CADDY_PUBLIC_PORT || 8080),
      httpsPort: Number(process.env.CADDY_HTTPS_PORT || 8443),
    };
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
    if (this.isLocalDomain(domain)) {
      return true;
    }
    const tlsCfg = this.getTlsConfig();
    const caddyUrl = new URL(this.caddyAdminUrl);
    const host = caddyUrl.hostname || '127.0.0.1';
    const port = tlsCfg.httpsPort || 8443;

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
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Caddy Admin API not reachable yet (${err.message}). Routes will sync when Caddy is up.`,
      );
      return false;
    }
  }

  async registerRoute(
    host: string,
    upstreamPort: number | number[],
    options?: { healthCheckPath?: string },
  ): Promise<boolean> {
    try {
      const ready = await this.ensureCaddyServer();
      if (!ready) return false;
      const routeId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;
      const ports = (
        Array.isArray(upstreamPort) ? upstreamPort : [upstreamPort]
      ).filter((p) => Number.isFinite(p) && p > 0);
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
          options?.healthCheckPath && options.healthCheckPath.startsWith('/')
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
        `Registered Caddy route: http://${host}:8080 -> [${ports.map((p) => `localhost:${p}`).join(', ')}]${ports.length > 1 ? ' (round_robin + active health checks)' : ''}`,
      );
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Could not register Caddy route for ${host}: ${err.message}`,
      );
      return false;
    }
  }

  async removeRoute(host: string): Promise<void> {
    try {
      const routeId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;
      await this.caddyRequest('DELETE', `/id/${routeId}`);
    } catch {}
  }

  async registerRedirect(
    host: string,
    targetDomain: string,
    statusCode = 301,
  ): Promise<boolean> {
    try {
      const ready = await this.ensureCaddyServer();
      if (!ready) return false;
      const routeId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;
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

  getSubdomainHost(projectName: string): string {
    const slug = projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    return `${slug}.${baseDomain}`;
  }

  getPreviewSubdomainHost(projectName: string, previewTag: string): string {
    const slug = projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const safeTag = previewTag.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const baseDomain = process.env.BASE_DOMAIN || 'localhost';
    return `${slug}-${safeTag}.${baseDomain}`;
  }

  getPublicUrl(projectName: string, fallbackPort: number): string {
    const host = this.getSubdomainHost(projectName);
    const proxyPort = process.env.CADDY_PUBLIC_PORT || '8080';
    if (process.env.BASE_DOMAIN) {
      return `https://${host}`;
    }
    return `http://${host}:${proxyPort}`;
  }

  getPreviewPublicUrl(
    projectName: string,
    previewTag: string,
    fallbackPort: number,
  ): string {
    const host = this.getPreviewSubdomainHost(projectName, previewTag);
    const proxyPort = process.env.CADDY_PUBLIC_PORT || '8080';
    if (process.env.BASE_DOMAIN) {
      return `https://${host}`;
    }
    return `http://${host}:${proxyPort}`;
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

      const slug = projectName.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const fwId = `fw-${slug}`;
      const botFwId = `fw-bots-${slug}`;
      await this.caddyRequest('DELETE', `/id/${fwId}`).catch(() => {});
      await this.caddyRequest('DELETE', `/id/${botFwId}`).catch(() => {});

      const blockBots = Boolean(options?.blockBots);
      if (!enabled || (blockedIps.length === 0 && !blockBots)) {
        return true;
      }

      const hosts = Array.from(
        new Set([this.getSubdomainHost(projectName), ...customDomains]),
      );

      let ok = true;
      if (blockedIps.length > 0) {
        const fwRoute = {
          '@id': fwId,
          match: [
            {
              host: hosts,
              remote_ip: { ranges: blockedIps },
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
                  pattern:
                    '(?i)(scrapy|nikto|sqlmap|masscan|nmap|dirbuster|gobuster|wpscan|curl/|wget/|python-requests|go-http-client|headlesschrome|bot|crawler|spider)',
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
