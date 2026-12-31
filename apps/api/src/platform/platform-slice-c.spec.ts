import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PlatformService } from './platform.service';
import { parseCron, nextCronRun, isValidCron } from './cron.util';
import {
  computeRootDir,
  mediaCacheRootDir,
  semayBuildsDir,
  dataRootWarnings,
} from './data-roots.util';

describe('cron util (Africa/Addis_Ababa = UTC+3)', () => {
  it('parses fields, steps, ranges, lists and names', () => {
    const c = parseCron('*/15 2-4 * JAN MON-FRI');
    expect([...c.minutes]).toEqual([0, 15, 30, 45]);
    expect([...c.hours]).toEqual([2, 3, 4]);
    expect([...c.months]).toEqual([1]);
    expect([...c.daysOfWeek].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(isValidCron('0 2 * * 7')).toBe(true); // 7 = Sunday
  });

  it('rejects invalid expressions', () => {
    for (const bad of [
      '',
      '* * * *',
      '61 * * * *',
      '* 24 * * *',
      '* * 0 * *',
      '* * * 13 *',
      '* * * * 8',
      '*/0 * * * *',
      'a b c d e',
      '5-2 * * * *',
    ]) {
      expect(isValidCron(bad)).toBe(false);
    }
  });

  it('computes next run in Addis Ababa time', () => {
    // 2026-12-31T20:00Z = 23:00 EAT. Nightly 02:00 EAT = 23:00Z same UTC day.
    const next = nextCronRun('0 2 * * *', new Date('2026-12-31T20:00:00Z'));
    expect(next?.toISOString()).toBe('2026-12-31T23:00:00.000Z');
    // Strictly after: exactly at fire time rolls to tomorrow.
    const after = nextCronRun('0 2 * * *', new Date('2026-12-31T23:00:00Z'));
    expect(after?.toISOString()).toBe('2027-01-01T23:00:00.000Z');
  });

  it('handles weekday, monthly and Feb 29 schedules', () => {
    // 2027-01-01 is a Friday. Sunday 03:00 EAT = Saturday 24:00Z... 03:00-3h = 00:00Z Sunday.
    const sun = nextCronRun('0 3 * * 0', new Date('2027-01-01T00:00:00Z'));
    expect(sun?.toISOString()).toBe('2027-01-03T00:00:00.000Z');
    const monthly = nextCronRun('0 4 1 * *', new Date('2027-01-15T00:00:00Z'));
    expect(monthly?.toISOString()).toBe('2027-02-01T01:00:00.000Z');
    const leap = nextCronRun('0 0 29 2 *', new Date('2027-03-01T00:00:00Z'));
    expect(leap?.toISOString()).toBe('2028-02-28T21:00:00.000Z');
    expect(nextCronRun('0 0 31 2 *', new Date('2027-01-01T00:00:00Z'))).toBeNull();
  });

  it('uses OR semantics when both dom and dow are restricted', () => {
    // 1st of month OR Monday, at 00:00 EAT. From Fri 2027-01-01 12:00Z,
    // next is Monday 2027-01-04 00:00 EAT = 2027-01-03T21:00Z.
    const next = nextCronRun('0 0 1 * 1', new Date('2027-01-01T12:00:00Z'));
    expect(next?.toISOString()).toBe('2027-01-03T21:00:00.000Z');
  });
});

describe('data roots', () => {
  it('honors SEMAY_DATA_DIR / SEMAY_BUILDS_DIR', () => {
    const env = {
      SEMAY_DATA_DIR: '/srv/semay/data',
      SEMAY_BUILDS_DIR: '/srv/semay/builds',
    } as NodeJS.ProcessEnv;
    expect(computeRootDir(env)).toBe('/srv/semay/data/compute');
    expect(mediaCacheRootDir(env)).toBe('/srv/semay/data/media-cache');
    expect(semayBuildsDir(env)).toBe('/srv/semay/builds');
    expect(dataRootWarnings(env)).toEqual([]);
  });

  it('warns on mismatch and on production without data dir', () => {
    expect(
      dataRootWarnings({ SEMAY_DATA_DIR: '/srv/data' } as any).length,
    ).toBeGreaterThan(0);
    expect(
      dataRootWarnings({ NODE_ENV: 'production' } as any).join(' '),
    ).toContain('SEMAY_DATA_DIR is not set in production');
    expect(dataRootWarnings({} as any)).toEqual([]);
  });
});

function makeService(prisma: any, encryption?: any) {
  return new PlatformService(
    prisma,
    {} as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    encryption,
  );
}

describe('pipeline scheduler + retention + schedule API', () => {
  const defRow = {
    id: 'def-1',
    organizationId: 'org-1',
    name: 'Database backup: main',
    status: 'SUCCEEDED',
    steps: [],
    jobType: 'db_backup',
    targetId: 'db-1',
    config: {
      databaseId: 'db-1',
      __meta: { targetName: 'main', requestedBy: 'u1' },
    },
    result: null,
    scheduleCron: '0 2 * * *',
    nextRunAt: new Date('2026-12-31T23:00:00Z'),
    lastRunAt: null,
    createdAt: new Date(),
  };

  it('fires due schedules once (claim), spawning a run without a schedule', async () => {
    const created: any[] = [];
    const prisma = {
      durablePipeline: {
        findMany: jest.fn().mockResolvedValue([defRow]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(async ({ data }: any) => {
          const row = { id: 'run-1', ...data };
          created.push(row);
          return row;
        }),
        update: jest.fn().mockResolvedValue({}),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    const svc = makeService(prisma);
    // Avoid actually executing the spawned run in this unit test.
    (svc as any).kickPipelineWorker = jest.fn();
    const fired = await svc.runDueScheduledPipelines(
      new Date('2027-01-01T00:30:00Z'),
    );
    expect(fired).toBe(1);
    expect(created[0].status).toBe('QUEUED');
    expect(created[0].jobType).toBe('db_backup');
    expect(created[0].scheduleCron).toBeUndefined();
    // Claim advanced nextRunAt past now (next 02:00 EAT).
    const claim = prisma.durablePipeline.updateMany.mock.calls[0][0];
    expect(claim.data.nextRunAt.toISOString()).toBe('2027-01-01T23:00:00.000Z');
    expect(claim.data.lastRunAt).toBeInstanceOf(Date);
  });

  it('does not fire when another instance claimed the slot', async () => {
    const prisma = {
      durablePipeline: {
        findMany: jest.fn().mockResolvedValue([defRow]),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn(),
      },
    };
    const svc = makeService(prisma);
    expect(
      await svc.runDueScheduledPipelines(new Date('2027-01-01T00:30:00Z')),
    ).toBe(0);
    expect(prisma.durablePipeline.create).not.toHaveBeenCalled();
  });

  it('validates cron on setPipelineSchedule and clears with null', async () => {
    const prisma = {
      durablePipeline: {
        findUnique: jest.fn().mockResolvedValue({ ...defRow, scheduleCron: null }),
        count: jest.fn().mockResolvedValue(0),
        update: jest.fn(async ({ data }: any) => ({ ...defRow, ...data, steps: [] })),
      },
      subscription: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const svc = makeService(prisma);
    await expect(
      svc.setPipelineSchedule('def-1', 'org-1', 'not a cron'),
    ).rejects.toThrow(/5 fields/);
    const set = await svc.setPipelineSchedule('def-1', 'org-1', '0 2 * * *');
    expect(set.scheduleCron).toBe('0 2 * * *');
    expect(set.nextRunAt).toBeInstanceOf(Date);
    const cleared = await svc.setPipelineSchedule('def-1', 'org-1', null);
    expect(cleared.scheduleCron).toBeNull();
    expect(cleared.nextRunAt).toBeNull();
  });

  it('prunes runs older than 30d or beyond newest 50/org, never scheduled', async () => {
    const now = new Date('2027-02-01T00:00:00Z');
    const rows = Array.from({ length: 55 }, (_, i) => ({
      id: `r${i}`,
      organizationId: 'org-1',
      createdAt: new Date(now.getTime() - i * 3600_000),
    }));
    rows.push({
      id: 'ancient',
      organizationId: 'org-2',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    });
    const deleted: string[] = [];
    const prisma = {
      durablePipeline: {
        findMany: jest.fn(async ({ where }: any) => {
          expect(where.scheduleCron).toBeNull();
          return rows;
        }),
        deleteMany: jest.fn(async ({ where }: any) => {
          deleted.push(where.id);
          return { count: 1 };
        }),
      },
    };
    const svc = makeService(prisma);
    const n = await svc.pruneOldPipelines(now);
    expect(n).toBe(6); // 5 beyond 50 + 1 ancient
    expect(deleted).toContain('ancient');
  });

  it('reads pipeline meta from DB columns before disk', () => {
    const svc = makeService({});
    const meta = (svc as any).readPipelineMeta('no-such-id', defRow);
    expect(meta.jobType).toBe('db_backup');
    expect(meta.targetId).toBe('db-1');
    expect(meta.config).toEqual({ databaseId: 'db-1' });
    expect(meta.targetName).toBe('main');
    expect(meta.requestedBy).toBe('u1');
  });
});

describe('model router liability caps', () => {
  const basePrisma = (spent: number, usedHour = 0) => ({
    subscription: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ planId: 'free', status: 'ACTIVE' }),
    },
    modelRouterLog: {
      count: jest.fn().mockResolvedValue(usedHour),
      aggregate: jest.fn().mockResolvedValue({ _sum: { costUsd: spent } }),
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
  });

  afterEach(() => {
    delete process.env.MODEL_ROUTER_ENABLED;
    delete process.env.MODEL_ROUTER_DAILY_USD_CAP;
    delete process.env.GEMINI_API_KEY;
  });

  it('free quota is 5/hour', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const svc = makeService(basePrisma(0, 5));
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi', userId: 'u1' }),
    ).rejects.toThrow(/5 calls\/hour/);
  });

  it('kill switch disables calls with honest message', async () => {
    process.env.MODEL_ROUTER_ENABLED = 'false';
    process.env.GEMINI_API_KEY = 'test-key';
    const svc = makeService(basePrisma(0));
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi' }),
    ).rejects.toThrow(/not enabled on this Semay instance/);
  });

  it('global daily USD cap blocks further calls', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    process.env.MODEL_ROUTER_DAILY_USD_CAP = '5';
    const svc = makeService(basePrisma(5.01));
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi' }),
    ).rejects.toThrow(/daily usage cap/);
  });

  it('no provider configured gives honest not-enabled message (no .env copy)', async () => {
    const svc = makeService(basePrisma(0));
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi' }),
    ).rejects.toThrow(/not enabled on this Semay instance/);
    const list = await svc.listModelRouter('org-1', 'u1');
    expect(list.enabled).toBe(false);
    expect(list.disclosure).toContain('outside Ethiopia');
    expect(JSON.stringify(list.providers)).not.toContain('keyEnv');
  });
});

