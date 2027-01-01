/**
 * Slice A (Observe & Security): analytics privacy, alerts, log drains,
 * and edge-cache correctness. Edge-cache tests live here because this
 * slice may only add files under projects/; they exercise the real
 * proxy over HTTP against a local upstream.
 */
import * as crypto from 'crypto';
import * as http from 'http';
import { ProjectInsightsService } from './project-insights.service';
import { isDoNotTrack, parseTelemetryBody } from './telemetry.controller';
import {
  assertLogDrainHostResolvesPublic,
  assertLogDrainUrl,
  maskLogDrainUrl,
  verifyLogDrainSignature,
} from './log-drain.util';
import { EdgeCacheService } from '../platform/edge-cache.service';

function buildInsights(overrides: any = {}) {
  const store = new Map<string, any>();
  const prisma: any = {
    project: {
      findUnique: jest.fn().mockResolvedValue({ id: 'p1' }),
      findFirst: jest.fn().mockResolvedValue({
        id: 'p1',
        name: 'shop',
        status: 'ACTIVE',
        containerId: 'abc123',
        containerIds: ['abc123'],
        organizationId: 'org-1',
        domains: [],
      }),
    },
    projectPageView: {
      create: jest.fn(async ({ data }: any) => ({ id: 'pv1', ...data })),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    projectWebVital: {
      create: jest.fn(async ({ data }: any) => ({ id: 'wv1', ...data })),
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    deployment: { findMany: jest.fn().mockResolvedValue([]) },
    requestTrace: { findMany: jest.fn().mockResolvedValue([]) },
    containerMetric: { findMany: jest.fn().mockResolvedValue([]) },
    systemSetting: {
      findUnique: jest.fn(async ({ where }: any) =>
        store.has(where.key)
          ? { key: where.key, value: store.get(where.key) }
          : null,
      ),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const value = store.has(where.key) ? update.value : create.value;
        store.set(where.key, value);
        return { key: where.key, value };
      }),
      delete: jest.fn(async ({ where }: any) => {
        store.delete(where.key);
        return {};
      }),
    },
    ...overrides,
  };
  const encryption: any = {
    encrypt: (v: string) => `enc:v1:${Buffer.from(v).toString('base64')}`,
    decrypt: (v: string) =>
      Buffer.from(v.replace('enc:v1:', ''), 'base64').toString('utf8'),
  };
  const appRunner: any = {
    getRuntimeLogs: jest
      .fn()
      .mockResolvedValue([
        'boot ok',
        'DATABASE_URL=postgres://u:s3cret@db/app',
      ]),
  };
  const svc = new ProjectInsightsService(prisma, encryption, appRunner, {
    getSubdomainHost: (n: string) => `${n}.semay.et`,
  } as any);
  // No real DNS in tests: pretend every drain host resolves publicly.
  (svc as any).assertDrainHostPublic = jest.fn().mockResolvedValue(undefined);
  return { svc, prisma, store, appRunner };
}

