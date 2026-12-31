import { ConflictException, HttpException } from '@nestjs/common';
import * as dns from 'node:dns';
import { DomainsService } from './domains.service';
import { ProxyService, parseEdgeIpv4 } from './proxy.service';

const dnsError = (code: string) => Object.assign(new Error(code), { code });

describe('Domains slice B (TLS port, pruning, ownership, apex, limits)', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  const mockProxy = (overrides: any = {}) =>
    ({
      getSubdomainHost: jest.fn((n: string) => `${n}.semay.et`),
      isLocalDomain: jest.fn(
        (d: string) =>
          d === 'localhost' || d.endsWith('.localhost') || d.endsWith('.local'),
      ),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      removeRoute: jest.fn().mockResolvedValue(true),
      ensureCaddyServer: jest.fn().mockResolvedValue(true),
      pruneStaleRoutes: jest.fn().mockResolvedValue({ pruned: [], failed: [] }),
      getEdgeIpv4: jest.fn(() => parseEdgeIpv4(process.env.EDGE_IPV4)),
      getTlsConfig: jest.fn(() => ({
        baseDomain: 'semay.et',
        httpPort: 80,
        httpsPort: 443,
        edgeIpv4: parseEdgeIpv4(process.env.EDGE_IPV4),
      })),
      isDomainTlsActive: jest.fn().mockResolvedValue(false),
      ...overrides,
    }) as any;

  it('TLS port: prod defaults to 443, configured port wins, garbage never falls back to 8443 in prod', () => {
    const proxy = new ProxyService();
    delete process.env.CADDY_HTTPS_PORT;
    delete process.env.CADDY_PUBLIC_PORT;

    process.env.NODE_ENV = 'production';
    expect(proxy.getTlsConfig().httpsPort).toBe(443);
    expect(proxy.getTlsConfig().httpPort).toBe(80);

    process.env.CADDY_HTTPS_PORT = '443';
    expect(proxy.getTlsConfig().httpsPort).toBe(443);

    process.env.CADDY_HTTPS_PORT = 'not-a-port';
    expect(proxy.getTlsConfig().httpsPort).toBe(443);

    process.env.NODE_ENV = 'development';
    delete process.env.CADDY_HTTPS_PORT;
    expect(proxy.getTlsConfig().httpsPort).toBe(8443);
    process.env.CADDY_HTTPS_PORT = '9443';
    expect(proxy.getTlsConfig().httpsPort).toBe(9443);
  });

  it('EDGE_IPV4 is only published when it is a real IPv4 literal', () => {
    expect(parseEdgeIpv4('203.0.113.10')).toBe('203.0.113.10');
    expect(parseEdgeIpv4('')).toBeNull();
    expect(parseEdgeIpv4(undefined)).toBeNull();
    expect(parseEdgeIpv4('edge.semay.et')).toBeNull();
    expect(parseEdgeIpv4('999.1.1.1')).toBeNull();
    expect(parseEdgeIpv4('0.0.0.0')).toBeNull();
  });

  it('pruneStaleRoutes deletes only route-* ids not in the keep set', async () => {
    const proxy = new ProxyService();
    const keepId = (proxy as any).routeIdFor('www.myshop.com');
    const calls: Array<[string, string]> = [];
    jest
      .spyOn(proxy as any, 'caddyRequest')
      .mockImplementation(async (method: string, path: string) => {
        calls.push([method, path]);
        if (method === 'GET') {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify([
              { '@id': keepId },
              { '@id': 'route-removed-example-com-abc123' },
              { '@id': 'route-legacy-example-com' },
              { '@id': 'fw-shop-abc123' },
              { '@id': 'route-bad_id!' },
              { match: [{ host: ['console.semay.et'] }] },
            ]),
          };
        }
        return { ok: true, status: 200, text: '' };
      });

    const result = await proxy.pruneStaleRoutes(['www.myshop.com']);
    expect(result?.pruned.sort()).toEqual([
      'route-legacy-example-com',
      'route-removed-example-com-abc123',
    ]);
    const deletes = calls.filter(([m]) => m === 'DELETE').map(([, p]) => p);
    expect(deletes).not.toContain(`/id/${keepId}`);
    expect(deletes.join(' ')).not.toContain('fw-');
  });

  it('pruneStaleRoutes deletes nothing when the Caddy route list cannot be read', async () => {
    const proxy = new ProxyService();
    const calls: string[] = [];
    jest
      .spyOn(proxy as any, 'caddyRequest')
      .mockImplementation(async (method: string) => {
        calls.push(method);
        return { ok: false, status: 500, text: 'boom' };
      });
    await expect(
      proxy.pruneStaleRoutes(['www.myshop.com']),
    ).resolves.toBeNull();
    expect(calls).toEqual(['GET']);

    jest
      .spyOn(proxy as any, 'caddyRequest')
      .mockResolvedValue({ ok: true, status: 200, text: 'null' });
    await expect(proxy.pruneStaleRoutes([])).resolves.toEqual({
      pruned: [],
      failed: [],
    });
  });

  it('syncAllRoutes keeps verified domains, active projects and previews, then prunes the rest', async () => {
    const proxy = mockProxy({
      pruneStaleRoutes: jest
        .fn()
        .mockResolvedValue({ pruned: ['route-stale'], failed: [] }),
    });
    const prisma = {
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'p1',
            name: 'shop',
            containerId: 'ctr-1',
            containerIds: [],
            healthCheckPath: null,
          },
        ]),
      },
      customDomain: {
        findMany: jest.fn().mockResolvedValue([
          {
            domain: 'www.myshop.com',
            redirectTo: null,
            project: {
              name: 'shop',
              healthCheckPath: null,
              containerId: 'ctr-1',
              containerIds: [],
              deployments: [],
            },
          },
        ]),
      },
      deployment: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ url: 'https://shop-pr1.semay.et' }]),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    jest
      .spyOn(svc as any, 'getDockerContainerHostPort')
      .mockResolvedValue(4001);

    const result = await svc.syncAllRoutes();
    expect(result).toEqual({
      prunedRoutes: ['route-stale'],
      pruneSkipped: false,
    });
    const keepHosts = proxy.pruneStaleRoutes.mock.calls[0][0];
    expect(keepHosts).toEqual(
      expect.arrayContaining([
        'shop.semay.et',
        'www.myshop.com',
        'shop-pr1.semay.et',
      ]),
    );
    expect(proxy.registerRoute).toHaveBeenCalledWith('shop.semay.et', 4001);
    expect(proxy.registerRoute).toHaveBeenCalledWith('www.myshop.com', 4001);
  });

  it('syncAllRoutes skips pruning when preview deployments cannot be loaded', async () => {
    const proxy = mockProxy();
    const prisma = {
      project: { findMany: jest.fn().mockResolvedValue([]) },
      customDomain: { findMany: jest.fn().mockResolvedValue([]) },
      deployment: {
        findMany: jest.fn().mockRejectedValue(new Error('db down')),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    await expect(svc.syncAllRoutes()).resolves.toEqual({
      prunedRoutes: [],
      pruneSkipped: true,
    });
    expect(proxy.pruneStaleRoutes).not.toHaveBeenCalled();
  });

  it('ownership monitor unverifies lost proof, ignores DNS outages, expires stale claims', async () => {
    delete process.env.BASE_DOMAIN;
    delete process.env.EDGE_IPV4;
    process.env.NODE_ENV = 'production';
    const proxy = mockProxy();
    const now = new Date('2026-12-31T00:00:00Z');
    const verified = [
      {
        id: 'good',
        domain: 'www.good.com',
        verificationToken: 'semay-verify=good',
        project: { id: 'p1', name: 'shop' },
      },
      {
        id: 'lost',
        domain: 'www.lost.com',
        verificationToken: 'semay-verify=lost',
        project: { id: 'p1', name: 'shop' },
      },
      {
        id: 'unknown',
        domain: 'www.flaky.com',
        verificationToken: 'semay-verify=flaky',
        project: { id: 'p1', name: 'shop' },
      },
    ];
    const prisma = {
      customDomain: {
        findMany: jest.fn(async ({ where }: any) =>
          where.verified
            ? verified
            : [
                { id: 'stale-1', domain: 'old-claim.com' },
                { id: 'stale-2', domain: 'just-verified.com' },
              ],
        ),
        update: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn(async ({ where }: any) => ({
          count: where.id === 'stale-1' ? 1 : 0,
        })),
      },
    } as any;

    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockImplementation(async (domain: string) => {
        if (domain === 'www.good.com') return ['shop.semay.et'];
        if (domain === 'www.lost.com') return ['elsewhere.example.com'];
        throw dnsError('ETIMEOUT');
      });
    jest
      .spyOn(dns.promises, 'resolveTxt')
      .mockImplementation(async (domain: string) => {
        if (domain.includes('flaky')) throw dnsError('ESERVFAIL');
        return [];
      });

    const svc = new DomainsService(prisma, proxy);
    const summary = await svc.runOwnershipMonitor(now);
    expect(summary).toEqual({
      skipped: false,
      checked: 3,
      unverified: 1,
      unknown: 1,
      expired: 1,
    });
    expect(prisma.customDomain.update).toHaveBeenCalledTimes(1);
    expect(prisma.customDomain.update).toHaveBeenCalledWith({
      where: { id: 'lost' },
      data: { verified: false, sslStatus: 'PENDING' },
    });
    expect(proxy.removeRoute).toHaveBeenCalledWith('www.lost.com');
    expect(proxy.removeRoute).toHaveBeenCalledWith('old-claim.com');
    // Claim that verified in the race window keeps its route.
    expect(proxy.removeRoute).not.toHaveBeenCalledWith('just-verified.com');
    // Expiry cutoff is 7 days before `now` and conditional on unverified.
    const deleteCall = prisma.customDomain.deleteMany.mock.calls[0][0];
    expect(deleteCall.where.verified).toBe(false);
    expect(deleteCall.where.createdAt.lt.toISOString()).toBe(
      '2026-12-24T00:00:00.000Z',
    );

    // Overlap guard.
    (svc as any).ownershipCheckRunning = true;
    await expect(svc.runOwnershipMonitor(now)).resolves.toMatchObject({
      skipped: true,
    });
  });

  it('apex domain verifies via A record when EDGE_IPV4 is set; findAll publishes the target', async () => {
    process.env.EDGE_IPV4 = '203.0.113.10';
    delete process.env.BASE_DOMAIN;
    const proxy = mockProxy();
    const record = {
      id: 'dom-apex',
      projectId: 'p1',
      domain: 'myshop.com',
      verified: false,
      verificationToken: 'semay-verify=tok',
      redirectTo: null,
      project: {
        id: 'p1',
        name: 'shop',
        organizationId: 'org-1',
        deployments: [{ url: 'http://localhost:4009' }],
      },
    };
    const prisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue(record),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { ...record, project: { id: 'p1', name: 'shop' } },
          ]),
        update: jest.fn(async ({ data }: any) => ({ ...record, ...data })),
      },
    } as any;
    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockRejectedValue(dnsError('ENODATA'));
    jest.spyOn(dns.promises, 'resolve4').mockResolvedValue(['203.0.113.10']);
    jest
      .spyOn(dns.promises, 'resolveTxt')
      .mockRejectedValue(dnsError('ENODATA'));

    const svc = new DomainsService(prisma, proxy);
    const verified = await svc.verifyDomain('u1', 'dom-apex', 'org-1');
    expect(verified.verified).toBe(true);

    const listed = await svc.findAllForUser('u1', 'org-1');
    expect(listed[0].aRecordTarget).toBe('203.0.113.10');
    expect(listed[0].isApex).toBe(true);

    delete process.env.EDGE_IPV4;
    const listedWithoutEdge = await svc.findAllForUser('u1', 'org-1');
    expect(listedWithoutEdge[0].aRecordTarget).toBeNull();
  });

  it('verify endpoint is rate limited per organization with 429', async () => {
    process.env.DOMAIN_VERIFY_RATE_LIMIT_MAX = '2';
    process.env.DOMAIN_VERIFY_RATE_LIMIT_WINDOW_MS = '60000';
    delete process.env.NODE_ENV;
    const proxy = mockProxy();
    const prisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-local',
          projectId: 'p1',
          domain: 'app.localhost',
          verified: false,
          verificationToken: 'semay-verify=tok',
          redirectTo: null,
          project: {
            id: 'p1',
            name: 'shop',
            organizationId: 'org-1',
            deployments: [{ url: 'http://localhost:4009' }],
          },
        }),
        update: jest.fn(async ({ data }: any) => ({
          id: 'dom-local',
          ...data,
        })),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    await svc.verifyDomain('u1', 'dom-local', 'org-1');
    await svc.verifyDomain('u2', 'dom-local', 'org-1');
    const err = await svc
      .verifyDomain('u3', 'dom-local', 'org-1')
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    // A different organization has its own bucket.
    await expect(
      svc.verifyDomain('u9', 'dom-local', 'org-2'),
    ).resolves.toMatchObject({ verified: true });
  });

  it('concurrent domain claim race (P2002) becomes a 409, not a 500', async () => {
    const proxy = mockProxy();
    const prisma = {
      project: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'p1',
            name: 'shop',
            organizationId: 'org-1',
          }),
      },
      customDomain: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockRejectedValue(
            Object.assign(new Error('unique'), { code: 'P2002' }),
          ),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    await expect(
      svc.addDomain('u1', 'p1', 'www.myshop.com', 'org-1'),
    ).rejects.toThrow(ConflictException);
  });

  it('stuck PROVISIONING becomes FAILED after the timeout; fresh provisioning is left alone', async () => {
    const proxy = mockProxy();
    const now = new Date('2026-12-31T00:00:00Z');
    const prisma = {
      customDomain: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'stuck',
            domain: 'www.stuck.com',
            updatedAt: new Date('2026-12-29T00:00:00Z'),
          },
          {
            id: 'fresh',
            domain: 'www.fresh.com',
            updatedAt: new Date('2026-12-30T23:00:00Z'),
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    await svc.reconcileProvisioningDomains(now);
    expect(prisma.customDomain.update).toHaveBeenCalledTimes(1);
    expect(prisma.customDomain.update).toHaveBeenCalledWith({
      where: { id: 'stuck' },
      data: { sslStatus: 'FAILED' },
    });
  });

  it('removeDomain deletes the DB record first and reports unconfirmed route removal truthfully', async () => {
    const proxy = mockProxy({
      removeRoute: jest.fn().mockResolvedValue(false),
    });
    const prisma = {
      customDomain: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'd1', domain: 'www.myshop.com' }),
        delete: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const svc = new DomainsService(prisma, proxy);
    const result = await svc.removeDomain('u1', 'd1', 'org-1');
    expect(result.proxySynced).toBe(false);
    expect(result.message).toContain('route-pruning reconciler');
    expect(prisma.customDomain.delete.mock.invocationCallOrder[0]).toBeLessThan(
      proxy.removeRoute.mock.invocationCallOrder[0],
    );
  });
});
