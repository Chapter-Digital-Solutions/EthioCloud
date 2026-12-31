import { AdminService } from './admin.service';
import { AdminGuard } from './admin.guard';
import { McpService } from '../platform/mcp.service';
import { OpsService } from '../common/ops/ops.service';
import { ApiKeysService } from '../auth/api-keys/api-keys.service';

describe('admin guard', () => {
  const guard = new AdminGuard();
  const ctx = (user: any) => ({ switchToHttp: () => ({ getRequest: () => ({ user }) }) }) as any;
  it('rejects non-admins and API keys, allows SUPER_ADMIN', () => {
    expect(() => guard.canActivate(ctx({ role: 'USER' }))).toThrow();
    expect(() => guard.canActivate(ctx({ role: 'SUPER_ADMIN', apiKeyId: 'k1' }))).toThrow();
    expect(guard.canActivate(ctx({ role: 'SUPER_ADMIN' }))).toBe(true);
  });
});

describe('admin ops', () => {
  function makePrisma() {
    const org: any = { id: 'org1', name: 'Acme', ownerId: 'u1', creditBalanceEtb: 0, suspendedAt: null };
    return {
      org,
      organization: {
        findUnique: jest.fn(async () => org),
        update: jest.fn(async ({ data }: any) => {
          if (data.creditBalanceEtb?.increment) org.creditBalanceEtb += data.creditBalanceEtb.increment;
          if ('suspendedAt' in data) { org.suspendedAt = data.suspendedAt; org.suspendReason = data.suspendReason; }
          return { ...org };
        }),
        count: jest.fn(async () => 1),
        findMany: jest.fn(async () => [org]),
      },
      plan: { findUnique: jest.fn(async () => ({ id: 'pro', priceEtb: 1800 })) },
      subscription: { upsert: jest.fn(async ({ create }: any) => create) },
      abuseFlag: {
        findUnique: jest.fn(async () => ({ id: 'f1', kind: 'REPORT', projectId: null })),
        update: jest.fn(async ({ data }: any) => ({ id: 'f1', ...data })),
        findMany: jest.fn(async () => []), count: jest.fn(async () => 0),
      },
      abuseReport: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      errorEvent: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      emailDelivery: { findMany: jest.fn(async () => []), count: jest.fn(async () => 0) },
      deployment: { count: jest.fn(async () => 0) },
      modelRouterLog: { aggregate: jest.fn(async () => ({ _sum: { costUsd: 0.5 }, _count: 3 })) },
    } as any;
  }

  it('suspends org with reason, requires reason, unsuspends', async () => {
    const prisma = makePrisma();
    const svc = new AdminService(prisma);
    await expect(svc.setOrganizationSuspended('a', 'a@x', 'org1', true)).rejects.toThrow(/reason/i);
    const s = await svc.setOrganizationSuspended('a', 'a@x', 'org1', true, 'spam');
    expect(s.suspendedAt).toBeTruthy();
    const u = await svc.setOrganizationSuspended('a', 'a@x', 'org1', false);
    expect(u.suspendedAt).toBeNull();
  });

  it('grants credit and overrides plan with audit reason required', async () => {
    const prisma = makePrisma();
    const svc = new AdminService(prisma);
    await expect(svc.grantOrganizationCredit('a', 'a@x', 'org1', 500)).rejects.toThrow(/reason/i);
    const c = await svc.grantOrganizationCredit('a', 'a@x', 'org1', 500, 'goodwill');
    expect(c.creditBalanceEtb).toBe(500);
    const sub: any = await svc.overrideOrganizationPlan('a', 'a@x', 'org1', 'pro', 30, 'beta');
    expect(sub.planId).toBe('pro');
    expect(sub.provider).toBe('ADMIN_OVERRIDE');
  });

  it('dismisses abuse flag', async () => {
    const svc = new AdminService(makePrisma());
    const r: any = await svc.reviewAbuseFlag('a', 'a@x', 'f1', 'DISMISS', 'false positive');
    expect(r.status).toBe('DISMISSED');
  });
});

describe('mcp', () => {
  const rawKey = 'semay_testkey123';
  function makeService(scopes: string[]) {
    const prisma: any = {
      apiKey: { findUnique: jest.fn(async () => ({
        id: 'k1', organizationId: 'org1', createdByUserId: 'u1', scopes, revokedAt: null, expiresAt: null,
        createdBy: { id: 'u1', email: 'u@x', status: 'ACTIVE' },
      })) },
      project: { findMany: jest.fn(async () => [{ id: 'p1', name: 'shop', status: 'ACTIVE' }]),
                 findFirst: jest.fn(async () => ({ id: 'p1', name: 'shop' })) },
      deployment: { findMany: jest.fn(async () => []),
                    findFirst: jest.fn(async () => ({ id: 'd1', status: 'FAILED', buildLogs: 'token=secret123 boom' })) },
      organization: { findUnique: jest.fn(async () => ({ name: 'Acme', monthlySpendCapEtb: 2500, spendGuardAutoPause: true, creditBalanceEtb: 100, suspendedAt: null })) },
      subscription: { findUnique: jest.fn(async () => ({ planId: 'starter', status: 'ACTIVE', currentPeriodEnd: null })) },
    };
    return new McpService(prisma, undefined, undefined);
  }

  it('lists tools and calls list_projects with read scope', async () => {
    const svc = makeService(['projects:read']);
    const list: any = await svc.handle(`Bearer ${rawKey}`, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    expect(list.result.tools.map((t: any) => t.name)).toContain('list_projects');
    const call: any = await svc.handle(`Bearer ${rawKey}`, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_projects', arguments: {} } });
    expect(call.result.content[0].text).toContain('shop');
  });

  it('rejects redeploy without deploy scope and redacts logs', async () => {
    const svc = makeService(['projects:read']);
    const denied: any = await svc.handle(`Bearer ${rawKey}`, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'trigger_redeploy', arguments: { projectId: 'p1' } } });
    expect(denied.error.message).toMatch(/scope/);
    const logs: any = await svc.handle(`Bearer ${rawKey}`, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'view_logs', arguments: { deploymentId: 'd1' } } });
    expect(logs.result.content[0].text).not.toContain('secret123');
  });

  it('hashKey is sha256 hex', () => {
    expect(ApiKeysService.hashKey(rawKey)).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe('ops error grouping', () => {
  it('groups by fingerprint and sanitizes', async () => {
    const store = new Map<string, any>();
    const prisma: any = {
      errorEvent: {
        findUnique: jest.fn(async ({ where }: any) => store.get(where.fingerprint) || null),
        create: jest.fn(async ({ data }: any) => { store.set(data.fingerprint, { ...data, count: 1 }); return data; }),
        update: jest.fn(async ({ where, data }: any) => {
          const e = store.get(where.fingerprint); e.count += 1; return e;
        }),
        aggregate: jest.fn(async () => ({ _sum: { count: 0 } })),
      },
    };
    const ops = new OpsService(prisma);
    await ops.recordError(new Error('boom password=hunter2'), '/api/v1/x', 500);
    await ops.recordError(new Error('boom password=hunter2'), '/api/v1/x', 500);
    expect(store.size).toBe(1);
    const [event] = [...store.values()];
    expect(event.count).toBe(2);
    expect(event.message).not.toContain('hunter2');
  });

  it('report abuse validates input', async () => {
    const ops = new OpsService({} as any);
    await expect(ops.reportAbuse({ target: '', description: 'short' })).rejects.toThrow();
  });
});
