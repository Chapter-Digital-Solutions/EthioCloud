jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import { BadRequestException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProjectsService } from './projects.service';
import { ProjectsController } from './projects.controller';
import { ORG_ROLES_KEY } from '../auth/guards/org-role.guard';

/**
 * Slice D: Env & Linking + Settings honesty.
 * In-memory env store; project lookup keyed by id so linking can resolve
 * two different projects.
 */
function build(projects: Record<string, any>) {
  const envStore: any[] = [];
  const prisma: any = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', role: 'USER' }) },
    project: {
      findFirst: jest.fn(async ({ where }: any) => projects[where.id] ?? null),
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn(async ({ where, data }: any) => ({
        ...projects[where.id],
        ...data,
        envVars: envStore,
        deployments: [],
      })),
    },
    environmentVariable: {
      count: jest.fn(async () => envStore.length),
      findUnique: jest.fn(async ({ where }: any) => {
        const w = where.projectId_key_environment;
        return (
          envStore.find(
            (e) =>
              e.projectId === w.projectId &&
              e.key === w.key &&
              e.environment === w.environment,
          ) ?? null
        );
      }),
      findMany: jest.fn(async ({ where }: any) =>
        envStore.filter(
          (e) =>
            e.projectId === where.projectId &&
            (where.environment === undefined ||
              e.environment === where.environment) &&
            (where.key === undefined ||
              (typeof where.key === 'string'
                ? e.key === where.key
                : where.key.in.includes(e.key))),
        ),
      ),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const w = where.projectId_key_environment;
        const existing = envStore.find(
          (e) =>
            e.projectId === w.projectId &&
            e.key === w.key &&
            e.environment === w.environment,
        );
        if (existing) {
          Object.assign(existing, update);
          return existing;
        }
        const created = { id: `ev-${envStore.length + 1}`, ...create };
        envStore.push(created);
        return created;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const w = where.projectId_key_environment;
        const i = envStore.findIndex(
          (e) =>
            e.projectId === w.projectId &&
            e.key === w.key &&
            e.environment === w.environment,
        );
        return envStore.splice(i, 1)[0];
      }),
    },
  };
  const encryption: any = {
    encrypt: (v: string) => `enc:v1:${v}`,
    decrypt: (v: string) => String(v).replace('enc:v1:', ''),
  };
  const billing: any = {
    assertProjectResourceLimits: jest.fn().mockResolvedValue(undefined),
  };
  const svc = new ProjectsService(prisma, encryption, {} as any, {} as any, billing);
  return { svc, prisma, envStore };
}

const frontend = {
  id: 'front-1', name: 'shop-web', organizationId: 'org-1', framework: 'nextjs',
  appType: 'FULLSTACK_SSR', replicas: 1, minReplicas: 1, maxReplicas: 5,
  cpuLimit: 0.5, memoryLimitMb: 512, deployments: [],
};
const backendLive = {
  id: 'back-1', name: 'shop-api', organizationId: 'org-1', archivedAt: null,
  deployments: [{ status: 'READY', environment: 'PRODUCTION', url: 'shop-api.semay.example' }],
};
const backendPreviewOnly = {
  id: 'back-2', name: 'new-api', organizationId: 'org-1', archivedAt: null,
  deployments: [],
};

