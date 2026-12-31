/**
 * Slice B (project tabs): Analytics + Speed Insights ingest→aggregate.
 * In-memory store so recorded events must show up in the aggregates
 * with exactly matching numbers; no fabricated metrics.
 */
import { ProjectInsightsService } from './project-insights.service';
import {
  TelemetryController,
  TelemetryRateLimitGuard,
} from './telemetry.controller';

function build() {
  const projects = [
    { id: 'p1', ownerId: 'u1', organizationId: 'org-1', domains: [] },
    { id: 'p2', ownerId: 'u2', organizationId: 'org-2', domains: [] },
  ];
  const pageViews: any[] = [];
  const vitals: any[] = [];
  let seq = 0;
  const prisma: any = {
    project: {
      findUnique: jest.fn(async ({ where }: any) => {
        const p = projects.find((x) => x.id === where.id);
        return p ? { id: p.id } : null;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          projects.find(
            (p) =>
              p.id === where.id &&
              (where.organizationId
                ? p.organizationId === where.organizationId
                : p.ownerId === where.ownerId),
          ) || null
        );
      }),
    },
    projectPageView: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `pv${++seq}`, createdAt: new Date(), ...data };
        pageViews.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ where, take }: any) =>
        pageViews
          .filter(
            (r) =>
              r.projectId === where.projectId &&
              r.createdAt >= where.createdAt.gte,
          )
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, take),
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    projectWebVital: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `wv${++seq}`, createdAt: new Date(), ...data };
        vitals.push(row);
        return row;
      }),
      findMany: jest.fn(async ({ where, take }: any) =>
        vitals
          .filter(
            (r) =>
              r.projectId === where.projectId &&
              r.createdAt >= where.createdAt.gte,
          )
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, take),
      ),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  };
  const svc = new ProjectInsightsService(
    prisma,
    {} as any,
    {} as any,
    { getSubdomainHost: (n: string) => `${n}.semay.et` } as any,
  );
  return { svc, prisma, pageViews, vitals };
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36';

describe('analytics ingest → aggregate', () => {
  it('counts match what was recorded, per project, with zero-filled series', async () => {
    const { svc } = build();
    // Two visitors, three views on p1; one view on p2 must not leak in.
    await svc.recordPageView({ projectId: 'p1', path: '/', ip: '1.2.3.4', userAgent: UA, country: 'ET' });
    await svc.recordPageView({ projectId: 'p1', path: '/pricing?token=secret', ip: '1.2.3.4', userAgent: UA, country: 'ET', referrer: 'https://www.google.com/search?q=x' });
    await svc.recordPageView({ projectId: 'p1', path: '/', ip: '5.6.7.8', userAgent: UA });
    await svc.recordPageView({ projectId: 'p2', path: '/other', ip: '9.9.9.9', userAgent: UA });

    const a = await svc.getAnalytics('u1', 'p1', '7d', 'org-1');
    expect(a.totalPageViews).toBe(3);
    expect(a.uniqueVisitors).toBe(2);
    expect(a.topPages).toEqual([
      { path: '/', views: 2 },
      { path: '/pricing', views: 1 },
    ]);
    expect(a.countries).toEqual([
      { country: 'ET', views: 2 },
      { country: 'Unknown', views: 1 },
    ]);
    expect(a.referrers).toContainEqual({ referrer: 'www.google.com', views: 1 });
    expect(a.dailySeries).toHaveLength(7);
    expect(a.dailySeries.reduce((n, d) => n + d.views, 0)).toBe(3);
    expect(a.dailySeries[6].views).toBe(3); // today (UTC bucket)
    expect(a.truncated).toBe(false);
    // No secret from the query string anywhere in the payload.
    expect(JSON.stringify(a)).not.toContain('secret');
  });

  it('24h range is hourly buckets', async () => {
    const { svc } = build();
    await svc.recordPageView({ projectId: 'p1', path: '/', ip: '1.1.1.1', userAgent: UA });
    const a = await svc.getAnalytics('u1', 'p1', '24h', 'org-1');
    expect(a.seriesGranularity).toBe('hour');
    expect(a.dailySeries).toHaveLength(24);
    expect(a.dailySeries.reduce((n, d) => n + d.views, 0)).toBe(1);
  });

  it('tenant isolation: another org cannot read analytics or speed', async () => {
    const { svc } = build();
    await expect(svc.getAnalytics('u2', 'p1', '7d', 'org-2')).rejects.toThrow('Project not found');
    await expect(svc.getSpeedInsights('u2', 'p1', '7d', 'org-2')).rejects.toThrow('Project not found');
  });
});