describe('analytics privacy', () => {
  it('strips query strings/fragments and never invents a country', async () => {
    const { svc, prisma } = buildInsights();
    await svc.recordPageView({
      projectId: 'p1',
      path: '/reset?token=supersecret#frag',
      referrer: 'https://google.com/search?q=private',
      ip: '196.188.1.2',
      userAgent: 'Mozilla/5.0',
    });
    const data = prisma.projectPageView.create.mock.calls[0][0].data;
    expect(data.path).toBe('/reset');
    expect(data.referrer).toBe('google.com');
    expect(data.country).toBe('Unknown');
    expect(JSON.stringify(data)).not.toContain('supersecret');
    expect(JSON.stringify(data)).not.toContain('196.188.1.2');
  });

  it('visitor hash is keyed (not a bare sha256 of ip+ua+day)', async () => {
    const { svc, prisma } = buildInsights();
    await svc.recordPageView({
      projectId: 'p1',
      path: '/',
      ip: '196.188.1.2',
      userAgent: 'Mozilla/5.0',
    });
    const data = prisma.projectPageView.create.mock.calls[0][0].data;
    const day = new Date().toISOString().slice(0, 10);
    const bare = crypto
      .createHash('sha256')
      .update(`p1|196.188.1.2|Mozilla/5.0|${day}`)
      .digest('hex');
    expect(data.visitorHash).toMatch(/^[0-9a-f]{64}$/);
    expect(data.visitorHash).not.toBe(bare);
  });

  it('does not record bots, and clamps device to a coarse class', async () => {
    const { svc, prisma } = buildInsights();
    const bot = await svc.recordPageView({
      projectId: 'p1',
      path: '/',
      userAgent: 'Googlebot/2.1',
    });
    expect(bot.recorded).toBe(false);
    expect(prisma.projectPageView.create).not.toHaveBeenCalled();

    await svc.recordWebVital({
      projectId: 'p1',
      path: '/pricing?utm=x',
      lcp: 1800,
      device: 'iPhone 15 Pro Max (exact model)',
    });
    const data = prisma.projectWebVital.create.mock.calls[0][0].data;
    expect(data.path).toBe('/pricing');
    expect(data.device).toBe('unknown');
  });

  it('rejects empty vitals instead of storing a fake sample', async () => {
    const { svc, prisma } = buildInsights();
    const res = await svc.recordWebVital({ projectId: 'p1', path: '/' });
    expect(res.recorded).toBe(false);
    expect(prisma.projectWebVital.create).not.toHaveBeenCalled();
  });

  it('analytics response discloses collection and retention', async () => {
    const { svc } = buildInsights();
    const res: any = await svc.getAnalytics('u1', 'p1', '7d', 'org-1');
    expect(res.privacy.retentionDays).toBeGreaterThanOrEqual(7);
    expect(res.privacy.notCollected.join(' ')).toMatch(/Do-Not-Track/);
    expect(res.truncated).toBe(false);
  });

  it('telemetry body parsing accepts beacon form payloads and DNT', () => {
    expect(
      parseTelemetryBody({ payload: JSON.stringify({ projectId: 'p1' }) }),
    ).toEqual({ projectId: 'p1' });
    expect(parseTelemetryBody('{"projectId":"p1"}')).toEqual({
      projectId: 'p1',
    });
    expect(() => parseTelemetryBody({ payload: 'not json' })).toThrow();
    expect(isDoNotTrack({ dnt: '1' })).toBe(true);
    expect(isDoNotTrack({ gpc: '1' })).toBe(true);
    expect(isDoNotTrack({})).toBe(false);
  });
});

describe('project alerts', () => {
  it('derives alerts from real failures, 5xx traces and saturation', async () => {
    const { svc, prisma } = buildInsights();
    prisma.deployment.findMany.mockResolvedValue([
      { id: 'd1', status: 'FAILED', branch: 'main', createdAt: new Date() },
    ]);
    prisma.requestTrace.findMany.mockResolvedValue([
      { statusCode: 500, totalMs: 120, path: '/api/x', createdAt: new Date() },
    ]);
    prisma.containerMetric.findMany.mockResolvedValue([
      {
        cpuPercent: 95,
        memoryMb: 480,
        memoryLimitMb: 512,
        status: 'HEALTHY',
        createdAt: new Date(),
      },
      {
        cpuPercent: 93,
        memoryMb: 470,
        memoryLimitMb: 512,
        status: 'HEALTHY',
        createdAt: new Date(),
      },
      {
        cpuPercent: 91,
        memoryMb: 465,
        memoryLimitMb: 512,
        status: 'HEALTHY',
        createdAt: new Date(),
      },
    ]);
    const res = await svc.getProjectAlerts('u1', 'p1', 'org-1');
    const kinds = res.alerts.map((a) => a.kind);
    expect(kinds).toEqual(
      expect.arrayContaining([
        'deployment-failed',
        'trace-5xx',
        'cpu-sustained',
        'memory-sustained',
      ]),
    );
    expect(res.delivery).toMatch(/On-demand only/);
  });

  it('is quiet when nothing is wrong', async () => {
    const { svc, prisma } = buildInsights();
    prisma.containerMetric.findMany.mockResolvedValue([
      {
        cpuPercent: 10,
        memoryMb: 100,
        memoryLimitMb: 512,
        status: 'HEALTHY',
        createdAt: new Date(),
      },
    ]);
    const res = await svc.getProjectAlerts('u1', 'p1', 'org-1');
    expect(res.alerts).toEqual([]);
  });
});

