import {
  ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';

describe('ApiKeysService & Scoped JwtAuthGuard', () => {
  let service: ApiKeysService;
  let guard: JwtAuthGuard;
  let prismaMock: any;
  let keysStore: Record<string, any>;

  beforeEach(() => {
    keysStore = {};
    prismaMock = {
      apiKey: {
        create: jest.fn(({ data }) => {
          const row = {
            id: `key-${Object.keys(keysStore).length + 1}`,
            lastUsedAt: null,
            revokedAt: null,
            createdAt: new Date(),
            ...data,
          };
          keysStore[row.keyHash] = row;
          return Promise.resolve(row);
        }),
        findMany: jest.fn(({ where }) =>
          Promise.resolve(
            Object.values(keysStore).filter(
              (k) => k.organizationId === where.organizationId && !k.revokedAt,
            ),
          ),
        ),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(
            Object.values(keysStore).find(
              (k) =>
                k.id === where.id &&
                k.organizationId === where.organizationId &&
                !k.revokedAt,
            ) || null,
          ),
        ),
        findUnique: jest.fn(({ where }) => {
          const row = keysStore[where.keyHash];
          if (!row) return Promise.resolve(null);
          return Promise.resolve({
            ...row,
            createdBy: {
              id: row.createdByUserId,
              email: 'dev@semay.et',
              role: 'USER',
              status: 'ACTIVE',
            },
          });
        }),
        update: jest.fn(({ where, data }) => {
          const row = Object.values(keysStore).find((k) => k.id === where.id);
          if (row) Object.assign(row, data);
          return Promise.resolve(row);
        }),
      },
    };

    service = new ApiKeysService(prismaMock);
    guard = new JwtAuthGuard(prismaMock);
  });

  function mockHttp(
    authHeader: string,
    method: string,
    url: string,
  ): ExecutionContext {
    const req: any = {
      headers: { authorization: authHeader },
      method,
      originalUrl: url,
      url,
    };
    return {
      switchToHttp: () => ({ getRequest: () => req }),
    } as unknown as ExecutionContext;
  }

  it('creates smy_live_ key, stores only SHA-256 hash, enforces scopes, and supports revocation', async () => {
    const created = await service.createKey('org-1', 'user-1', 'CI Deploy', [
      'projects:read',
    ]);
    expect(created.rawKey).toMatch(/^smy_live_[0-9a-f]{48}$/);
    expect(created.expiresAt).toBeTruthy(); // default 90-day expiry
    expect(created.keyPrefix).toBe(created.rawKey.slice(0, 14));

    const stored = Object.values(keysStore)[0];
    expect(stored.keyHash).toBe(ApiKeysService.hashKey(created.rawKey));
    expect(stored.keyHash).not.toBe(created.rawKey);

    // Allowed scope: GET /api/v1/projects
    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${created.rawKey}`, 'GET', '/api/v1/projects'),
      ),
    ).resolves.toBe(true);

    // Disallowed scope: POST /api/v1/projects (requires projects:deploy)
    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${created.rawKey}`, 'POST', '/api/v1/projects'),
      ),
    ).rejects.toThrow(ForbiddenException);

    // Revoke key -> subsequent auth fails with UnauthorizedException
    await service.revokeKey('org-1', created.id);
    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${created.rawKey}`, 'GET', '/api/v1/projects'),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('blocks smy_live_ API keys (even ADMIN-created) from unmapped protected routes and query/path spoofing', async () => {
    const key = await service.createKey('org-1', 'admin-user-1', 'All Scopes', [
      'projects:read',
      'projects:deploy',
      'databases:read',
      'storage:write',
    ]);
    // Simulate ADMIN creator on this key
    prismaMock.apiKey.findUnique.mockImplementationOnce(({ where }: any) => {
      const row = keysStore[where.keyHash];
      return Promise.resolve({
        ...row,
        createdBy: {
          id: 'admin-user-1',
          email: 'admin@semay.et',
          role: 'ADMIN',
          status: 'ACTIVE',
        },
      });
    });

    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${key.rawKey}`, 'GET', '/api/v1/admin/overview'),
      ),
    ).rejects.toThrow(ForbiddenException);

    const blockedRoutes = [
      ['GET', '/api/v1/organizations'],
      ['GET', '/api/v1/billing/summary'],
      ['GET', '/api/v1/domains'],
      ['GET', '/api/v1/api-keys'],
      ['GET', '/api/v1/audit-logs'],
      ['GET', '/api/v1/notifications'],
      ['GET', '/api/v1/auth/profile'],
      ['GET', '/api/v1/admin/users?next=/projects'],
      ['GET', '/api/v1/projects/../admin/overview'],
    ] as const;

    for (const [method, url] of blockedRoutes) {
      await expect(
        guard.canActivate(mockHttp(`Bearer ${key.rawKey}`, method, url)),
      ).rejects.toThrow(ForbiddenException);
    }

    // Valid scoped routes remain permitted
    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${key.rawKey}`, 'GET', '/api/v1/databases'),
      ),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${key.rawKey}`, 'POST', '/api/v1/storage/buckets'),
      ),
    ).resolves.toBe(true);
  });

  it('rejects expired smy_live_ API keys with UnauthorizedException', async () => {
    const expired = await service.createKey(
      'org-1',
      'user-1',
      'Short-lived CI Key',
      ['projects:read'],
      1,
    );
    const stored = Object.values(keysStore).find((k) => k.id === expired.id);
    stored.expiresAt = new Date(Date.now() - 60_000);

    await expect(
      guard.canActivate(
        mockHttp(`Bearer ${expired.rawKey}`, 'GET', '/api/v1/projects'),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });
});