describe('egress IP + signed webhooks + media signing', () => {
  afterEach(() => {
    delete process.env.JWT_SECRET;
    jest.restoreAllMocks();
  });

  it('SSRF check fails closed on DNS error', async () => {
    const svc = makeService({});
    await expect(
      (svc as any).hostResolvesToPrivate(
        'definitely-not-a-real-host-xyz.invalid',
      ),
    ).resolves.toBe(true);
    await expect(
      (svc as any).assertSafeWebhookUrl(
        'https://definitely-not-a-real-host-xyz.invalid/hook',
      ),
    ).rejects.toThrow(/Could not verify|Private or internal/);
  });

  it('webhook is clearable and egress change sends HMAC-signed webhook', async () => {
    process.env.JWT_SECRET = 'test-signing-secret';
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 200, text: async () => '' });
    global.fetch = fetchMock as any;
    const upserts: any[] = [];
    const prisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'p1',
          name: 'app',
          organizationId: 'org-1',
        }),
      },
      privateLinkConfig: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'l1',
          projectId: 'p1',
          staticIp: '1.2.3.4',
          webhookUrl: 'https://example.com/hook',
        }),
        upsert: jest.fn(async (args: any) => {
          upserts.push(args);
          return { id: 'l1', staticIp: args.update.staticIp, ...args.update };
        }),
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'l1',
            projectName: 'app',
            staticIp: '1.2.3.4',
            webhookUrl: 'https://example.com/hook',
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const svc = makeService(prisma);
    (svc as any).egressIpCache = { ip: '5.6.7.8', at: Date.now() };
    // Clear webhook: update must set webhookUrl null (not undefined).
    await svc.upsertPrivateLink('u1', 'org-1', {
      projectId: 'p1',
      webhookUrl: '',
    });
    expect(upserts[0].update.webhookUrl).toBeNull();

    // Hourly re-detect: IP changed -> row updated + signed webhook sent.
    (svc as any).detectOutboundIp = jest.fn().mockResolvedValue('9.9.9.9');
    (svc as any).assertSafeWebhookUrl = jest
      .fn()
      .mockResolvedValue('https://example.com/hook');
    const res = await svc.redetectEgressIps();
    expect(res).toEqual({ ip: '9.9.9.9', changed: 1 });
    expect(prisma.privateLinkConfig.update).toHaveBeenCalledWith({
      where: { id: 'l1' },
      data: { staticIp: '9.9.9.9' },
    });
    await new Promise((r) => setImmediate(r));
    const webhookCall = fetchMock.mock.calls.find(
      (c: any[]) => c[0] === 'https://example.com/hook',
    );
    expect(webhookCall).toBeTruthy();
    expect(webhookCall[1].headers['x-semay-signature']).toMatch(/^sha256=/);
    expect(JSON.parse(webhookCall[1].body).event).toBe('egress_ip_changed');
  });

  it('signed media URL verifies and rejects tampering/expiry', async () => {
    process.env.JWT_SECRET = 'test-signing-secret';
    const prisma = {
      mediaDomainRule: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'rule-1',
          organizationId: 'org-1',
          hostname: 'cdn.example.com',
          maxWidth: 1920,
          formats: ['webp'],
        }),
      },
    };
    const svc = makeService(prisma);
    const signed = await svc.createSignedMediaUrl(
      'org-1',
      'rule-1',
      'https://cdn.example.com/a.jpg',
      800,
      'webp',
    );
    const params = new URLSearchParams(signed.signedPath.split('?')[1]);
    // Stub the actual transform; we only test signature verification.
    (svc as any).optimizeMediaDirect = jest
      .fn()
      .mockResolvedValue({ buffer: Buffer.from('x'), mime: 'image/webp', cacheControl: '' });
    await expect(
      svc.optimizeMediaPublic(
        'org-1',
        'https://cdn.example.com/a.jpg',
        800,
        'webp',
        params.get('exp')!,
        params.get('sig')!,
      ),
    ).resolves.toBeTruthy();
    await expect(
      svc.optimizeMediaPublic(
        'org-1',
        'https://cdn.example.com/other.jpg',
        800,
        'webp',
        params.get('exp')!,
        params.get('sig')!,
      ),
    ).rejects.toThrow(/signature/);
    await expect(
      svc.optimizeMediaPublic(
        'org-1',
        'https://cdn.example.com/a.jpg',
        800,
        'webp',
        String(Math.floor(Date.now() / 1000) - 10),
        params.get('sig')!,
      ),
    ).rejects.toThrow(/expired/);
  });
});