describe('log drain', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    jest.restoreAllMocks();
  });

  it('rejects http, private, credentialed and internal URLs', () => {
    for (const bad of [
      'http://logs.example.com/hook',
      'https://127.0.0.1/hook',
      'https://10.0.0.5/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://user:pass@logs.example.com/hook',
      'https://localhost/hook',
      'https://collector.internal/hook',
      'not a url',
    ]) {
      expect(() => assertLogDrainUrl(bad)).toThrow();
    }
    expect(assertLogDrainUrl('https://logs.example.com/hook').hostname).toBe(
      'logs.example.com',
    );
  });

  it('rejects hostnames resolving to private addresses', async () => {
    await expect(
      assertLogDrainHostResolvesPublic(
        new URL('https://rebind.example.com/hook'),
        async () => ['93.184.216.34', '192.168.1.10'],
      ),
    ).rejects.toThrow(/private/);
    await expect(
      assertLogDrainHostResolvesPublic(
        new URL('https://logs.example.com/hook'),
        async () => ['93.184.216.34'],
      ),
    ).resolves.toBeUndefined();
  });

  it('masks query strings in displayed drain URLs', () => {
    expect(maskLogDrainUrl('https://logs.example.com/hook?token=abc123')).toBe(
      'https://logs.example.com/hook?…',
    );
  });

  it('shows the secret once, never on read, and signs test deliveries', async () => {
    const { svc, store } = buildInsights();
    const created: any = await svc.upsertLogDrain(
      'u1',
      'p1',
      { url: 'https://logs.example.com/hook?token=abc' },
      'org-1',
    );
    expect(created.secret).toMatch(/^ldsec_/);
    expect(created.url).not.toContain('abc');
    // Stored secret is encrypted, not plaintext.
    expect(JSON.stringify(store.get('logDrain:p1'))).not.toContain(
      created.secret,
    );

    const read: any = await svc.getLogDrain('u1', 'p1', 'org-1');
    expect(read.configured).toBe(true);
    expect(read.secret).toBeUndefined();
    expect(JSON.stringify(read)).not.toContain(created.secret);

    let sentHeaders: any;
    let sentBody = '';
    global.fetch = jest.fn(async (_url: any, init: any) => {
      sentHeaders = init.headers;
      sentBody = init.body;
      return { ok: true, status: 200 } as any;
    }) as any;
    const test = await svc.testLogDrain('u1', 'p1', 'org-1');
    expect(test.ok).toBe(true);
    expect(
      verifyLogDrainSignature(
        created.secret,
        sentHeaders['X-Semay-Timestamp'],
        sentBody,
        sentHeaders['X-Semay-Signature'],
      ),
    ).toBe(true);
  });

  it('delivers redacted log lines and skips identical repeat batches', async () => {
    const { svc } = buildInsights();
    await svc.upsertLogDrain(
      'u1',
      'p1',
      { url: 'https://logs.example.com/hook' },
      'org-1',
    );
    const bodies: string[] = [];
    global.fetch = jest.fn(async (_url: any, init: any) => {
      bodies.push(init.body);
      return { ok: true, status: 202 } as any;
    }) as any;

    const first = await svc.deliverLogDrainBatch('u1', 'p1', 'org-1');
    expect(first.linesSent).toBe(2);
    expect(bodies[0]).not.toContain('s3cret');

    const second = await svc.deliverLogDrainBatch('u1', 'p1', 'org-1');
    expect(second.linesSent).toBe(0);
    expect(second.skipped).toMatch(/already delivered/);
    expect(bodies).toHaveLength(1);
  });

  it('reports receiver failure honestly instead of claiming delivery', async () => {
    const { svc } = buildInsights();
    await svc.upsertLogDrain(
      'u1',
      'p1',
      { url: 'https://logs.example.com/hook' },
      'org-1',
    );
    global.fetch = jest.fn(
      async () => ({ ok: false, status: 500 }) as any,
    ) as any;
    const res = await svc.testLogDrain('u1', 'p1', 'org-1');
    expect(res.ok).toBe(false);
    expect(res.drain.lastDeliveryStatus).toMatch(/500/);
  });
});

