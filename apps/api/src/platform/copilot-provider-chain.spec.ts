import { PlatformService } from './platform.service';
import {
  CopilotChainError,
  generateCopilotContent,
  parseCopilotProviderOrder,
} from './ai-provider-chain.util';

/**
 * Copilot AI provider chain (Gemini -> Groq -> OpenRouter -> Cloudflare ->
 * Claude -> OpenAI): fallback on
 * provider failure, cheap-model allowlist, quota/daily-cap bounds, honest
 * heuristic degradation, and usage logging that never double-charges.
 * All provider traffic is mocked fetch — no real keys.
 */
describe('Copilot provider chain (free first, then paid)', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  const AI_ENV = [
    'GEMINI_API_KEY',
    'GOOGLE_AI_API_KEY',
    'GEMINI_MODEL',
    'GEMINI_BASE_URL',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_MODEL',
    'ANTHROPIC_BASE_URL',
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'OPENAI_BASE_URL',
    'GROQ_API_KEY',
    'GROQ_MODEL',
    'GROQ_BASE_URL',
    'OPENROUTER_API_KEY',
    'OPENROUTER_MODEL',
    'OPENROUTER_BASE_URL',
    'CLOUDFLARE_ACCOUNT_ID',
    'CLOUDFLARE_API_TOKEN',
    'CLOUDFLARE_API_KEY',
    'CLOUDFLARE_AI_MODEL',
    'COPILOT_AI_PROVIDERS',
    'COPILOT_ENABLED',
    'MODEL_ROUTER_ENABLED',
    'MODEL_ROUTER_DAILY_USD_CAP',
  ];

  function makeService(overrides: any = {}) {
    const prisma: any = {
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'proj-1', name: 'shop-api', displayName: 'Shop API',
            appType: 'BACKEND', framework: 'nestjs', branch: 'main',
            runtimeVersion: 'node:20', repositoryUrl: null, status: 'RUNNING',
            organizationId: 'org-1', domains: [], firewallConfig: null,
          },
        ]),
      },
      deployment: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'dep-1', projectId: 'proj-1', status: 'FAILED', branch: 'main',
            environment: 'PRODUCTION', failureReason: 'TS2322 type mismatch',
            createdAt: new Date(),
            project: { name: 'shop-api', displayName: 'Shop API' },
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({
          id: 'dep-1', status: 'FAILED', failureReason: 'TS2322 type mismatch',
          buildLogs: 'src/app.ts(10,2): error TS2322',
          project: {
            id: 'proj-1', name: 'Shop API', framework: 'nestjs', branch: 'main',
            buildCommand: null, startCommand: null, organizationId: 'org-1',
          },
        }),
      },
      databaseInstance: { findMany: jest.fn().mockResolvedValue([]) },
      storageBucket: { findMany: jest.fn().mockResolvedValue([]) },
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          name: 'Tsedenia Workspace', monthlySpendCapEtb: 2500,
          spendGuardAutoPause: true,
        }),
      },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          planId: 'pro', status: 'ACTIVE',
          currentPeriodEnd: new Date(Date.now() + 40 * 24 * 3600_000),
          plan: { name: 'Pro', priceEtb: 1800 },
        }),
      },
      paymentTransaction: { findMany: jest.fn().mockResolvedValue([]) },
      copilotMessage: {
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      modelRouterLog: {
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _sum: { costUsd: 0 } }),
        create: jest.fn().mockResolvedValue({}),
      },
      ...overrides,
    };
    return { svc: new PlatformService(prisma, {} as any), prisma };
  }

  const ok = (body: any) => ({ ok: true, status: 200, json: async () => body });
  const fail = (status = 500, message = 'provider exploded') => ({
    ok: false,
    status,
    statusText: 'Error',
    json: async () => ({ error: { message } }),
  });
  const geminiOk = (text: string) =>
    ok({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50, totalTokenCount: 150 },
    });
  const claudeOk = (text: string) =>
    ok({
      content: [{ type: 'text', text }],
      usage: { input_tokens: 100, output_tokens: 50 },
    });
  const openaiOk = (text: string) =>
    ok({
      model: 'gpt-4o-mini',
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    });

  /** Route mocked fetch by provider host. */
  const chatOk = (text: string, model = 'free-model') =>
    ok({
      model,
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    });

  function mockProviders(handlers: {
    gemini?: any;
    groq?: any;
    openrouter?: any;
    cloudflare?: any;
    claude?: any;
    openai?: any;
  }) {
    const calls: Array<{ url: string; init: any }> = [];
    global.fetch = jest.fn(async (url: any, init: any) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.includes('generativelanguage')) return handlers.gemini ?? fail();
      if (u.includes('api.groq.com')) return handlers.groq ?? fail();
      if (u.includes('openrouter.ai')) return handlers.openrouter ?? fail();
      if (u.includes('api.cloudflare.com')) return handlers.cloudflare ?? fail();
      if (u.includes('anthropic')) return handlers.claude ?? fail();
      if (u.includes('api.openai.com')) return handlers.openai ?? fail();
      throw new Error(`unexpected fetch ${u}`);
    }) as any;
    return calls;
  }

  const usageRows = (prisma: any) =>
    prisma.modelRouterLog.create.mock.calls.map((c: any) => c[0].data);

  beforeEach(() => {
    process.env = { ...originalEnv };
    for (const k of AI_ENV) delete process.env[k];
  });
  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('parses provider order with aliases, dedupe, fail-closed unknowns', () => {
    expect(parseCopilotProviderOrder(undefined)).toEqual([
      'google-gemini',
      'groq',
      'openrouter',
      'cloudflare-workers-ai',
      'anthropic-claude',
      'openai',
    ]);
    expect(
      parseCopilotProviderOrder('groq, openrouter, cloudflare, groq, cf'),
    ).toEqual(['groq', 'openrouter', 'cloudflare-workers-ai']);
    expect(parseCopilotProviderOrder('openai, gemini, openai')).toEqual([
      'openai',
      'google-gemini',
    ]);
    expect(parseCopilotProviderOrder('claude')).toEqual(['anthropic-claude']);
    expect(parseCopilotProviderOrder('nonsense')).toEqual([]);
  });

  it('Gemini fails -> Claude answers chat, fallback labelled, quota charged once', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    const calls = mockProviders({
      gemini: fail(500),
      claude: claudeOk('Claude grounded answer.'),
    });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('ai');
    expect(res.text).toContain('Claude grounded answer');
    expect(res.provider).toBe('anthropic-claude');
    expect(res.fallbackUsed).toBe(true);
    expect(res.note).toContain('Anthropic Claude');
    expect(res.note).toContain('fallback');
    expect(calls.map((c) => c.url)).toEqual([
      expect.stringContaining('generativelanguage'),
      expect.stringContaining('anthropic'),
    ]);
    const rows = usageRows(prisma);
    // Failed attempt logged honestly at 0 cost; exactly one answered row.
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'google-gemini', status: 'HTTP 500', costUsd: 0, tokensUsed: 0,
        }),
        expect.objectContaining({
          provider: 'anthropic-claude', status: '200 OK', fallbackUsed: true,
        }),
      ]),
    );
    expect(rows.filter((r: any) => r.status === '200 OK')).toHaveLength(1);
    expect(rows.find((r: any) => r.status === '200 OK').costUsd).toBeGreaterThan(0);
    // Hourly quota counts answered rows only.
    expect(prisma.modelRouterLog.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: '200 OK' }),
      }),
    );
  });

  it('Gemini + Claude fail -> OpenAI answers Deploy Doctor diagnose', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    process.env.OPENAI_API_KEY = 'test-openai-key';
    const calls = mockProviders({
      gemini: fail(503),
      claude: fail(529),
      openai: openaiOk(
        JSON.stringify({
          rootCause: 'TypeScript type mismatch in app.ts',
          suggestedFix: 'Fix the type at app.ts:10 and redeploy',
        }),
      ),
    });
    const { svc, prisma } = makeService();
    const diag = await svc.diagnoseFailure('user-1', 'org-1', 'dep-1');
    expect(diag.provider).toBe('openai');
    expect(diag.fallbackUsed).toBe(true);
    expect(diag.rootCause).toContain('TypeScript');
    expect(diag.note).toContain('OpenAI');
    expect(
      diag.attempts.filter((a: any) => a.status !== 'SKIPPED_NO_KEY'),
    ).toEqual([
      expect.objectContaining({ provider: 'google-gemini', status: 'HTTP 503' }),
      expect.objectContaining({ provider: 'anthropic-claude', status: 'HTTP 529' }),
    ]);
    const openaiCall = calls.find((c) => c.url.includes('api.openai.com'))!;
    expect(JSON.parse(openaiCall.init.body).response_format).toEqual({
      type: 'json_object',
    });
    const rows = usageRows(prisma);
    expect(rows.filter((r: any) => r.status === '200 OK')).toHaveLength(1);
    expect(rows.find((r: any) => r.status === '200 OK')).toMatchObject({
      provider: 'openai',
      fallbackUsed: true,
    });
  });

  it('empty Gemini response falls through to Claude (chain unit)', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    mockProviders({
      gemini: ok({ candidates: [], usageMetadata: {} }),
      claude: claudeOk('second provider answer'),
    });
    const res = await generateCopilotContent({ prompt: 'hi' });
    expect(res.provider).toBe('anthropic-claude');
    expect(res.attempts[0]).toMatchObject({
      provider: 'google-gemini',
      status: 'EMPTY_RESPONSE',
    });
  });

  it('no keys -> honest heuristic for chat and diagnose, no provider call', async () => {
    const calls = mockProviders({});
    const { svc } = makeService();
    const chat = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(chat.kind).toBe('heuristic');
    expect(chat.note).toContain('No AI key');
    const diag = await svc.diagnoseFailure('user-1', 'org-1', 'dep-1');
    expect(diag.provider).toBe('heuristic-fallback');
    expect(diag.note).toContain('No AI key');
    expect(calls).toHaveLength(0);
  });

  it('flagship models are rejected on the Copilot path', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GEMINI_MODEL = 'gemini-2.5-pro';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    process.env.ANTHROPIC_MODEL = 'claude-3-5-sonnet-latest';
    process.env.OPENAI_API_KEY = 'test-openai-key';
    process.env.OPENAI_MODEL = 'gpt-5';
    const calls = mockProviders({
      gemini: geminiOk('should not run'),
      claude: claudeOk('should not run'),
      openai: openaiOk('should not run'),
    });
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.note).toContain('cheap-tier');
    expect(calls).toHaveLength(0);
  });

  it('flagship Gemini is skipped, valid Claude still answers', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GEMINI_MODEL = 'gemini-2.5-pro';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    const calls = mockProviders({ claude: claudeOk('haiku answer') });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.provider).toBe('anthropic-claude');
    expect(res.fallbackUsed).toBe(false); // first usable provider answered
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain('anthropic');
    expect(usageRows(prisma)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: 'google-gemini', status: 'MODEL_NOT_ALLOWED', costUsd: 0,
        }),
      ]),
    );
  });

  it('hourly quota and daily cap still block the whole chain', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    process.env.OPENAI_API_KEY = 'test-openai-key';
    const calls = mockProviders({ gemini: geminiOk('should not run') });

    const quota = makeService();
    quota.prisma.modelRouterLog.count.mockResolvedValue(500); // pro limit
    const resQuota = await quota.svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(resQuota.kind).toBe('heuristic');
    expect(resQuota.note).toContain('hourly quota');

    const capped = makeService();
    capped.prisma.modelRouterLog.aggregate.mockResolvedValue({
      _sum: { costUsd: 5 },
    }); // default daily cap $5
    const diag = await capped.svc.diagnoseFailure('user-1', 'org-1', 'dep-1');
    expect(diag.provider).toBe('heuristic-fallback');
    expect(diag.note).toContain('daily AI usage cap');
    expect(calls).toHaveLength(0);
  });

  it('COPILOT_AI_PROVIDERS reorders the chain', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.OPENAI_API_KEY = 'test-openai-key';
    process.env.COPILOT_AI_PROVIDERS = 'openai,gemini';
    const calls = mockProviders({ openai: openaiOk('openai first') });
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.provider).toBe('openai');
    expect(res.fallbackUsed).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('all providers fail -> heuristic, attempts logged, keys never echoed', async () => {
    process.env.GEMINI_API_KEY = 'AIzaSyDUMMYKEYDUMMYKEYDUMMYKEY1234';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-dummykeydummykeydummy';
    mockProviders({
      gemini: fail(401, 'API key AIzaSyDUMMYKEYDUMMYKEYDUMMYKEY1234 invalid'),
      claude: fail(401, 'key sk-ant-dummykeydummykeydummy invalid'),
    });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.note).toContain('All configured AI providers failed');
    expect(JSON.stringify(res)).not.toContain('AIzaSyDUMMY');
    expect(JSON.stringify(res)).not.toContain('sk-ant-dummy');
    const rows = usageRows(prisma);
    expect(rows.filter((r: any) => r.status === '200 OK')).toHaveLength(0);
    expect(rows).toHaveLength(2);

    // Attempt error text itself is secret-safe.
    await expect(generateCopilotContent({ prompt: 'hi' })).rejects.toBeInstanceOf(
      CopilotChainError,
    );
    try {
      await generateCopilotContent({ prompt: 'hi' });
    } catch (err: any) {
      expect(JSON.stringify(err.attempts)).not.toContain('AIzaSyDUMMY');
      expect(JSON.stringify(err.attempts)).not.toContain('sk-ant-dummy');
    }
  });

  it('Gemini fails -> Groq answers chat at 0 cost, quota charged once', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'gsk_testgroqkeytestgroqkey';
    const calls = mockProviders({
      gemini: fail(429),
      groq: chatOk('Groq grounded answer.', 'openai/gpt-oss-20b'),
    });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('ai');
    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(true);
    expect(res.note).toContain('Groq');
    expect(calls.map((c) => c.url)).toEqual([
      expect.stringContaining('generativelanguage'),
      'https://api.groq.com/openai/v1/chat/completions',
    ]);
    expect(JSON.parse(calls[1].init.body).model).toBe('openai/gpt-oss-20b');
    const rows = usageRows(prisma);
    expect(rows.filter((r: any) => r.status === '200 OK')).toHaveLength(1);
    expect(rows.find((r: any) => r.status === '200 OK')).toMatchObject({
      provider: 'groq',
      costUsd: 0,
    });
  });

  it('Groq fails -> OpenRouter free model answers diagnose, headers sent', async () => {
    process.env.GROQ_API_KEY = 'gsk_testgroqkeytestgroqkey';
    process.env.OPENROUTER_API_KEY = 'sk-or-testopenrouterkey';
    const calls = mockProviders({
      groq: fail(429),
      openrouter: chatOk(
        JSON.stringify({
          rootCause: 'TypeScript type mismatch in app.ts',
          suggestedFix: 'Fix the type at app.ts:10 and redeploy',
        }),
        'some/model:free',
      ),
    });
    const { svc } = makeService();
    const diag = await svc.diagnoseFailure('user-1', 'org-1', 'dep-1');
    expect(diag.provider).toBe('openrouter');
    expect(diag.rootCause).toContain('TypeScript');
    const orCall = calls.find((c) => c.url.includes('openrouter.ai'))!;
    expect(orCall.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(JSON.parse(orCall.init.body).model).toBe('openrouter/free');
    expect(orCall.init.headers['X-Title']).toBe('Semay Copilot');
    expect(orCall.init.headers['HTTP-Referer']).toBeTruthy();
  });

  it('OpenRouter paid model is rejected; Groq non-free model too', async () => {
    process.env.OPENROUTER_API_KEY = 'sk-or-testopenrouterkey';
    process.env.OPENROUTER_MODEL = 'openai/gpt-5';
    process.env.GROQ_API_KEY = 'gsk_testgroqkeytestgroqkey';
    process.env.GROQ_MODEL = 'some-paid-model';
    const calls = mockProviders({
      groq: chatOk('should not run'),
      openrouter: chatOk('should not run'),
    });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.kind).toBe('heuristic');
    expect(res.note).toContain('cheap-tier');
    expect(calls).toHaveLength(0);
    // No usable provider -> blocked before the chain, nothing logged/charged.
    expect(usageRows(prisma)).toHaveLength(0);
  });

  it('Cloudflare: missing account id skipped, bad account id rejected, valid answers', async () => {
    process.env.CLOUDFLARE_API_TOKEN = 'test-cloudflare-token';
    const calls = mockProviders({
      cloudflare: chatOk('Cloudflare answer.', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
    });
    const { svc } = makeService();

    // Token but no account ID -> not configured, no call.
    const missing = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(missing.kind).toBe('heuristic');
    expect(missing.note).toContain('No AI key');
    expect(calls).toHaveLength(0);

    // Path-injection account ID -> rejected before any URL is built.
    process.env.CLOUDFLARE_ACCOUNT_ID = '../../evil';
    const bad = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(bad.kind).toBe('heuristic');
    expect(calls).toHaveLength(0);
    await expect(generateCopilotContent({ prompt: 'hi' })).rejects.toMatchObject({
      attempts: expect.arrayContaining([
        expect.objectContaining({
          provider: 'cloudflare-workers-ai',
          status: 'INVALID_CONFIG',
        }),
      ]),
    });

    // Valid account ID -> answers on the account-scoped endpoint.
    process.env.CLOUDFLARE_ACCOUNT_ID = 'a'.repeat(32);
    const good = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(good.kind).toBe('ai');
    expect(good.provider).toBe('cloudflare-workers-ai');
    expect(good.note).toContain('Cloudflare Workers AI');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/v1/chat/completions`,
    );
    expect(JSON.parse(calls[0].init.body).model).toBe(
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    );
  });

  it('all free providers fail -> Claude answers; free keys never echoed', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'gsk_DUMMYGROQKEYDUMMYGROQKEY';
    process.env.OPENROUTER_API_KEY = 'sk-or-DUMMYORKEYDUMMYORKEY';
    process.env.CLOUDFLARE_ACCOUNT_ID = 'b'.repeat(32);
    process.env.CLOUDFLARE_API_TOKEN = 'dummy-cloudflare-token-value';
    process.env.ANTHROPIC_API_KEY = 'test-claude-key';
    const calls = mockProviders({
      gemini: fail(429),
      groq: fail(401, 'key gsk_DUMMYGROQKEYDUMMYGROQKEY invalid'),
      openrouter: fail(401, 'key sk-or-DUMMYORKEYDUMMYORKEY invalid'),
      cloudflare: fail(403, 'token dummy-cloudflare-token-value invalid'),
      claude: claudeOk('Claude after free chain.'),
    });
    const { svc, prisma } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.provider).toBe('anthropic-claude');
    expect(res.fallbackUsed).toBe(true);
    expect(calls).toHaveLength(5);
    expect(JSON.stringify(res)).not.toContain('gsk_DUMMY');
    expect(JSON.stringify(res)).not.toContain('sk-or-DUMMY');
    const rows = usageRows(prisma);
    expect(rows.filter((r: any) => r.status === '200 OK')).toHaveLength(1);
    expect(rows).toHaveLength(5);
    expect(JSON.stringify(rows)).not.toContain('dummy-cloudflare');
  });

  it('COPILOT_AI_PROVIDERS accepts new names and reorders', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GROQ_API_KEY = 'gsk_testgroqkeytestgroqkey';
    process.env.COPILOT_AI_PROVIDERS = 'groq,gemini';
    const calls = mockProviders({ groq: chatOk('groq first') });
    const { svc } = makeService();
    const res = await svc.chatCopilot('user-1', 'org-1', 'OWNER', {
      message: 'Explain quantum computing',
    });
    expect(res.provider).toBe('groq');
    expect(res.fallbackUsed).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
