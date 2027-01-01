import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ProjectInsightsService } from './project-insights.service';
import {
  ProxyService,
  SCANNER_USER_AGENT_PATTERN,
  isApexDomain,
} from '../domains/proxy.service';

/**
 * Slice C: Storage + Firewall honesty.
 * Firewall: CIDR validation, enforcement truth table, tenant isolation.
 * Storage: bucket attach/detach isolation and mismatch safety.
 */
describe('Slice C: firewall + storage attach', () => {
  const project = {
    id: 'proj-1',
    name: 'shop',
    organizationId: 'org-1',
    ownerId: 'user-1',
    domains: [{ domain: 'www.myshop.com' }],
  };

  function makeService(overrides: any = {}) {
    const config = {
      id: 'fw-1',
      projectId: 'proj-1',
      enabled: true,
      ddosProtection: false,
      blockBots: false,
      blockedIps: [] as string[],
      rateLimitRpm: 120,
      rateLimitPath: '/api/*',
    };
    const prisma: any = {
      project: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.id !== 'proj-1') return null;
          if (where.organizationId && where.organizationId !== 'org-1')
            return null;
          if (where.ownerId && where.ownerId !== 'user-1') return null;
          return project;
        }),
      },
      projectFirewallConfig: {
        findUnique: jest.fn(async () => config),
        create: jest.fn(async ({ data }: any) => ({ ...config, ...data })),
        update: jest.fn(async ({ data }: any) => Object.assign(config, data)),
      },
      storageBucket: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.organizationId && where.organizationId !== 'org-1')
            return null;
          if (where.ownerId && where.ownerId !== 'user-1') return null;
          return {
            id: where.id,
            name: where.id === 'bkt-2' ? 'other-bucket' : 'media',
            accessKey: 'ak_x',
            secretKey: 'enc',
            endpointUrl: 'http://minio:9000',
          };
        }),
      },
      environmentVariable: {
        findMany: jest.fn(async () => [
          { key: 'SEMAY_STORAGE_BUCKET', value: 'media' },
          { key: 'S3_BUCKET', value: 'media' },
        ]),
        deleteMany: jest.fn(async () => ({ count: 9 })),
        upsert: jest.fn(async () => ({})),
      },
      ...overrides.prisma,
    };
    const proxy: any = {
      applyProjectFirewall: jest.fn(async () => true),
      getFirewallRouteState: jest.fn(async () => ({
        ipRoutePresent: true,
        botRoutePresent: false,
      })),
      ...overrides.proxy,
    };
    const svc = new ProjectInsightsService(
      prisma,
      { encrypt: (v: string) => `enc:${v}`, decrypt: () => 'secret' } as any,
      {} as any,
      proxy,
    );
    return { svc, prisma, proxy, config };
  }

  it('CIDR validation rejects /0, empty prefix, garbage; accepts v4/v6 ranges', async () => {
    const { svc } = makeService();
    for (const bad of [
      '0.0.0.0/0',
      '::/0',
      '1.2.3.4/',
      '999.1.1.1',
      '1.2.3.4/33',
      '1.2.3.4/24/extra',
      'not-an-ip',
      '1.2.3.4/-1',
      '2001:db8::1/129',
    ]) {
      await expect(
        svc.updateFirewall('user-1', 'proj-1', { blockedIps: [bad] }, 'org-1'),
      ).rejects.toThrow(BadRequestException);
    }
    const ok = await svc.updateFirewall(
      'user-1',
      'proj-1',
      { blockedIps: ['203.0.113.5', '198.51.100.0/24', '2001:db8::/32'] },
      'org-1',
    );
    expect(ok.blockedIps).toEqual([
      '203.0.113.5',
      '198.51.100.0/24',
      '2001:db8::/32',
    ]);
  });

  it('enforcement truth: only enabled+non-empty+synced rules claim enforcement; rate-limit/DDoS never', async () => {
    const { svc } = makeService();
    const on = await svc.updateFirewall(
      'user-1',
      'proj-1',
      { enabled: true, blockBots: true, blockedIps: ['203.0.113.5'], ddosProtection: true, rateLimitRpm: 60 },
      'org-1',
    );
    expect(on.enforcement).toEqual({
      blockedIps: true,
      blockBots: true,
      rateLimitRpm: false,
      ddosProtection: false,
    });

    const off = await svc.updateFirewall(
      'user-1',
      'proj-1',
      { enabled: false },
      'org-1',
    );
    expect(off.enforcement.blockedIps).toBe(false);
    expect(off.enforcement.blockBots).toBe(false);

    const empty = await svc.updateFirewall(
      'user-1',
      'proj-1',
      { enabled: true, blockBots: false, blockedIps: [] },
      'org-1',
    );
    expect(empty.enforcement.blockedIps).toBe(false);
  });

  it('enforcement is false when Caddy sync is unconfirmed', async () => {
    const { svc } = makeService({
      proxy: { applyProjectFirewall: jest.fn(async () => false) },
    });
    const res = await svc.updateFirewall(
      'user-1',
      'proj-1',
      { enabled: true, blockedIps: ['203.0.113.5'] },
      'org-1',
    );
    expect(res.proxySynced).toBe(false);
    expect(res.enforcement.blockedIps).toBe(false);
  });

  it('getFirewall reports live edge state; unknown (null) when Caddy unreadable', async () => {
    const { svc, config } = makeService();
    config.blockedIps = ['203.0.113.5'];
    config.blockBots = true;
    const live = await svc.getFirewall('user-1', 'proj-1', 'org-1');
    expect(live.enforcement.blockedIps).toBe(true);
    expect(live.enforcement.blockBots).toBe(false); // route absent on edge
    expect(live.enforcement.ddosProtection).toBe(false);

    const { svc: svc2 } = makeService({
      proxy: { getFirewallRouteState: jest.fn(async () => null) },
    });
    const unknown = await svc2.getFirewall('user-1', 'proj-1', 'org-1');
    expect(unknown.proxySynced).toBeNull();
    expect(unknown.enforcement.blockedIps).toBeNull();
  });

  it('tenant isolation: another workspace cannot read/write firewall or detach buckets', async () => {
    const { svc } = makeService();
    await expect(svc.getFirewall('user-2', 'proj-1', 'org-2')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      svc.updateFirewall('user-2', 'proj-1', { blockedIps: [] }, 'org-2'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      svc.detachStorageBucket('user-2', 'proj-1', 'bkt-1', 'org-2'),
    ).rejects.toThrow(NotFoundException);
    // Bucket from another workspace attached to own project: not found.
    await expect(
      svc.attachStorageBucket('user-1', 'proj-1', 'bkt-1', 'org-2'),
    ).rejects.toThrow(NotFoundException);
  });

  it('detach removes env vars only for the attached bucket; mismatch changes nothing', async () => {
    const { svc, prisma } = makeService();
    await expect(
      svc.detachStorageBucket('user-1', 'proj-1', 'bkt-2', 'org-1'),
    ).rejects.toThrow(/not 'other-bucket'/);
    expect(prisma.environmentVariable.deleteMany).not.toHaveBeenCalled();

    const res = await svc.detachStorageBucket('user-1', 'proj-1', 'bkt-1', 'org-1');
    expect(res.success).toBe(true);
    expect(prisma.environmentVariable.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ projectId: 'proj-1' }),
      }),
    );
  });

  it('rate-limit path and list size are validated server-side', async () => {
    const { svc } = makeService();
    await expect(
      svc.updateFirewall('user-1', 'proj-1', { rateLimitPath: 'api/*' }, 'org-1'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.updateFirewall(
        'user-1',
        'proj-1',
        { blockedIps: Array.from({ length: 501 }, (_, i) => `10.0.0.${i % 250}`) },
        'org-1',
      ),
    ).rejects.toThrow(/500/);
  });

  it('scanner shield pattern blocks scanners, not API clients/search engines/monitors', () => {
    const re = new RegExp(SCANNER_USER_AGENT_PATTERN.replace('(?i)', ''), 'i');
    for (const ua of ['Nikto/2.5', 'sqlmap/1.7', 'masscan/1.3', 'Mozilla/5.0 (compatible; Nmap Scripting Engine)']) {
      expect(re.test(ua)).toBe(true);
    }
    for (const ua of [
      'curl/8.5.0',
      'python-requests/2.31',
      'Go-http-client/2.0',
      'Mozilla/5.0 (compatible; Googlebot/2.1)',
      'UptimeRobot/2.0',
      'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120',
      'Stripe/1.0 (+https://stripe.com/docs/webhooks)',
    ]) {
      expect(re.test(ua)).toBe(false);
    }
  });

  it('apex detection handles co.et style roots', () => {
    expect(isApexDomain('example.com')).toBe(true);
    expect(isApexDomain('example.co.et')).toBe(true);
    expect(isApexDomain('www.example.co.et')).toBe(false);
    expect(isApexDomain('www.example.com')).toBe(false);
    expect(isApexDomain('api.shop.example.com')).toBe(false);
  });

  it('pruneStaleRoutes prunes stale fw-* only when a keep-set is supplied', async () => {
    const proxy = new ProxyService();
    const { ipId } = proxy.firewallRouteIds('shop');
    const deleted: string[] = [];
    jest
      .spyOn(proxy as any, 'caddyRequest')
      .mockImplementation(async (method: string, path: string) => {
        if (method === 'GET') {
          return {
            ok: true,
            status: 200,
            text: JSON.stringify([
              { '@id': ipId },
              { '@id': 'fw-oldname-abcdef123456' },
              { '@id': 'storage-public' },
            ]),
          };
        }
        deleted.push(path);
        return { ok: true, status: 200, text: '' };
      });

    // No keep-set: fw routes untouched.
    await proxy.pruneStaleRoutes([]);
    expect(deleted).toEqual([]);

    // Keep-set supplied: stale fw pruned, kept fw + non-fw untouched.
    const res = await proxy.pruneStaleRoutes([], [ipId]);
    expect(res?.pruned).toEqual(['fw-oldname-abcdef123456']);
    expect(deleted).toEqual(['/id/fw-oldname-abcdef123456']);
  });
});