describe('edge cache proxy (real HTTP)', () => {
  let upstream: http.Server;
  let upstreamPort: number;
  let cache: EdgeCacheService;
  let cachePort: number;
  const counts = new Map<string, number>();

  const request = (
    path: string,
    init: { method?: string; headers?: Record<string, string> } = {},
  ) =>
    new Promise<{
      status: number;
      headers: http.IncomingHttpHeaders;
      body: string;
    }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port: cachePort,
          method: init.method || 'GET',
          path,
          headers: {
            host: 'shop.semay.et',
            'x-semay-upstream': `127.0.0.1:${upstreamPort}`,
            ...(init.headers || {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c as Buffer));
          res.on('end', () =>
            resolve({
              status: res.statusCode || 0,
              headers: res.headers,
              body: Buffer.concat(chunks).toString(),
            }),
          );
        },
      );
      req.on('error', reject);
      req.end();
    });

  beforeAll(async () => {
    upstream = http.createServer((req, res) => {
      const url = req.url || '/';
      counts.set(url, (counts.get(url) || 0) + 1);
      if (url.startsWith('/assets/app.js')) {
        res.writeHead(200, {
          'content-type': 'application/javascript',
          'cache-control': 'public, max-age=3600',
          etag: '"v1"',
        });
        res.end('console.log(1)');
      } else if (url.startsWith('/assets/vary.css')) {
        res.writeHead(200, {
          'content-type': 'text/css',
          'cache-control': 'public, max-age=3600',
          vary: 'Accept-Language',
        });
        res.end(`lang=${req.headers['accept-language'] || 'none'}`);
      } else if (url.startsWith('/assets/zero.js')) {
        res.writeHead(200, {
          'content-type': 'application/javascript',
          'cache-control': 'public, max-age=0, must-revalidate',
        });
        res.end('zero');
      } else if (url.startsWith('/assets/head.js')) {
        res.writeHead(200, {
          'content-type': 'application/javascript',
          'cache-control': 'public, max-age=3600',
          'content-length': '9',
        });
        res.end(req.method === 'HEAD' ? undefined : 'head-body');
      } else {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html>hi</html>');
      }
    });
    await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));
    upstreamPort = (upstream.address() as any).port;

    process.env.EDGE_CACHE_PORT = String(
      24000 + Math.floor(Math.random() * 20000),
    );
    const prisma: any = {
      project: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'p1', name: 'shop', domains: [] }]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'p1',
          name: 'shop',
          domains: [],
        }),
      },
    };
    cache = new EdgeCacheService(prisma, {
      getSubdomainHost: (n: string) => `${n}.semay.et`,
    } as any);
    await (cache as any).startServer();
    cachePort = ((cache as any).server.address() as any).port;
  });

  afterAll(async () => {
    await cache.onModuleDestroy();
    await new Promise<void>((r) => upstream.close(() => r()));
    delete process.env.EDGE_CACHE_PORT;
  });

  it('caches static GETs and serves hits with Age/X-Semay-Cache', async () => {
    const first = await request('/assets/app.js');
    expect(first.headers['x-semay-cache']).toBe('MISS');
    const second = await request('/assets/app.js');
    expect(second.headers['x-semay-cache']).toBe('HIT');
    expect(second.body).toBe('console.log(1)');
    expect(counts.get('/assets/app.js')).toBe(1);
  });

  it('answers conditional requests from cache with 304', async () => {
    const res = await request('/assets/app.js', {
      headers: { 'if-none-match': '"v1"' },
    });
    expect(res.status).toBe(304);
    expect(res.body).toBe('');
  });

  it('HEAD does not poison the cache with an empty body', async () => {
    const head = await request('/assets/head.js', { method: 'HEAD' });
    expect(head.status).toBe(200);
    const get = await request('/assets/head.js');
    expect(get.body).toBe('head-body');
  });

  it('does not cache Vary responses or max-age=0', async () => {
    await request('/assets/vary.css', { headers: { 'accept-language': 'am' } });
    const again = await request('/assets/vary.css', {
      headers: { 'accept-language': 'en' },
    });
    expect(again.body).toBe('lang=en');
    expect(counts.get('/assets/vary.css')).toBe(2);

    await request('/assets/zero.js');
    await request('/assets/zero.js');
    expect(counts.get('/assets/zero.js')).toBe(2);
  });

  it('counts HTML forwards as misses so the hit ratio is honest', async () => {
    const before: any = await cache.getStats('u1', 'org-1');
    await request('/');
    const after: any = await cache.getStats('u1', 'org-1');
    expect(after.cacheMisses).toBe(before.cacheMisses + 1);
    expect(after.statsSince).toBeTruthy();
  });

  it('purges one project by path prefix only', async () => {
    await request('/assets/app.js'); // ensure cached
    const res = await cache.purgeForProject('u1', 'org-1', 'p1', '/assets/');
    expect(res.entriesPurged).toBeGreaterThanOrEqual(1);
    const after = await request('/assets/app.js');
    expect(after.headers['x-semay-cache']).toBe('MISS');
  });
});
