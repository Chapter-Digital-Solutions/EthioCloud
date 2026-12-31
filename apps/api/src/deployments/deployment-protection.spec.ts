import {
  DeploymentProtectionService,
  buildProtectionRoute,
  protectionRouteId,
  protectionSettingKey,
} from './deployment-protection.service';

function makePrisma() {
  const store = new Map<string, any>();
  return {
    store,
    project: {
      findFirst: jest.fn(async ({ where }: any) =>
        where.id === 'proj-1'
          ? { id: 'proj-1', name: 'sheger', organizationId: 'org-1' }
          : null,
      ),
    },
    systemSetting: {
      findUnique: jest.fn(async ({ where }: any) =>
        store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null,
      ),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        store.set(where.key, store.has(where.key) ? update.value : create.value);
        return { key: where.key };
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        store.delete(where.key);
        return { count: 1 };
      }),
    },
    deployment: {
      findMany: jest.fn(async () => [
        { url: 'https://sheger-pr-7.semay.et' },
      ]),
    },
  } as any;
}

describe('DeploymentProtectionService', () => {
  it('stores only an argon2id hash and never returns password or hash', async () => {
    const prisma = makePrisma();
    const svc = new DeploymentProtectionService(prisma);
    // Caddy unreachable in tests: sync must be reported, not hidden.
    const status = await svc.setProtection('user-1', 'proj-1', {
      enabled: true,
      username: 'reviewer',
      password: 'correct horse battery',
    });
    expect(status.enabled).toBe(true);
    expect(status.username).toBe('reviewer');
    expect(JSON.stringify(status)).not.toContain('correct horse');
    expect(JSON.stringify(status)).not.toContain('$argon2id$');
    const stored = prisma.store.get(protectionSettingKey('proj-1'));
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(stored)).not.toContain('correct horse');
    expect(status.syncError).toMatch(/Caddy/);
  });

  it('rejects short passwords, bad usernames and cross-tenant projects', async () => {
    const svc = new DeploymentProtectionService(makePrisma());
    await expect(
      svc.setProtection('user-1', 'proj-1', { enabled: true, password: 'short' }),
    ).rejects.toThrow(/8/);
    await expect(
      svc.setProtection('user-1', 'proj-1', {
        enabled: true,
        username: 'bad user!',
        password: 'long-enough-password',
      }),
    ).rejects.toThrow(/username/);
    await expect(
      svc.setProtection('user-1', 'other-proj', {
        enabled: true,
        password: 'long-enough-password',
      }),
    ).rejects.toThrow(/not found/i);
    await expect(svc.getStatus('user-1', 'other-proj')).rejects.toThrow(
      /not found/i,
    );
  });

  it('keeps the hash when toggling includeProduction without a password, and disable deletes config', async () => {
    const prisma = makePrisma();
    const svc = new DeploymentProtectionService(prisma);
    await svc.setProtection('user-1', 'proj-1', {
      enabled: true,
      password: 'long-enough-password',
    });
    const hash1 = prisma.store.get(protectionSettingKey('proj-1')).passwordHash;
    const status = await svc.setProtection('user-1', 'proj-1', {
      enabled: true,
      includeProduction: true,
    });
    expect(status.includeProduction).toBe(true);
    expect(prisma.store.get(protectionSettingKey('proj-1')).passwordHash).toBe(hash1);

    const off = await svc.setProtection('user-1', 'proj-1', { enabled: false });
    expect(off.enabled).toBe(false);
    expect(prisma.store.has(protectionSettingKey('proj-1'))).toBe(false);
  });

  it('builds a non-terminal basic-auth Caddy route scoped to one host', () => {
    const route: any = buildProtectionRoute(
      'Sheger-PR-7.semay.et',
      'reviewer',
      '$argon2id$v=19$abc',
    );
    expect(route['@id']).toBe(protectionRouteId('sheger-pr-7.semay.et'));
    expect(route.match).toEqual([{ host: ['sheger-pr-7.semay.et'] }]);
    expect(route.terminal).toBeUndefined();
    const handler = route.handle[0];
    expect(handler.handler).toBe('authentication');
    expect(handler.providers.http_basic.hash.algorithm).toBe('argon2id');
    expect(handler.providers.http_basic.accounts).toEqual([
      { username: 'reviewer', password: '$argon2id$v=19$abc' },
    ]);
  });
});
