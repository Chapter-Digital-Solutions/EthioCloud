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
    expect(created.rawKey).toMatch(/^smy_live_[0-9a-f]{32}$/);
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
});