describe('spend guard gate + worker env file', () => {
  it('blocks compute creation when Spend Guard cap exceeded + autoPause', async () => {
    const prisma = {
      organization: {
        findUnique: jest.fn().mockResolvedValue({
          monthlySpendCapEtb: 1000,
          spendGuardAutoPause: true,
        }),
      },
      paymentTransaction: {
        findMany: jest.fn().mockResolvedValue([
          { amountEtb: 1500, verifiedAt: new Date(), createdAt: new Date() },
        ]),
      },
      subscription: { findUnique: jest.fn().mockResolvedValue(null) },
      cloudPod: { count: jest.fn().mockResolvedValue(0) },
    };
    const svc = makeService(prisma);
    await expect(
      (svc as any).assertComputeQuota('org-1', 'pod'),
    ).rejects.toThrow(/Spend Guard cap reached/);
  });

  it('writes decrypted env file with 0600 and skips newline/ciphertext vars', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-test-'));
    const encryption = {
      decrypt: jest.fn((v: string) => v.replace('enc:v1:', 'plain-')),
    };
    const svc = makeService({}, encryption);
    (svc as any).computeRoot = tmp;
    const file = (svc as any).writeWorkerEnvFile('w1', {
      envVars: [
        { key: 'DATABASE_URL', value: 'enc:v1:secret', environment: 'ALL' },
        { key: 'PLAIN', value: 'hello', environment: 'PRODUCTION' },
        { key: 'DEV_ONLY', value: 'x', environment: 'DEVELOPMENT' },
        { key: 'BAD', value: 'a\nb', environment: 'ALL' },
        { key: '9BAD', value: 'x', environment: 'ALL' },
      ],
    });
    expect(file).toBeTruthy();
    const content = fs.readFileSync(file, 'utf8');
    expect(content).toContain('DATABASE_URL=plain-secret');
    expect(content).toContain('PLAIN=hello');
    expect(content).not.toContain('DEV_ONLY');
    expect(content).not.toContain('BAD=');
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
