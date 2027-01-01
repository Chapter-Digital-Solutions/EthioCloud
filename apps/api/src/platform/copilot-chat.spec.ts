import { BadRequestException } from '@nestjs/common';
import { PlatformService } from './platform.service';
import { detectCopilotIntent } from './copilot-chat.util';

/**
 * Grounded Copilot chat: answers come from workspace data only, history is
 * per-user/per-workspace, VIEWERs never get logs/secrets, AI bounds hold,
 * and without an AI key the chat degrades honestly instead of faking AI.
 */
describe('Copilot chat (grounded, Deploy Doctor inside)', () => {
  const originalEnv = process.env;
  let store: any[];

  function makeService(overrides: any = {}) {
    store = [];
    let seq = 0;
    const prisma: any = {
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'proj-1', name: 'shop-api', displayName: 'Shop API',
            appType: 'BACKEND', framework: 'nestjs', branch: 'main',
            runtimeVersion: 'node:20', repositoryUrl: null, status: 'RUNNING',
            organizationId: 'org-1',
            domains: [{ domain: 'shop.example.et', verified: true, sslStatus: 'SECURED' }],
            firewallConfig: null,
          },
        ]),
      },
      deployment: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'dep-1', projectId: 'proj-1', status: 'FAILED', branch: 'main',
            environment: 'PRODUCTION',
            failureReason: 'DATABASE_URL connection refused password=hunter2secret',
            createdAt: new Date(),
            project: { name: 'shop-api', displayName: 'Shop API' },
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'dep-1', status: 'FAILED',
          failureReason: 'DATABASE_URL connection refused',
          buildLogs: 'Error: DATABASE_URL=postgres://u:hunter2secret@db:5432/x ECONNREFUSED',
          project: {
            id: 'proj-1', name: 'Shop API', framework: 'nestjs', branch: 'main',
            buildCommand: null, startCommand: null, organizationId: 'org-1',
          },
        }),
      },
      databaseInstance: {
        findMany: jest.fn().mockResolvedValue([
          { name: 'shop-db', type: 'POSTGRES', status: 'ACTIVE' },
        ]),
      },
      storageBucket: {
        findMany: jest.fn().mockResolvedValue([
          { name: 'uploads', tier: 'STARTER_1GB', usedMb: 12, sizeMb: 1024, isPublic: false },
        ]),
      },
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          name: 'Tsedenia Workspace', monthlySpendCapEtb: 2500, spendGuardAutoPause: true,
        }),
      },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          planId: 'pro', status: 'ACTIVE',
          currentPeriodEnd: new Date(Date.now() + 40 * 24 * 3600_000),
          plan: { name: 'Pro', priceEtb: 1800 },
        }),
      },
      paymentTransaction: {
        findMany: jest.fn().mockResolvedValue([
          { amountEtb: 1800, verifiedAt: new Date(), createdAt: new Date() },
        ]),
      },
      copilotMessage: {
        createMany: jest.fn(async ({ data }: any) => {
          for (const row of data) {
            store.push({ id: `msg-${++seq}`, createdAt: new Date(Date.now() + seq), ...row });
          }
          return { count: data.length };
        }),
        findMany: jest.fn(async ({ where, take, skip }: any) => {
          let rows = store.filter(
            (r) =>
              r.userId === where.userId &&
              (r.organizationId ?? null) === (where.organizationId ?? null),
          );
          rows = [...rows].sort((a, b) => +b.createdAt - +a.createdAt);
          if (skip) rows = rows.slice(skip);
          if (take) rows = rows.slice(0, take);
          return rows;
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          const before = store.length;
          store = store.filter((r) => {
            if (where.id?.in) return !where.id.in.includes(r.id);
            const matchUser =
              r.userId === where.userId &&
              (r.organizationId ?? null) === (where.organizationId ?? null);
            if (!matchUser) return true;
            if (where.createdAt?.lt) return !(r.createdAt < where.createdAt.lt);
            return false;
          });
          return { count: before - store.length };
        }),
      },
      modelRouterLog: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _sum: { costUsd: 0 } }),
        create: jest.fn().mockResolvedValue({}),
      },
      ...overrides,
    };
    const svc = new PlatformService(prisma, {} as any);
    return { svc, prisma };
  }

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;
    delete process.env.COPILOT_ENABLED;
    delete process.env.MODEL_ROUTER_ENABLED;
  });
  afterAll(() => {
    process.env = originalEnv;
  });

  it('routes intents from English keywords', () => {
    expect(detectCopilotIntent('How much will I pay this month?')).toBe('billing');
    expect(detectCopilotIntent('Why did my deploy fail?')).toBe('diagnose');
    expect(detectCopilotIntent('How do I connect my database?')).toBe('database');
    expect(detectCopilotIntent('Where are my storage buckets?')).toBe('storage');
    expect(detectCopilotIntent('How do I add a custom domain with SSL?')).toBe('domain');
    expect(detectCopilotIntent('How do I deploy a backend API?')).toBe('deploy-how');
    expect(detectCopilotIntent('I need to contact support')).toBe('support');
    expect(detectCopilotIntent('Show my projects')).toBe('projects');
    expect(detectCopilotIntent('hello there')).toBe('general');
  });

  it('answers billing from real plan + Spend Guard data, with sources', async () => {
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'How much will I pay this month?',
    });
    expect(res.kind).toBe('data');
    expect(res.text).toContain('Pro');
    expect(res.text).toContain('1,800 ETB');
    expect(res.text).toContain('2,500 ETB');
    expect(res.text).toContain('700 ETB'); // remaining: 2500 - 1800 paid
    expect(res.sources[0].href).toBe('/billing');
  });

  it('answers support in English with a Help Desk link', async () => {
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'I need to contact a human in support',
    });
    expect(res.language).toBe('en');
    expect(res.text).toContain('Help Desk');
    expect(res.sources[0].href).toBe('/support');
    expect(res.actions[0].label).toBe('Open Help Desk');
  });

  it('database answer lists real databases and never secrets', async () => {
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'How do I connect my database?',
    });
    expect(res.text).toContain('shop-db');
    expect(res.text).toContain('DATABASE_URL');
    expect(res.text).not.toContain('hunter2secret');
    const select = prisma.databaseInstance.findMany.mock.calls[0][0].select;
    expect(select.password).toBeUndefined();
    expect(select.connectionString).toBeUndefined();
    // Tenant isolation: scoped to the caller's workspace.
    expect(prisma.databaseInstance.findMany.mock.calls[0][0].where).toEqual({
      organizationId: 'org-1',
    });
  });

  it('diagnose routing runs Deploy Doctor on latest failure, redacted', async () => {
    process.env.COPILOT_ENABLED = 'false';
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'DEVELOPER', {
      message: 'Why did my deploy fail?',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.text).toContain('Deploy Doctor');
    expect(res.text).toContain('Database connection failure');
    expect(res.text).not.toContain('hunter2secret');
    expect(res.actions.some((a: any) => a.type === 'diagnose')).toBe(true);
  });

  it('VIEWER gets no diagnosis, no failure reason, no logs', async () => {
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-2', 'org-1', 'VIEWER', {
      message: 'Why did my deploy fail?',
    });
    expect(res.text).toContain('OWNER/DEVELOPER only');
    expect(res.text).not.toContain('hunter2secret');
    expect(prisma.deployment.findFirst).not.toHaveBeenCalled();
    const select = prisma.deployment.findMany.mock.calls[0][0].select;
    expect(select.failureReason).toBe(false);
  });

  it('general question without AI key degrades honestly, no fake AI', async () => {
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Write me a poem about servers',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.note).toContain('No AI key');
    expect(res.text).toContain('How much will I pay?');
  });

  it('kill switch blocks AI even for general questions', async () => {
    process.env.COPILOT_ENABLED = 'false';
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.note).toContain('disabled');
  });

  it('history is per-user and per-workspace, clear only deletes own', async () => {
    const { svc } = makeService();
    await svc.chatCopilot('user-1', 'org-1', 'OWNER', { message: 'How much will I pay?' });
    await svc.chatCopilot('user-2', 'org-1', 'VIEWER', { message: 'What projects do I have?' });
    await svc.chatCopilot('user-1', 'org-2', 'OWNER', { message: 'What projects do I have?' });

    const mine = await svc.getCopilotHistory('user-1', 'org-1');
    expect(mine.messages).toHaveLength(2);
    expect(mine.messages[0].role).toBe('user');

    const cleared = await svc.clearCopilotHistory('user-1', 'org-1');
    expect(cleared.deleted).toBe(2);
    expect((await svc.getCopilotHistory('user-1', 'org-1')).messages).toHaveLength(0);
    expect((await svc.getCopilotHistory('user-2', 'org-1')).messages).toHaveLength(2);
    expect((await svc.getCopilotHistory('user-1', 'org-2')).messages).toHaveLength(2);
  });

  it('redacts secret-shaped text before storing history', async () => {
    const { svc } = makeService();
    await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'my api key is sk-1234567890abcdefghij what now',
    });
    const hist = await svc.getCopilotHistory('user-1', 'org-1');
    expect(JSON.stringify(hist)).not.toContain('sk-1234567890abcdefghij');
  });

  it('rejects empty and over-long messages', async () => {
    const { svc } = makeService();
    await expect(
      svc.chatCopilot('user-1', 'org-1', 'OWNER', { message: '   ' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.chatCopilot('user-1', 'org-1', 'OWNER', { message: 'x'.repeat(2001) }),
    ).rejects.toThrow(BadRequestException);
  });
});
