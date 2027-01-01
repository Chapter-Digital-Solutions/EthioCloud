import * as dns from 'node:dns';
import { DomainsService } from './domains.service';
import { StorageService } from '../storage/storage.service';
import { EncryptionService } from '../common/crypto/encryption.service';

/**
 * Slice C: Domains & SSL + Storage availability honesty.
 * TXT-only verification must not claim TLS provisioning; firewall host
 * set must follow domain lifecycle; MinIO outage must not look empty.
 */
describe('Slice C: domains + storage honesty', () => {
  const originalEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  const mockProxy = (overrides: any = {}) =>
    ({
      getSubdomainHost: jest.fn((n: string) => `${n}.semay.et`),
      isLocalDomain: jest.fn(() => false),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      removeRoute: jest.fn().mockResolvedValue(true),
      ensureCaddyServer: jest.fn().mockResolvedValue(true),
      pruneStaleRoutes: jest.fn().mockResolvedValue({ pruned: [], failed: [] }),
      getEdgeIpv4: jest.fn(() => null),
      getTlsConfig: jest.fn(() => ({
        baseDomain: 'semay.et',
        httpPort: 80,
        httpsPort: 443,
        edgeIpv4: null,
      })),
      isDomainTlsActive: jest.fn().mockResolvedValue(false),
      applyProjectFirewall: jest.fn().mockResolvedValue(true),
      firewallRouteIds: jest.fn((n: string) => ({
        ipId: `fw-${n}-hash`,
        botId: `fw-bots-${n}-hash`,
      })),
      ...overrides,
    }) as any;

  function domainPrisma(record: any) {
    return {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue(record),
        findMany: jest.fn().mockResolvedValue([{ domain: record.domain }]),
        update: jest.fn(({ data }: any) =>
          Promise.resolve({ ...record, ...data }),
        ),
        delete: jest.fn().mockResolvedValue(record),
      },
      project: {
        findUnique: jest.fn().mockResolvedValue({ name: 'shop' }),
        findFirst: jest.fn().mockResolvedValue({ id: 'proj-1', name: 'shop' }),
      },
      projectFirewallConfig: {
        findUnique: jest.fn().mockResolvedValue({
          enabled: true,
          blockBots: true,
          blockedIps: ['203.0.113.5'],
        }),
      },
    } as any;
  }

  const baseRecord = {
    id: 'dom-1',
    projectId: 'proj-1',
    domain: 'www.myshop.com',
    verified: false,
    sslStatus: 'PENDING',
    verificationToken: 'semay-verify=tok',
    redirectTo: null,
    project: {
      id: 'proj-1',
      name: 'shop',
      organizationId: 'org-1',
      healthCheckPath: null,
      containerId: null,
      containerIds: [],
      deployments: [{ url: 'http://localhost:4009' }],
    },
  };

  it('TXT-only verification yields PENDING_DNS, not TLS PROVISIONING', async () => {
    delete process.env.EDGE_IPV4;
    const proxy = mockProxy();
    const svc = new DomainsService(domainPrisma({ ...baseRecord }), proxy);
    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockRejectedValue(Object.assign(new Error('ENODATA'), { code: 'ENODATA' }));
    jest
      .spyOn(dns.promises, 'resolveTxt')
      .mockResolvedValue([['semay-verify=tok']]);

    const res = await svc.verifyDomain('u1', 'dom-1', 'org-1');
    expect(res.verified).toBe(true);
    expect(res.sslStatus).toBe('PENDING_DNS');
    expect(res.proofKind).toBe('txt');
    // Newly verified host joins the firewall matcher.
    expect(proxy.applyProjectFirewall).toHaveBeenCalledWith(
      'shop',
      ['www.myshop.com'],
      ['203.0.113.5'],
      true,
      { blockBots: true },
    );
  });

  it('removing a domain re-applies firewall without that host (no inherited blocks for next claimant)', async () => {
    const proxy = mockProxy();
    const prisma = domainPrisma({ ...baseRecord, verified: true });
    prisma.customDomain.findMany = jest.fn().mockResolvedValue([]);
    const svc = new DomainsService(prisma, proxy);
    const res = await svc.removeDomain('u1', 'dom-1', 'org-1');
    expect(res.success).toBe(true);
    expect(proxy.applyProjectFirewall).toHaveBeenCalledWith(
      'shop',
      [],
      ['203.0.113.5'],
      true,
      { blockBots: true },
    );
  });

  it('syncAllRoutes re-applies enabled firewalls and passes fw keep-set to pruning', async () => {
    const proxy = mockProxy();
    const prisma = {
      project: { findMany: jest.fn().mockResolvedValue([]) },
      customDomain: { findMany: jest.fn().mockResolvedValue([]) },
      deployment: { findMany: jest.fn().mockResolvedValue([]) },
      projectFirewallConfig: {
        findMany: jest.fn().mockResolvedValue([
          {
            projectId: 'proj-1',
            enabled: true,
            blockBots: false,
            blockedIps: ['203.0.113.5'],
            project: { id: 'proj-1', name: 'shop' },
          },
        ]),
        findUnique: jest.fn().mockResolvedValue({
          enabled: true,
          blockBots: false,
          blockedIps: ['203.0.113.5'],
        }),
      },
    } as any;
    // reapplyProjectFirewall reads project + verified domains
    prisma.project.findUnique = jest.fn().mockResolvedValue({ name: 'shop' });
    const svc = new DomainsService(prisma, proxy);
    await svc.syncAllRoutes();
    expect(proxy.applyProjectFirewall).toHaveBeenCalled();
    expect(proxy.pruneStaleRoutes).toHaveBeenCalledWith([], ['fw-shop-hash']);
  });

  it('storage: MinIO outage is flagged, never presented as empty/live usage', async () => {
    process.env.ENCRYPTION_KEY = 'slice-c-storage-key';
    const bucket = {
      id: 'bkt-1',
      name: 'media',
      tier: 'STARTER_1GB',
      sizeMb: 1024,
      usedMb: 12.5,
      accessKey: 'ak_x',
      secretKey: 'enc',
      endpointUrl: 'http://localhost:9000',
      isPublic: false,
      organizationId: 'org-1',
    };
    const prisma: any = {
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', role: 'USER' }) },
      storageBucket: {
        findFirst: jest.fn().mockResolvedValue(bucket),
        findMany: jest.fn().mockResolvedValue([bucket]),
        update: jest.fn(),
      },
    };
    const svc = new StorageService(
      prisma,
      new EncryptionService(),
      {} as any,
    );
    (svc as any).s3 = {
      send: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')),
    };

    const detail = await svc.findOne('u1', 'bkt-1', 'org-1', 'DEVELOPER');
    expect(detail.files).toEqual([]);
    expect(detail.filesAvailable).toBe(false);
    expect(detail.usageLive).toBe(false);

    const list = await svc.findAll('u1', 'org-1');
    expect(list[0].storageAvailable).toBe(false);
    expect(list[0].usageSource).toBe('recorded');
    expect(list[0]).not.toHaveProperty('secretKey');
  });
});
