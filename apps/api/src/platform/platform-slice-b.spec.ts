import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  capFindingTitle,
  scanProjectConfig,
  scanRepoTreeConfig,
  scanRepoTreeForSecrets,
} from './security-scan.service';
import { PublicTogglesController } from './public-toggles.controller';
import {
  estimateGeminiCostUsd,
  generateGeminiContent,
  MAX_PROVIDER_PROMPT_CHARS,
} from './gemini-client.util';

/** Slice B (Observe & Security): Security Center / Toggles / Copilot. */
describe('Slice B: security scan real checks', () => {
  function tmpRepo(files: Record<string, string>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-slice-b-'));
    for (const [name, content] of Object.entries(files)) {
      const full = path.join(dir, name);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    }
    return dir;
  }

  it('flags committed .env and token formats without leaking values', () => {
    const secret = 'ghp_' + 'A'.repeat(36);
    const dir = tmpRepo({
      '.env': 'DATABASE_URL=postgres://x',
      '.env.example': 'DATABASE_URL=',
      'src/config.ts': `export const t = "${secret}";`,
    });
    try {
      const findings = scanRepoTreeForSecrets(dir);
      expect(findings.map((f) => f.severity).sort()).toEqual([
        'CRITICAL',
        'HIGH',
      ]);
      const text = JSON.stringify(findings);
      expect(text).toContain('.env');
      expect(text).toContain('src/config.ts');
      expect(text).not.toContain(secret);
      expect(text).not.toContain('postgres://x');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes a clean tree and labels the scan as pattern-only', () => {
    const dir = tmpRepo({ 'src/index.ts': 'export const x = 1;' });
    try {
      const [f] = scanRepoTreeForSecrets(dir);
      expect(f.severity).toBe('PASS');
      expect(f.recommendation).toContain('cannot prove');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('flags root Dockerfile and missing lockfile, passes non-root', () => {
    const root = tmpRepo({
      Dockerfile: 'FROM node:20\nCMD ["node","x.js"]\n',
      'package.json': '{}',
    });
    const ok = tmpRepo({
      Dockerfile: 'FROM node:20\nUSER node\nCMD ["node","x.js"]\n',
      'package.json': '{}',
      'package-lock.json': '{}',
    });
    try {
      const bad = scanRepoTreeConfig(root);
      expect(bad.map((f) => f.title).join(' ')).toContain('runs as root');
      expect(bad.map((f) => f.title).join(' ')).toContain('lockfile');
      const good = scanRepoTreeConfig(ok);
      expect(good).toHaveLength(1);
      expect(good[0].severity).toBe('PASS');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
      fs.rmSync(ok, { recursive: true, force: true });
    }
  });

  it('config checks: TLS failed is HIGH, stored-only rate limit flagged honestly', () => {
    const findings = scanProjectConfig({
      domains: [
        { domain: 'shop.example.et', verified: true, sslStatus: 'FAILED' },
        { domain: 'ok.example.et', verified: true, sslStatus: 'SECURED' },
      ],
      firewallConfig: { enabled: true, ddosProtection: false, rateLimitRpm: 10000 },
    });
    expect(findings.find((f) => f.severity === 'HIGH')?.title).toContain(
      'shop.example.et',
    );
    // TLS-failed HIGH + stored-only rate-limit honesty finding. DDoS off
    // is NOT a finding: the toggle enforces nothing either way.
    expect(findings).toHaveLength(2);
    expect(
      scanProjectConfig({
        domains: [{ domain: 'ok.example.et', verified: true, sslStatus: 'SECURED' }],
        firewallConfig: { enabled: true, ddosProtection: false, rateLimitRpm: 120 },
      }),
    ).toEqual([]);
  });

  it('caps finding titles at the 200-char DB column', () => {
    expect(capFindingTitle('x'.repeat(500))).toHaveLength(200);
  });
});

describe('Slice B: public toggles delivery', () => {
  function mockRes() {
    const res: any = {
      headers: {} as Record<string, string>,
      statusCode: 0,
      body: undefined,
      setHeader(k: string, v: string) {
        this.headers[k] = v;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(body: unknown) {
        this.body = body;
        return this;
      },
      send() {
        return this;
      },
    };
    return res;
  }

  it('strips project name / identifier echo, sets 5s private cache + ETag, 304s', async () => {
    const platform: any = {
      evaluatePublicToggles: jest.fn().mockResolvedValue({
        projectId: 'proj-1234',
        projectName: 'secret-roadmap-app',
        identifier: 'vip@example.com',
        toggles: { 'new-checkout': true },
      }),
    };
    const ctl = new PublicTogglesController(platform);
    const res = mockRes();
    await ctl.evaluate(
      { ip: '1.2.3.4', headers: {} },
      res,
      'proj-1234',
      'vip@example.com',
    );
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({ toggles: { 'new-checkout': true } }),
    );
    expect(JSON.stringify(res.body)).not.toContain('secret-roadmap-app');
    expect(JSON.stringify(res.body)).not.toContain('vip@example.com');
    expect(res.headers['Cache-Control']).toBe('private, max-age=5');
    expect(res.headers.ETag).toBeTruthy();

    const res2 = mockRes();
    await ctl.evaluate(
      { ip: '1.2.3.4', headers: { 'if-none-match': res.headers.ETag } },
      res2,
      'proj-1234',
      'vip@example.com',
    );
    expect(res2.statusCode).toBe(304);
  });

  it('prefers x-toggle-identifier header and rejects malformed projectId', async () => {
    const platform: any = {
      evaluatePublicToggles: jest
        .fn()
        .mockResolvedValue({ projectId: 'proj-1234', toggles: {} }),
    };
    const ctl = new PublicTogglesController(platform);
    await ctl.evaluate(
      { ip: '1.2.3.4', headers: { 'x-toggle-identifier': 'user-9' } },
      mockRes(),
      'proj-1234',
      'query@example.com',
    );
    expect(platform.evaluatePublicToggles).toHaveBeenCalledWith(
      'proj-1234',
      'user-9',
      '1.2.3.4',
    );
    await expect(
      ctl.evaluate({ headers: {} }, mockRes(), '../etc', undefined),
    ).rejects.toThrow('Invalid projectId');
    expect(platform.evaluatePublicToggles).toHaveBeenCalledTimes(1);
  });
});

describe('Slice B: copilot provider client bounds', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  beforeEach(() => {
    process.env = { ...originalEnv, GEMINI_API_KEY: 'test-key' };
  });
  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('rejects oversized prompts before any provider call (Semay pays)', async () => {
    global.fetch = jest.fn() as any;
    await expect(
      generateGeminiContent({ prompt: 'x'.repeat(MAX_PROVIDER_PROMPT_CHARS + 1) }),
    ).rejects.toMatchObject({ providerStatus: 'PROMPT_TOO_LARGE' });
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('redacts secret-shaped upstream error text shown to users', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      json: async () => ({
        error: { message: 'API key not valid: AIza' + 'B'.repeat(35) },
      }),
    }) as any;
    const err: any = await generateGeminiContent({ prompt: 'hi' }).catch(
      (e) => e,
    );
    expect(err.message).not.toContain('AIza' + 'B'.repeat(35));
  });

  it('flash cost estimate matches the Model Router price table', () => {
    // 1M in + 1M out at 0.3 / 2.5 USD per million.
    expect(estimateGeminiCostUsd('gemini-2.5-flash', 1_000_000, 1_000_000)).toBe(
      2.8,
    );
  });
});