describe('speed insights ingest → aggregate', () => {
  it('p75 and per-metric sample counts match recorded vitals', async () => {
    const { svc } = build();
    for (const lcp of [1000, 2000, 3000, 4000]) {
      await svc.recordWebVital({ projectId: 'p1', path: '/', lcp, cls: 0.05, inp: 100, userAgent: UA });
    }
    const s = await svc.getSpeedInsights('u1', 'p1', '7d', 'org-1');
    expect(s.sampleCount).toBe(4);
    expect(s.metricSamples).toEqual({ lcp: 4, cls: 4, inp: 4, fcp: 0, ttfb: 0 });
    expect(s.lcpP75).toBe(3000);
    expect(s.clsP75).toBe(0.05);
    expect(s.inpP75).toBe(100);
    // Missing metrics are null, never a fabricated 0.
    expect(s.fcpP75).toBeNull();
    expect(s.ttfbP75).toBeNull();
    expect(s.routes).toEqual([
      { path: '/', samples: 4, lcpP75: 3000, clsP75: 0.05, inpP75: 100 },
    ]);
    // LCP p75 3000 is 500ms past the 2500 threshold: 100 - 5 = 95.
    expect(s.score).toBe(95);
  });

  it('no invented score or zeros when only TTFB was recorded', async () => {
    const { svc } = build();
    await svc.recordWebVital({ projectId: 'p1', path: '/', ttfb: 300, userAgent: UA });
    const s = await svc.getSpeedInsights('u1', 'p1', '7d', 'org-1');
    expect(s.score).toBeNull();
    expect(s.lcpP75).toBeNull();
    expect(s.clsP75).toBeNull();
    expect(s.inpP75).toBeNull();
    expect(s.ttfbP75).toBe(300);
    expect(s.routes[0].lcpP75).toBeNull();
  });

  it('empty project: null score, null percentiles, zero samples', async () => {
    const { svc } = build();
    const s = await svc.getSpeedInsights('u1', 'p1', '7d', 'org-1');
    expect(s).toMatchObject({ sampleCount: 0, score: null, lcpP75: null, routes: [] });
  });

  it('bot vitals are not recorded', async () => {
    const { svc, vitals } = build();
    const r = await svc.recordWebVital({
      projectId: 'p1', path: '/', lcp: 100,
      userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)',
    });
    expect(r).toEqual({ recorded: false, reason: 'bot' });
    expect(vitals).toHaveLength(0);
  });
});

describe('telemetry controller scoping', () => {
  it('country comes from the edge header, not the client body; DNT drops', async () => {
    const { svc, prisma, pageViews } = build();
    const ctl = new TelemetryController(svc, prisma);
    const res = await ctl.collectPageView(
      { payload: JSON.stringify({ projectId: 'p1', path: '/', country: 'US' }) },
      '1.2.3.4', UA, undefined, undefined, undefined,
    );
    expect(res.accepted).toBe(true);
    expect(pageViews[0].country).toBe('Unknown'); // body 'US' ignored

    const dnt = await ctl.collectPageView(
      { projectId: 'p1', path: '/' }, '1.2.3.4', UA, 'ET', '1', undefined,
    );
    expect(dnt).toEqual({ accepted: false, reason: 'do-not-track' });
    const gpc = await ctl.collectVitals(
      { projectId: 'p1', lcp: 100 }, UA, undefined, '1',
    );
    expect(gpc).toEqual({ accepted: false, reason: 'do-not-track' });
    expect(pageViews).toHaveLength(1);
  });

  it('unknown project is rejected', async () => {
    const { svc, prisma } = build();
    const ctl = new TelemetryController(svc, prisma);
    await expect(
      ctl.collectPageView({ projectId: 'nope', path: '/' }, '1.1.1.1', UA),
    ).rejects.toThrow('Unknown projectId');
  });

  it('per-project rate limit caps a flood from many IPs', async () => {
    const prev = process.env.TELEMETRY_PROJECT_RATE_LIMIT_MAX;
    process.env.TELEMETRY_PROJECT_RATE_LIMIT_MAX = '3';
    try {
      const guard = new TelemetryRateLimitGuard();
      const ctx = (ip: string) =>
        ({
          switchToHttp: () => ({
            getRequest: () => ({
              ip,
              body: { payload: JSON.stringify({ projectId: 'p1' }) },
            }),
            getResponse: () => ({ setHeader: jest.fn() }),
          }),
        }) as any;
      await expect(guard.canActivate(ctx('1.1.1.1'))).resolves.toBe(true);
      await expect(guard.canActivate(ctx('2.2.2.2'))).resolves.toBe(true);
      await expect(guard.canActivate(ctx('3.3.3.3'))).resolves.toBe(true);
      await expect(guard.canActivate(ctx('4.4.4.4'))).rejects.toThrow(
        'rate limit',
      );
      await guard.onModuleDestroy();
    } finally {
      if (prev === undefined) delete process.env.TELEMETRY_PROJECT_RATE_LIMIT_MAX;
      else process.env.TELEMETRY_PROJECT_RATE_LIMIT_MAX = prev;
    }
  });
});
