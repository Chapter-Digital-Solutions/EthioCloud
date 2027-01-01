import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as http from 'http';
import * as net from 'net';
import { spawn } from 'child_process';
import { PrismaService } from '../common/prisma/prisma.service';
import { ProxyService } from '../domains/proxy.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';

interface CachedEntry {
  status: number;
  headers: Record<string, string | string[]>;
  body: Buffer;
  storedAt: number;
  expiresAt: number;
  host: string;
  path: string;
}

interface HostStats {
  hits: number;
  misses: number;
  bytesServed: number;
}

/**
 * Real edge cache for deployed apps.
 *
 * Caddy sends single-instance project traffic to this caching reverse proxy.
 * Static files (JS, CSS, images, fonts) are stored in memory and served again
 * until their TTL ends or the cache is purged. Everything else is streamed
 * through without changes. If this proxy is down, Caddy falls back to the app.
 */
@Injectable()
export class EdgeCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EdgeCacheService.name);
  private server?: http.Server;
  private readonly port = Number(process.env.EDGE_CACHE_PORT || 4319);
  private readonly bindHost = process.env.EDGE_CACHE_BIND || '127.0.0.1';
  private readonly cache = new Map<string, CachedEntry>();
  private readonly hostStats = new Map<string, HostStats>();
  private readonly roundRobin = new Map<string, number>();
  private readonly maxBodyBytes = 5 * 1024 * 1024;
  private readonly maxEntries = 1000;
  private readonly defaultTtlMs = 5 * 60 * 1000;
  /** Stats are in-memory counters; this is when they started counting. */
  private readonly startedAt = new Date();

  constructor(
    private readonly prisma: PrismaService,
    private readonly proxy: ProxyService,
  ) {}

  async onModuleInit() {
    if (process.env.EDGE_CACHE_DISABLED === '1') return;
    await this.startServer();
    if (process.env.EDGE_CACHE_SYNC !== '0') {
      const timer = setTimeout(() => {
        void this.syncProjectRoutes();
      }, 3000);
      timer.unref?.();
    }
  }

  async onModuleDestroy() {
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
  }

  getPort(): number {
    return this.port;
  }

  private startServer(): Promise<void> {
    return new Promise((resolve) => {
      const server = http.createServer((req, res) =>
        this.handleRequest(req, res),
      );
      server.on('upgrade', (req, socket, head) =>
        this.handleUpgrade(req, socket as net.Socket, head),
      );
      server.on('error', (err: Error) => {
        this.logger.error(
          `Edge cache proxy could not start on ${this.bindHost}:${this.port}: ${err.message}`,
        );
        resolve();
      });
      server.listen(this.port, this.bindHost, () => {
        this.logger.log(
          `Edge cache proxy listening on http://${this.bindHost}:${this.port}`,
        );
        resolve();
      });
      this.server = server;
    });
  }

  private isCacheableType(contentType: string): boolean {
    return /^(text\/css|application\/javascript|text\/javascript|image\/[a-z0-9.+-]+|font\/[a-z0-9.+-]+|application\/font-|application\/vnd\.ms-fontobject|application\/wasm)$/.test(
      contentType,
    );
  }

  /**
   * TTL from the origin's own headers. s-maxage (shared caches) wins over
   * max-age; an explicit 0 means "revalidate every time", so the response
   * is not stored at all (returning 0). No artificial floor: caching
   * something longer than the origin allowed serves stale files after a
   * deploy. The 1h cap is Semay's, and is disclosed in the UI.
   */
  private resolveTtlMs(cacheControl: string): number {
    const match =
      cacheControl.match(/s-maxage=(\d+)/) ||
      cacheControl.match(/max-age=(\d+)/);
    if (!match) return this.defaultTtlMs;
    const seconds = Number(match[1]);
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    return Math.min(3600_000, seconds * 1000);
  }

  /**
   * A response that varies on anything we do not key on (language,
   * user-agent, ...) must not be stored: the next visitor would get
   * someone else's variant. Accept-Encoding is fine because we strip it
   * upstream and only ever store the identity encoding.
   */
  private variesOnUnkeyedHeader(vary: string | string[] | undefined): boolean {
    if (!vary) return false;
    const names = (Array.isArray(vary) ? vary.join(',') : vary)
      .split(',')
      .map((v) => v.trim().toLowerCase())
      .filter(Boolean);
    return names.some((name) => name !== 'accept-encoding');
  }

  private isFreshForClient(
    req: http.IncomingMessage,
    hit: CachedEntry,
  ): boolean {
    const etag = hit.headers['etag'];
    const ifNoneMatch = req.headers['if-none-match'];
    if (etag && ifNoneMatch) {
      const normalize = (v: string) => v.trim().replace(/^W\//, '');
      const candidates = String(ifNoneMatch).split(',').map(normalize);
      if (
        candidates.includes('*') ||
        candidates.includes(normalize(String(etag)))
      ) {
        return true;
      }
      return false;
    }
    const lastModified = hit.headers['last-modified'];
    const ifModifiedSince = req.headers['if-modified-since'];
    if (lastModified && ifModifiedSince) {
      const since = Date.parse(String(ifModifiedSince));
      const modified = Date.parse(String(lastModified));
      if (Number.isFinite(since) && Number.isFinite(modified)) {
        return modified <= since;
      }
    }
    return false;
  }

  private bump(host: string, kind: 'hit' | 'miss', bytes = 0) {
    let stats = this.hostStats.get(host);
    if (!stats) {
      stats = { hits: 0, misses: 0, bytesServed: 0 };
      this.hostStats.set(host, stats);
    }
    if (kind === 'hit') stats.hits += 1;
    else stats.misses += 1;
    stats.bytesServed += bytes;
  }

  private addServedBytes(host: string, bytes: number) {
    let stats = this.hostStats.get(host);
    if (!stats) {
      stats = { hits: 0, misses: 0, bytesServed: 0 };
      this.hostStats.set(host, stats);
    }
    stats.bytesServed += bytes;
  }

  private evictIfNeeded() {
    if (this.cache.size <= this.maxEntries) return;
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private fail(res: http.ServerResponse, err: Error) {
    this.logger.warn(`Edge cache upstream error: ${err.message}`);
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain' });
    }
    res.end('Edge cache proxy could not reach the app.');
  }

  /**
   * The only legitimate upstreams are app containers published on this
   * host, dialled by Caddy as host.docker.internal:<port>. Anything else
   * in x-semay-upstream is rejected so the proxy can never be used as an
   * SSRF relay to internal or external services.
   */
  private parseUpstream(raw: string): { host: string; port: number } | null {
    const [rawHost, portPart, ...rest] = String(raw).trim().split(':');
    if (rest.length > 0) return null;
    const host = (rawHost || '').toLowerCase();
    if (
      host !== 'host.docker.internal' &&
      host !== '127.0.0.1' &&
      host !== 'localhost'
    ) {
      return null;
    }
    const port = Number(portPart);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) return null;
    if (port === this.port) return null;
    return { host: this.resolveConnectHost(host), port };
  }

  private resolveConnectHost(host: string): string {
    if (host === 'host.docker.internal') {
      return process.env.EDGE_CACHE_UPSTREAM_HOST || '127.0.0.1';
    }
    return host;
  }

  private nextUpstream(key: string, total: number): number {
    const current = this.roundRobin.get(key) || 0;
    this.roundRobin.set(key, (current + 1) % total);
    return current % total;
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    const rawHeader = req.headers['x-semay-upstream'];
    const raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!raw) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Edge cache proxy: missing upstream.');
      return;
    }

    const upstreams = String(raw)
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (upstreams.length === 0) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Edge cache proxy: missing upstream.');
      return;
    }

    const hostHeader = String(req.headers.host || '')
      .toLowerCase()
      .split(':')[0];
    const urlPath = req.url || '/';
    const upstream =
      upstreams[
        this.nextUpstream(`${hostHeader}|${urlPath}`, upstreams.length)
      ];
    const parsedUpstream = this.parseUpstream(upstream);
    if (!parsedUpstream) {
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('Edge cache proxy: invalid upstream.');
      return;
    }
    const upstreamHost = parsedUpstream.host;
    const upstreamPort = parsedUpstream.port;
    const method = (req.method || 'GET').toUpperCase();
    const isRead = method === 'GET' || method === 'HEAD';
    const cacheKey = `${upstream}|${hostHeader}|${urlPath}`;
    const personalized = Boolean(
      req.headers.authorization || req.headers.cookie,
    );
    // Range requests want a slice, not the whole stored body; forward
    // them (and never store a 206) instead of answering 200 from cache.
    const isRange = Boolean(req.headers.range);

    if (isRead && !personalized && !isRange) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        this.bump(hostHeader, 'hit', hit.body.length);
        if (this.isFreshForClient(req, hit)) {
          const headers304: http.OutgoingHttpHeaders = {
            'x-semay-cache': 'HIT',
            age: String(
              Math.max(0, Math.floor((Date.now() - hit.storedAt) / 1000)),
            ),
          };
          if (hit.headers['etag'])
            headers304['etag'] = String(hit.headers['etag']);
          if (hit.headers['cache-control']) {
            headers304['cache-control'] = String(hit.headers['cache-control']);
          }
          res.writeHead(304, headers304);
          res.end();
          return;
        }
        const headers: http.OutgoingHttpHeaders = { ...hit.headers };
        headers['x-semay-cache'] = 'HIT';
        headers['age'] = String(
          Math.max(0, Math.floor((Date.now() - hit.storedAt) / 1000)),
        );
        headers['content-length'] = String(hit.body.length);
        res.writeHead(hit.status, headers);
        res.end(method === 'HEAD' ? undefined : hit.body);
        return;
      }
      if (hit) this.cache.delete(cacheKey);
    }

    const headers: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      const lower = key.toLowerCase();
      if (
        lower === 'x-semay-upstream' ||
        lower === 'accept-encoding' ||
        lower === 'if-none-match' ||
        lower === 'if-modified-since'
      ) {
        continue;
      }
      headers[key] = value;
    }

    if (isRead) {
      // A miss is any read we had to forward to the app — including
      // HTML/API/personalized responses we never store. Counting only
      // cacheable misses would inflate the hit ratio.
      this.bump(hostHeader, 'miss');
    }

    if (!isRead) {
      const upReq = http.request(
        {
          host: upstreamHost,
          port: upstreamPort,
          method,
          path: urlPath,
          headers,
        },
        (upRes) => {
          res.writeHead(upRes.statusCode || 502, upRes.headers);
          upRes.pipe(res);
        },
      );
      upReq.on('error', (err) => this.fail(res, err));
      req.pipe(upReq);
      return;
    }

    const upReq = http.request(
      {
        host: upstreamHost,
        port: upstreamPort,
        method,
        path: urlPath,
        headers,
      },
      (upRes) => {
        const status = upRes.statusCode || 0;
        const contentType = String(upRes.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const cacheControl = String(
          upRes.headers['cache-control'] || '',
        ).toLowerCase();
        const ttlMs = this.resolveTtlMs(cacheControl);
        const cacheable =
          // Only GET populates the cache. Storing a HEAD response would
          // cache an empty body and serve it to the next GET.
          method === 'GET' &&
          !isRange &&
          !personalized &&
          status === 200 &&
          this.isCacheableType(contentType) &&
          !/no-store|private|no-cache|must-revalidate/.test(cacheControl) &&
          ttlMs > 0 &&
          !this.variesOnUnkeyedHeader(upRes.headers['vary']) &&
          !upRes.headers['set-cookie'];

        if (!cacheable) {
          res.writeHead(status, upRes.headers);
          if (method === 'HEAD') {
            upRes.resume();
            res.end();
          } else {
            upRes.pipe(res);
          }
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        let overflow = false;

        upRes.on('data', (chunk: Buffer) => {
          if (overflow) return;
          total += chunk.length;
          if (total > this.maxBodyBytes) {
            overflow = true;
            res.writeHead(status, upRes.headers);
            for (const part of chunks) res.write(part);
            res.write(chunk);
            upRes.pipe(res);
            return;
          }
          chunks.push(chunk);
        });

        upRes.on('end', () => {
          if (overflow) {
            res.end();
            return;
          }
          const body = Buffer.concat(chunks);
          const storedAt = Date.now();
          const storedHeaders: Record<string, string | string[]> = {};
          for (const [key, value] of Object.entries(upRes.headers)) {
            if (value === undefined) continue;
            const lower = key.toLowerCase();
            if (
              lower === 'transfer-encoding' ||
              lower === 'connection' ||
              lower === 'content-length' ||
              lower === 'age' ||
              lower === 'content-encoding'
            ) {
              continue;
            }
            storedHeaders[key] = value as string | string[];
          }
          this.cache.set(cacheKey, {
            status,
            headers: storedHeaders,
            body,
            storedAt,
            expiresAt: storedAt + ttlMs,
            host: hostHeader,
            path: urlPath.split('?')[0],
          });
          this.evictIfNeeded();
          this.addServedBytes(hostHeader, body.length);
          const outHeaders: http.OutgoingHttpHeaders = { ...storedHeaders };
          outHeaders['x-semay-cache'] = 'MISS';
          outHeaders['content-length'] = String(body.length);
          outHeaders['age'] = '0';
          res.writeHead(status, outHeaders);
          res.end(body); // cacheable implies GET
        });

        upRes.on('error', (err) => {
          if (!res.headersSent) this.fail(res, err);
          else res.end();
        });
      },
    );
    upReq.on('error', (err) => this.fail(res, err));
    upReq.end();
  }

  private handleUpgrade(
    req: http.IncomingMessage,
    socket: net.Socket,
    head: Buffer,
  ) {
    const raw = String(req.headers['x-semay-upstream'] || '');
    const upstream = raw.split(',')[0]?.trim();
    if (!upstream) {
      socket.destroy();
      return;
    }
    const parsedUpstream = this.parseUpstream(upstream);
    if (!parsedUpstream) {
      socket.destroy();
      return;
    }
    const target = net.connect(parsedUpstream.port, parsedUpstream.host, () => {
      const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i];
        const value = req.rawHeaders[i + 1];
        if (key.toLowerCase() === 'x-semay-upstream') continue;
        lines.push(`${key}: ${value}`);
      }
      target.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head && head.length) target.write(head);
      target.pipe(socket);
      socket.pipe(target);
    });
    target.on('error', () => socket.destroy());
    socket.on('error', () => target.destroy());
  }

  purge(): { purged: boolean; entriesPurged: number; purgedAt: string } {
    const entriesPurged = this.cache.size;
    this.cache.clear();
    return {
      purged: true,
      entriesPurged,
      purgedAt: new Date().toISOString(),
    };
  }

  private hostsForProjects(
    projects: Array<{
      name: string;
      domains?: Array<{ domain: string }> | null;
    }>,
  ): Set<string> {
    const hosts = new Set<string>();
    for (const project of projects) {
      hosts.add(this.proxy.getSubdomainHost(project.name).toLowerCase());
      for (const domain of project.domains || []) {
        hosts.add(domain.domain.toLowerCase());
      }
    }
    return hosts;
  }

  private evictHosts(hosts: Set<string>, pathPrefix?: string): number {
    let entriesPurged = 0;
    for (const [key, entry] of this.cache) {
      if (!hosts.has(entry.host)) continue;
      if (pathPrefix && !(entry.path || '').startsWith(pathPrefix)) continue;
      this.cache.delete(key);
      entriesPurged += 1;
    }
    return entriesPurged;
  }

  /** Evict only the calling workspace's project hosts. */
  async purgeForWorkspace(
    userId: string,
    organizationId?: string,
  ): Promise<{ purged: boolean; entriesPurged: number; purgedAt: string }> {
    const projects = await this.prisma.project.findMany({
      where: workspaceWhere(userId, organizationId),
      select: {
        name: true,
        domains: { select: { domain: true } },
      },
    });
    const entriesPurged = this.evictHosts(this.hostsForProjects(projects));
    return {
      purged: true,
      entriesPurged,
      purgedAt: new Date().toISOString(),
    };
  }

  /**
   * Evict one project's entries, optionally only under a path prefix
   * (e.g. "/assets/"). The project must belong to the caller's
   * workspace; other tenants' entries are never touched.
   */
  async purgeForProject(
    userId: string,
    organizationId: string | undefined,
    projectId: string,
    pathPrefix?: string,
  ): Promise<{
    purged: boolean;
    entriesPurged: number;
    purgedAt: string;
    projectId: string;
    pathPrefix: string | null;
  }> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
      select: {
        id: true,
        name: true,
        domains: { select: { domain: true } },
      },
    });
    if (!project) {
      return {
        purged: false,
        entriesPurged: 0,
        purgedAt: new Date().toISOString(),
        projectId,
        pathPrefix: pathPrefix ?? null,
      };
    }
    const entriesPurged = this.evictHosts(
      this.hostsForProjects([project]),
      pathPrefix,
    );
    return {
      purged: true,
      entriesPurged,
      purgedAt: new Date().toISOString(),
      projectId,
      pathPrefix: pathPrefix ?? null,
    };
  }

  async getStats(userId: string, organizationId?: string) {
    const projects = await this.prisma.project.findMany({
      where: workspaceWhere(userId, organizationId),
      select: {
        id: true,
        name: true,
        domains: { select: { domain: true } },
      },
    });

    const hostToProject = new Map<string, string>();
    for (const project of projects) {
      hostToProject.set(
        this.proxy.getSubdomainHost(project.name).toLowerCase(),
        project.id,
      );
      for (const domain of project.domains || []) {
        hostToProject.set(domain.domain.toLowerCase(), project.id);
      }
    }

    const perProject = new Map<
      string,
      {
        hits: number;
        misses: number;
        entries: number;
        cachedBytes: number;
        bytesServed: number;
      }
    >();
    for (const project of projects) {
      perProject.set(project.id, {
        hits: 0,
        misses: 0,
        entries: 0,
        cachedBytes: 0,
        bytesServed: 0,
      });
    }

    let totalHits = 0;
    let totalMisses = 0;
    let totalBytesServed = 0;
    for (const [host, stats] of this.hostStats) {
      const projectId = hostToProject.get(host);
      if (!projectId) continue;
      const row = perProject.get(projectId)!;
      row.hits += stats.hits;
      row.misses += stats.misses;
      row.bytesServed += stats.bytesServed;
      totalHits += stats.hits;
      totalMisses += stats.misses;
      totalBytesServed += stats.bytesServed;
    }

    let totalEntries = 0;
    let totalCachedBytes = 0;
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
        continue;
      }
      const projectId = hostToProject.get(entry.host);
      if (!projectId) continue;
      const row = perProject.get(projectId)!;
      row.entries += 1;
      row.cachedBytes += entry.body.length;
      totalEntries += 1;
      totalCachedBytes += entry.body.length;
    }

    const ratio = (hits: number, misses: number) =>
      hits + misses > 0 ? Math.round((hits / (hits + misses)) * 1000) / 10 : 0;

    return {
      // Counters live in API memory and reset on restart; say since when.
      statsSince: this.startedAt.toISOString(),
      maxTtlSeconds: 3600,
      maxEntries: this.maxEntries,
      cacheHits: totalHits,
      cacheMisses: totalMisses,
      hitRatioPercent: ratio(totalHits, totalMisses),
      entries: totalEntries,
      cachedBytes: totalCachedBytes,
      bytesServed: totalBytesServed,
      projects: projects.map((project) => {
        const row = perProject.get(project.id)!;
        return {
          projectId: project.id,
          projectName: project.name,
          hits: row.hits,
          misses: row.misses,
          hitRatioPercent: ratio(row.hits, row.misses),
          entries: row.entries,
          cachedBytes: row.cachedBytes,
        };
      }),
    };
  }

  private dockerPort(containerId: string): Promise<number | null> {
    return new Promise((resolve) => {
      let out = '';
      const child = spawn('docker', ['port', containerId], {
        windowsHide: true,
      });
      const timer = setTimeout(() => {
        child.kill();
        resolve(null);
      }, 5000);
      child.stdout.on('data', (data) => {
        out += data.toString();
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(null);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        const match = out.match(/:(\d+)\b/);
        resolve(code === 0 && match ? Number(match[1]) : null);
      });
    });
  }

  private async syncProjectRoutes() {
    if (process.env.EDGE_CACHE_DISABLED === '1') return;
    try {
      const projects = await this.prisma.project.findMany({
        where: { containerId: { not: null } },
        select: {
          name: true,
          containerId: true,
          domains: {
            select: { domain: true, verified: true, redirectTo: true },
          },
        },
      });
      let synced = 0;
      for (const project of projects) {
        if (!project.containerId) continue;
        const port = await this.dockerPort(project.containerId);
        if (!port) continue;
        await this.proxy.registerRoute(
          this.proxy.getSubdomainHost(project.name),
          port,
        );
        synced += 1;
        for (const domain of project.domains || []) {
          if (domain.verified && !domain.redirectTo) {
            await this.proxy.registerRoute(domain.domain, port);
          }
        }
      }
      if (synced > 0) {
        this.logger.log(`Synced edge cache routes for ${synced} project(s).`);
      }
    } catch (err: any) {
      this.logger.warn(`Edge cache route sync failed: ${err.message}`);
    }
  }
}
