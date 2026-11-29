import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

@Injectable()
export class ProxyService implements OnModuleInit {
  private readonly logger = new Logger(ProxyService.name);
  private readonly caddyAdminUrl = process.env.CADDY_ADMIN_URL || 'http://localhost:2019';
  private readonly serverName = 'semay_http';

  async onModuleInit() {
    await this.ensureCaddyServer();
  }

  private async ensureCaddyServer() {
    try {
      const res = await fetch(`${this.caddyAdminUrl}/config/apps/http/servers/${this.serverName}`);
      if (res.ok) return;

      await fetch(`${this.caddyAdminUrl}/config/apps/http`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          servers: {
            [this.serverName]: {
              listen: [':80'],
              routes: [],
            },
          },
        }),
      });
      this.logger.log(`Initialized Caddy HTTP proxy server '${this.serverName}'.`);
    } catch (err: any) {
      this.logger.warn(`Caddy Admin API not reachable yet (${err.message}). Routes will sync when Caddy is up.`);
    }
  }

  async registerRoute(host: string, upstreamPort: number): Promise<boolean> {
    try {
      await this.ensureCaddyServer();
      const routeId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;

      // Remove existing route with same @id if present
      await fetch(`${this.caddyAdminUrl}/id/${routeId}`, { method: 'DELETE' }).catch(() => {});

      const routePayload = {
        '@id': routeId,
        match: [{ host: [host] }],
        handle: [
          {
            handler: 'reverse_proxy',
            upstreams: [{ dial: `host.docker.internal:${upstreamPort}` }],
          },
        ],
        terminal: true,
      };

      const res = await fetch(
        `${this.caddyAdminUrl}/config/apps/http/servers/${this.serverName}/routes`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(routePayload),
        },
      );

      if (!res.ok) {
        const text = await res.text();
        this.logger.warn(`Caddy route registration failed for ${host}: ${text}`);
        return false;
      }

      this.logger.log(`Registered Caddy route: http://${host}:8080 -> localhost:${upstreamPort}`);
      return true;
    } catch (err: any) {
      this.logger.warn(`Could not register Caddy route for ${host}: ${err.message}`);
      return false;
    }
  }

  async removeRoute(host: string): Promise<void> {
    try {
      const routeId = `route-${host.replace(/[^a-z0-9]/gi, '-')}`;
      await fetch(`${this.caddyAdminUrl}/id/${routeId}`, { method: 'DELETE' });
    } catch {}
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

  getPreviewPublicUrl(projectName: string, previewTag: string, fallbackPort: number): string {
    const host = this.getPreviewSubdomainHost(projectName, previewTag);
    const proxyPort = process.env.CADDY_PUBLIC_PORT || '8080';
    if (process.env.BASE_DOMAIN) {
      return `https://${host}`;
    }
    return `http://${host}:${proxyPort}`;
  }
}
