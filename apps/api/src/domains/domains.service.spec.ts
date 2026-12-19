import { BadRequestException, ConflictException } from '@nestjs/common';
import { DomainsService } from './domains.service';
import { ProxyService } from './proxy.service';

describe('DomainsService & ProxyService (Domains, SSL Modes, Redirects)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it('reports INTERNAL_TLS in local mode and CLOUDFLARE_DNS when BASE_DOMAIN + CLOUDFLARE_API_TOKEN are set', async () => {
    delete process.env.BASE_DOMAIN;
    delete process.env.CLOUDFLARE_API_TOKEN;

    const proxy = new ProxyService();
    jest.spyOn(proxy, 'isCaddyReachable').mockResolvedValue(true);

    const domainsSvc = new DomainsService({} as any, proxy);
    const localStatus = await domainsSvc.getTlsStatus();
    expect(localStatus.mode).toBe('INTERNAL_TLS');
    expect(localStatus.caddyReachable).toBe(true);
    expect(localStatus.httpsPort).toBe(8443);

    process.env.BASE_DOMAIN = 'semay.et';
    process.env.CLOUDFLARE_API_TOKEN = 'cf-token-123';
    const cfStatus = await domainsSvc.getTlsStatus();
    expect(cfStatus.mode).toBe('CLOUDFLARE_DNS');
    expect(cfStatus.wildcardTlsEnabled).toBe(true);
  });

  it('auto-verifies .localhost domains as LOCAL_INTERNAL and sets/clears 301/302 redirects cleanly', async () => {
    const proxy = {
      getSubdomainHost: jest.fn((n: string) => `${n}.localhost`),
      isLocalDomain: jest.fn(
        (d: string) => d.endsWith('.localhost') || d.endsWith('.local'),
      ),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      removeRoute: jest.fn().mockResolvedValue(undefined),
      isCaddyReachable: jest.fn().mockResolvedValue(true),
      getTlsConfig: jest.fn().mockReturnValue({
        baseDomain: 'localhost',
        cloudflareConfigured: false,
        wildcardTlsEnabled: false,
        mode: 'INTERNAL_TLS',
        httpPort: 8080,
        httpsPort: 8443,
      }),
    } as any;

    const mockPrisma = {
      project: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'proj-1', name: 'sheger', ownerId: 'u1' }),
      },
      customDomain: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'dom-1',
          projectId: 'proj-1',
          domain: 'app.localhost',
          verified: false,
          sslStatus: 'PENDING',
          verificationToken: 'semay-verify=abc',
        }),
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-1',
          projectId: 'proj-1',
          domain: 'app.localhost',
          verified: true,
          sslStatus: 'LOCAL_INTERNAL',
          redirectTo: null,
          redirectStatusCode: null,
          project: {
            id: 'proj-1',
            name: 'sheger',
            deployments: [{ url: 'http://sheger.localhost:4005' }],
          },
        }),
        update: jest.fn().mockImplementation(({ data }) =>
          Promise.resolve({
            id: 'dom-1',
            domain: 'app.localhost',
            ...data,
          }),
        ),
      },
    } as any;

    const svc = new DomainsService(mockPrisma, proxy);

    // 1. Add & verify local domain
    const created = await svc.addDomain(
      'u1',
      'proj-1',
      'https://app.localhost/',
    );
    expect(created.domain).toBe('app.localhost');

    const verified = await svc.verifyDomain('u1', 'dom-1');
    expect(proxy.registerRoute).toHaveBeenCalledWith('app.localhost', 4005);
    expect(verified.sslStatus).toBe('LOCAL_INTERNAL');

    // 2. Reject self-redirect
    await expect(
      svc.setRedirect('u1', 'dom-1', 'https://app.localhost', 301),
    ).rejects.toThrow(BadRequestException);

    // 3. Configure 302 redirect and persist to DB
    const redirected = await svc.setRedirect(
      'u1',
      'dom-1',
      'https://www.shegerpay.et/',
      302,
    );
    expect(redirected.statusCode).toBe(302);
    expect(redirected.redirectTo).toBe('https://www.shegerpay.et');
    expect(proxy.registerRedirect).toHaveBeenCalledWith(
      'app.localhost',
      'https://www.shegerpay.et',
      302,
    );

    // 4. Clear redirect and restore reverse proxy route
    proxy.registerRoute.mockClear();
    const cleared = await svc.clearRedirect('u1', 'dom-1');
    expect(cleared.cleared).toBe(true);
    expect(mockPrisma.customDomain.update).toHaveBeenLastCalledWith({
      where: { id: 'dom-1' },
      data: { redirectTo: null, redirectStatusCode: null },
    });
    expect(proxy.registerRoute).toHaveBeenCalledWith('app.localhost', 4005);
  });

  it('ignores Caddy own ports (8080/8443) and resolves real container host port for syncDomainRoute', async () => {
    const proxy = {
      getSubdomainHost: jest.fn((n: string) => `${n}.localhost`),
      isLocalDomain: jest.fn(() => true),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      removeRoute: jest.fn().mockResolvedValue(undefined),
      getTlsConfig: jest.fn().mockReturnValue({
        baseDomain: 'localhost',
        cloudflareConfigured: false,
        wildcardTlsEnabled: false,
        mode: 'INTERNAL_TLS',
        httpPort: 8080,
        httpsPort: 8443,
      }),
    } as any;

    const mockPrisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-sync-1',
          domain: 'myapp.localhost',
          verified: true,
          redirectTo: null,
          project: {
            id: 'proj-1',
            name: 'chapterDigitalSolutionsWeb',
            containerId: 'ctr-123',
            deployments: [
              { url: 'http://chapterdigitalsolutionsweb.localhost:8080' },
            ],
          },
        }),
      },
    } as any;

    const svc = new DomainsService(mockPrisma, proxy);
    // Simulate docker port returning 4001 while Deployment.url holds Caddy port 8080
    jest
      .spyOn(svc as any, 'getDockerContainerHostPort')
      .mockResolvedValue(4001);

    const res = await svc.syncDomainRoute('u1', 'dom-sync-1');
    expect(res).toEqual({
      success: true,
      domain: 'myapp.localhost',
      proxySynced: true,
    });
    expect(proxy.registerRoute).toHaveBeenCalledWith('myapp.localhost', 4001);
  });

  it('blocks redirects on unverified domains while still allowing unverified domain removal', async () => {
    const proxy = {
      registerRedirect: jest.fn(),
      removeRoute: jest.fn().mockResolvedValue(undefined),
    } as any;

    const mockPrisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-unverified',
          domain: 'pending.myshop.com',
          verified: false,
        }),
        delete: jest.fn().mockResolvedValue({ id: 'dom-unverified' }),
      },
    } as any;

    const svc = new DomainsService(mockPrisma, proxy);

    await expect(
      svc.setRedirect('u1', 'dom-unverified', 'www.myshop.com', 301),
    ).rejects.toThrow(BadRequestException);
    expect(proxy.registerRedirect).not.toHaveBeenCalled();

    const removed = await svc.removeDomain('u1', 'dom-unverified');
    expect(removed.success).toBe(true);
    expect(proxy.removeRoute).toHaveBeenCalledWith('pending.myshop.com');
  });

  it('rejects duplicate custom domains with ConflictException', async () => {
    const mockPrisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({ id: 'proj-1', ownerId: 'u1' }),
      },
      customDomain: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ id: 'existing', domain: 'api.semay.et' }),
      },
    } as any;

    const svc = new DomainsService(mockPrisma, new ProxyService());
    await expect(svc.addDomain('u1', 'proj-1', 'api.semay.et')).rejects.toThrow(
      ConflictException,
    );
  });

  it('sets sslStatus to PROVISIONING when public domain TLS cert is not yet active, and SECURED only when active', async () => {
    const proxy = {
      getSubdomainHost: jest.fn(() => 'shop.semay.et'),
      isLocalDomain: jest.fn(() => false),
      registerRoute: jest.fn().mockResolvedValue(true),
      getTlsConfig: jest.fn(() => ({ httpPort: 8080, httpsPort: 8443 })),
      isDomainTlsActive: jest
        .fn()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true),
    } as any;

    const mockPrisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-pub-1',
          projectId: 'proj-1',
          domain: 'www.myshop.com',
          verified: false,
          verificationToken: 'semay-verify=tok',
          redirectTo: null,
          project: {
            id: 'proj-1',
            name: 'shop',
            organizationId: 'org-1',
            deployments: [{ url: 'http://localhost:4009' }],
          },
        }),
        update: jest.fn(({ data }) =>
          Promise.resolve({
            id: 'dom-pub-1',
            domain: 'www.myshop.com',
            ...data,
          }),
        ),
      },
    } as any;

    const dns = require('dns');
    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockResolvedValue(['shop.semay.et']);

    const svc = new DomainsService(mockPrisma, proxy);
    const first = await svc.verifyDomain('u1', 'dom-pub-1');
    expect(first.sslStatus).toBe('PROVISIONING');

    const second = await svc.verifyDomain('u1', 'dom-pub-1');
    expect(second.sslStatus).toBe('SECURED');
  });

  it('rejects port-suffixed self-redirects and arbitrary CNAMEs merely containing "semay"', async () => {
    const proxy = {
      getSubdomainHost: jest.fn(() => 'shop.semay.et'),
      isLocalDomain: jest.fn(() => false),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      getTlsConfig: jest.fn(() => ({
        baseDomain: 'semay.et',
        httpPort: 8080,
        httpsPort: 8443,
      })),
      isDomainTlsActive: jest.fn().mockResolvedValue(false),
    } as any;

    const mockPrisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-sec-1',
          projectId: 'proj-1',
          domain: 'app.myshop.com',
          verified: true,
          verificationToken: 'semay-verify=tok',
          redirectTo: null,
          project: {
            id: 'proj-1',
            name: 'shop',
            organizationId: 'org-1',
            deployments: [{ url: 'http://localhost:4009' }],
          },
        }),
      },
    } as any;

    const dns = require('dns');
    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockResolvedValue(['evil-semay-phish.com']);
    jest.spyOn(dns.promises, 'resolveTxt').mockResolvedValue([]);

    const svc = new DomainsService(mockPrisma, proxy);

    // Spoofed CNAME merely containing 'semay' must be rejected
    await expect(svc.verifyDomain('u1', 'dom-sec-1')).rejects.toThrow(
      BadRequestException,
    );

    // Self-redirect with explicit port must be rejected
    await expect(
      svc.setRedirect(
        'u1',
        'dom-sec-1',
        'https://app.myshop.com:8443/home',
        301,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(proxy.registerRedirect).not.toHaveBeenCalled();
  });

  it('preserves all replica ports and healthCheckPath when syncing custom domain routes', async () => {
    const proxy = {
      getSubdomainHost: jest.fn((n: string) => `${n}.localhost`),
      isLocalDomain: jest.fn(() => true),
      registerRoute: jest.fn().mockResolvedValue(true),
      getTlsConfig: jest.fn().mockReturnValue({
        httpPort: 8080,
        httpsPort: 8443,
      }),
    } as any;

    const mockPrisma = {
      customDomain: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-rep-1',
          projectId: 'proj-rep',
          domain: 'scale.localhost',
          verified: true,
          redirectTo: null,
          project: {
            id: 'proj-rep',
            name: 'scale-app',
            healthCheckPath: '/health',
            containerId: 'ctr-1',
            containerIds: ['ctr-1', 'ctr-2'],
            deployments: [],
          },
        }),
      },
    } as any;

    const svc = new DomainsService(mockPrisma, proxy);
    jest
      .spyOn(svc as any, 'getDockerContainerHostPort')
      .mockImplementation(async (cid: string) => {
        if (cid === 'ctr-1') return 4010;
        if (cid === 'ctr-2') return 4011;
        return null;
      });

    const res = await svc.syncDomainRoute('u1', 'dom-rep-1');
    expect(res.proxySynced).toBe(true);
    expect(proxy.registerRoute).toHaveBeenCalledWith(
      'scale.localhost',
      [4010, 4011],
      { healthCheckPath: '/health' },
    );
  });
});
