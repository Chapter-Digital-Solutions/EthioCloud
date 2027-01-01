import { BadRequestException } from '@nestjs/common';
import * as dns from 'node:dns';
import { DomainsService } from './domains.service';
import { ProxyService, isValidHostname } from './proxy.service';

describe('Domains hostile-input hardening', () => {
  const origEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...origEnv };
    jest.restoreAllMocks();
  });

  const makeSvc = (overrides: any = {}) => {
    const proxy = {
      getSubdomainHost: jest.fn(() => 'shop.semay.et'),
      isLocalDomain: jest.fn(
        (d: string) => d.endsWith('.localhost') || d.endsWith('.local'),
      ),
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
      removeRoute: jest.fn().mockResolvedValue(true),
      getTlsConfig: jest.fn(() => ({
        baseDomain: 'semay.et',
        httpPort: 8080,
        httpsPort: 8443,
      })),
      isDomainTlsActive: jest.fn().mockResolvedValue(false),
      ...overrides.proxy,
    } as any;
    const prisma = {
      project: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'proj-1',
            name: 'shop',
            organizationId: 'org-1',
          }),
      },
      customDomain: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue({
          id: 'dom-1',
          projectId: 'proj-1',
          domain: 'app.myshop.com',
          verified: true,
          sslStatus: 'SECURED',
          verificationToken: 'semay-verify=tok',
          redirectTo: null,
          project: {
            id: 'proj-1',
            name: 'shop',
            organizationId: 'org-1',
            deployments: [{ url: 'http://localhost:4009' }],
          },
        }),
        create: jest.fn(async ({ data }: any) => ({ id: 'dom-new', ...data })),
        update: jest.fn(async ({ data }: any) => ({ id: 'dom-1', ...data })),
        delete: jest.fn().mockResolvedValue({}),
      },
      ...overrides.prisma,
    } as any;
    return {
      svc: new DomainsService(prisma, proxy, undefined, overrides.billing),
      proxy,
      prisma,
    };
  };

  it('rejects platform-subdomain hijack, wildcards, IPs and malformed domains', async () => {
    process.env.BASE_DOMAIN = 'semay.et';
    const { svc, prisma } = makeSvc();
    for (const hostile of [
      'victim.semay.et', // another tenant's platform subdomain
      'semay.et',
      'anything.semay.app',
      '*.myshop.com',
      '203.0.113.10',
      'bad_domain.com',
      'a..myshop.com',
      '-bad.myshop.com',
      'app.myshop.com:8443',
      'app.myshop.com/admin',
      'user@app.myshop.com',
      'app.myshop.com{http.request.uri}',
      'localhost',
    ]) {
      await expect(
        svc.addDomain('u1', 'proj-1', hostile, 'org-1'),
      ).rejects.toThrow(BadRequestException);
    }
    expect(prisma.customDomain.create).not.toHaveBeenCalled();
  });

  it('gates domain creation on billing quota + Spend Guard when billing is wired', async () => {
    const billing = {
      assertCanAddDomain: jest
        .fn()
        .mockRejectedValue(new Error('SPEND_CAP_EXCEEDED')),
    } as any;
    const { svc, prisma } = makeSvc({ billing });
    await expect(
      svc.addDomain('u1', 'proj-1', 'app.myshop.com', 'org-1'),
    ).rejects.toThrow('SPEND_CAP_EXCEEDED');
    expect(billing.assertCanAddDomain).toHaveBeenCalledWith('u1', 'org-1');
    expect(prisma.customDomain.create).not.toHaveBeenCalled();
  });

  it('does not auto-verify local domains in production', async () => {
    process.env.NODE_ENV = 'production';
    const { svc } = makeSvc({
      prisma: {
        customDomain: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dom-local',
            projectId: 'proj-1',
            domain: 'app.localhost',
            verified: false,
            verificationToken: 'semay-verify=tok',
            redirectTo: null,
            project: { id: 'proj-1', name: 'shop', deployments: [] },
          }),
        },
      },
    });
    await expect(svc.verifyDomain('u1', 'dom-local', 'org-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('unverifies and unroutes a domain whose DNS proof disappears', async () => {
    const { svc, proxy, prisma } = makeSvc();
    jest
      .spyOn(dns.promises, 'resolveCname')
      .mockResolvedValue(['elsewhere.example.com']);
    jest.spyOn(dns.promises, 'resolveTxt').mockResolvedValue([]);
    await expect(svc.verifyDomain('u1', 'dom-1', 'org-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(proxy.removeRoute).toHaveBeenCalledWith('app.myshop.com');
    expect(prisma.customDomain.update).toHaveBeenCalledWith({
      where: { id: 'dom-1' },
      data: { verified: false, sslStatus: 'PENDING' },
    });
  });

  it('rejects redirect placeholder injection, userinfo, platform and IP targets', async () => {
    process.env.BASE_DOMAIN = 'semay.et';
    const { svc, proxy } = makeSvc();
    for (const hostile of [
      'https://evil.example.com/{http.request.header.Authorization}',
      'https://user:pass@evil.example.com/',
      'https://victim.semay.et/',
      'https://203.0.113.10/',
      'https://evil.example.com:8443/',
      'javascript:alert(1)',
    ]) {
      await expect(
        svc.setRedirect('u1', 'dom-1', hostile, 301, 'org-1'),
      ).rejects.toThrow(BadRequestException);
    }
    expect(proxy.registerRedirect).not.toHaveBeenCalled();
  });

  it('proxy validates hostnames/ports and route ids cannot collide', async () => {
    expect(isValidHostname('app.myshop.com')).toBe(true);
    expect(isValidHostname('*.myshop.com')).toBe(false);
    expect(isValidHostname('a_b.com')).toBe(false);
    expect(isValidHostname('203.0.113.1')).toBe(false);
    expect(isValidHostname('evil.com{http.request.uri}')).toBe(false);

    const proxy = new ProxyService();
    await expect(proxy.registerRoute('bad_host!', 4000)).resolves.toBe(false);
    await expect(
      proxy.registerRedirect(
        'app.myshop.com',
        'https://x.com/{http.request.uri}',
      ),
    ).resolves.toBe(false);
    const idA = (proxy as any).routeIdFor('a.b.com');
    const idB = (proxy as any).routeIdFor('a-b.com');
    expect(idA).not.toBe(idB);
    expect(proxy.getSubdomainHost('---')).toBe('app.localhost');
    expect(proxy.getSubdomainHost('My Shop!')).toBe('my-shop.localhost');
  });
});