describe('env var save validation (deploy-engine honesty)', () => {
  it('rejects reserved PORT / NODE_ENV instead of silently dropping them at deploy', async () => {
    const { svc } = build({ 'front-1': frontend });
    await expect(
      svc.addOrUpdateEnvVar('u1', 'front-1', 'PORT', '8080', true, 'ALL', 'org-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      svc.addOrUpdateEnvVar('u1', 'front-1', 'NODE_ENV', 'development', true, 'ALL', 'org-1'),
    ).rejects.toThrow(/NODE_ENV is set by Semay/);
  });

  it('rejects newline and oversize values at save, not at deploy', async () => {
    const { svc } = build({ 'front-1': frontend });
    await expect(
      svc.addOrUpdateEnvVar('u1', 'front-1', 'PRIVATE_KEY', 'line1\nline2', true, 'ALL', 'org-1'),
    ).rejects.toThrow(/line break/);
    await expect(
      svc.addOrUpdateEnvVar('u1', 'front-1', 'BIG', 'x'.repeat(32769), true, 'ALL', 'org-1'),
    ).rejects.toThrow(/32768/);
  });

  it('unknown scope throws instead of widening to ALL (save and delete)', async () => {
    const { svc, envStore } = build({ 'front-1': frontend });
    await svc.addOrUpdateEnvVar('u1', 'front-1', 'API_KEY', 's3cret', true, 'ALL', 'org-1');
    await expect(
      svc.addOrUpdateEnvVar('u1', 'front-1', 'API_KEY', 'x', true, 'PROD', 'org-1'),
    ).rejects.toThrow(/Unknown environment scope/);
    await expect(
      svc.removeEnvVar('u1', 'front-1', 'API_KEY', 'PROD', 'org-1'),
    ).rejects.toThrow(/Unknown environment scope/);
    expect(envStore).toHaveLength(1); // ALL entry untouched
  });

  it('public-prefixed keys warn; saves report redeployRequired except DEVELOPMENT', async () => {
    const { svc } = build({ 'front-1': frontend });
    const pub: any = await svc.addOrUpdateEnvVar(
      'u1', 'front-1', 'NEXT_PUBLIC_TOKEN', 'abc', true, 'PRODUCTION', 'org-1',
    );
    expect(pub.warnings.join(' ')).toMatch(/browser bundle/);
    expect(pub.redeployRequired).toBe(true);
    expect(pub.value).toBe('••••••••');
    const dev: any = await svc.addOrUpdateEnvVar(
      'u1', 'front-1', 'LOCAL_ONLY', 'abc', true, 'DEVELOPMENT', 'org-1',
    );
    expect(dev.redeployRequired).toBe(false);
  });
});

describe('bulk import / safe export', () => {
  it('validates everything before writing: one bad entry imports nothing', async () => {
    const { svc, envStore } = build({ 'front-1': frontend });
    await expect(
      svc.importEnvVars(
        'u1', 'front-1',
        [
          { key: 'GOOD', value: '1' },
          { key: 'PORT', value: '8080' },
        ],
        'ALL', 'org-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(envStore).toHaveLength(0);
  });

  it('reports duplicates (last wins), overwrites, and public-prefix warnings', async () => {
    const { svc, envStore } = build({ 'front-1': frontend });
    await svc.addOrUpdateEnvVar('u1', 'front-1', 'EXISTING', 'old', true, 'ALL', 'org-1');
    const res: any = await svc.importEnvVars(
      'u1', 'front-1',
      [
        { key: 'EXISTING', value: 'new' },
        { key: 'DUP', value: 'first' },
        { key: 'DUP', value: 'second' },
        { key: 'VITE_API_URL', value: 'https://api.example.et' },
      ],
      'ALL', 'org-1',
    );
    expect(res.imported).toBe(3);
    expect(res.overwrittenKeys).toEqual(['EXISTING']);
    expect(res.duplicateKeys).toEqual(['DUP']);
    expect(res.warnings.join(' ')).toMatch(/VITE_API_URL/);
    expect(res.redeployRequired).toBe(true);
    const dup = envStore.find((e) => e.key === 'DUP');
    expect(dup.value).toBe('enc:v1:second');
  });

  it('export never contains secret values; non-secret values are quoted', async () => {
    const { svc } = build({ 'front-1': frontend });
    await svc.addOrUpdateEnvVar('u1', 'front-1', 'DATABASE_URL', 'postgres://u:p@host/db', true, 'PRODUCTION', 'org-1');
    await svc.addOrUpdateEnvVar('u1', 'front-1', 'PUBLIC_FLAG', 'on "sale" $5', false, 'ALL', 'org-1');
    const out = await svc.exportEnvVars('u1', 'front-1', 'org-1');
    expect(out.content).not.toContain('postgres://');
    expect(out.content).toContain('DATABASE_URL= # secret, set locally');
    expect(out.content).toContain('# scope: PRODUCTION');
    expect(out.content).toContain('PUBLIC_FLAG="on \\"sale\\" \\$5"');
    expect(out.maskedCount).toBe(1);
    expect(out.filename).toBe('shop-web.env.example');
  });
});

describe('service linking', () => {
  it('refuses self-link and backends with no live production deployment (no localhost fallback)', async () => {
    const { svc, envStore } = build({
      'front-1': frontend,
      'back-2': backendPreviewOnly,
    });
    await expect(
      svc.linkBackendService('u1', 'front-1', 'front-1', 'org-1'),
    ).rejects.toThrow(/its own backend/);
    await expect(
      svc.linkBackendService('u1', 'front-1', 'back-2', 'org-1'),
    ).rejects.toThrow(/no live production deployment/);
    expect(envStore).toHaveLength(0);
  });

  it('injects https production URL as both public keys and flags overwrite + redeploy', async () => {
    const { svc, envStore } = build({
      'front-1': frontend,
      'back-1': backendLive,
    });
    await svc.addOrUpdateEnvVar(
      'u1', 'front-1', 'NEXT_PUBLIC_API_URL', 'https://old.example.et', false, 'ALL', 'org-1',
    );
    const res: any = await svc.linkBackendService('u1', 'front-1', 'back-1', 'org-1');
    expect(res.backendUrl).toBe('https://shop-api.semay.example');
    expect(res.overwrittenKeys).toEqual(['NEXT_PUBLIC_API_URL']);
    expect(res.redeployRequired).toBe(true);
    expect(res.message).toMatch(/Redeploy/);
    const keys = envStore.map((e) => e.key).sort();
    expect(keys).toEqual(['NEXT_PUBLIC_API_URL', 'VITE_API_URL']);
    expect(envStore.every((e) => e.value === 'enc:v1:https://shop-api.semay.example')).toBe(true);
    expect(envStore.every((e) => e.isSecret === false)).toBe(true);
  });
});

describe('settings update validation', () => {
  it('rejects unknown framework, multi-line commands, escaping dirs, bad health path', async () => {
    const { svc } = build({ 'front-1': frontend });
    await expect(
      svc.update('u1', 'front-1', { framework: 'cobol' } as any, 'org-1'),
    ).rejects.toThrow(/Unknown framework/);
    await expect(
      svc.update('u1', 'front-1', { buildCommand: 'npm run build\nUSER root' } as any, 'org-1'),
    ).rejects.toThrow(/single line/);
    await expect(
      svc.update('u1', 'front-1', { rootDirectory: '../outside' } as any, 'org-1'),
    ).rejects.toThrow(/relative path inside the repository/);
    await expect(
      svc.update('u1', 'front-1', { outputDirectory: '/etc' } as any, 'org-1'),
    ).rejects.toThrow(/relative path/);
    await expect(
      svc.update('u1', 'front-1', { healthCheckPath: 'health' } as any, 'org-1'),
    ).rejects.toThrow(/must start with \//);
  });

  it('normalizes framework display labels (Next.js) instead of rejecting the save', async () => {
    const { svc, prisma } = build({ 'front-1': frontend });
    await svc.update(
      'u1', 'front-1', { framework: 'Next.js', displayName: 'Shop Web' } as any, 'org-1',
    );
    expect(prisma.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ framework: 'nextjs', displayName: 'Shop Web' }),
      }),
    );
  });

  it('accepts displayName rename without touching the subdomain name', async () => {
    const { svc, prisma } = build({ 'front-1': frontend });
    const updated: any = await svc.update(
      'u1', 'front-1', { displayName: '  Shop Web (prod)  ' } as any, 'org-1',
    );
    expect(prisma.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ displayName: 'Shop Web (prod)' }),
      }),
    );
    expect(updated.name).toBe('shop-web');
  });
});

describe('role gates (controller metadata)', () => {
  const reflector = new Reflector();
  const rolesFor = (method: string) =>
    reflector.get(ORG_ROLES_KEY, (ProjectsController.prototype as any)[method]);

  it('project delete is OWNER-only; env/settings mutations exclude VIEWER', () => {
    expect(rolesFor('remove')).toEqual(['OWNER']);
    for (const m of ['update', 'addEnvVar', 'removeEnvVar', 'importEnv', 'exportEnv', 'linkService', 'archive']) {
      expect(rolesFor(m)).toEqual(['OWNER', 'DEVELOPER']);
    }
    expect(rolesFor('findOne')).toContain('VIEWER');
  });
});
