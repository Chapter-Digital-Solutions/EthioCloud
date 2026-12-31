import { DeploymentsGateway } from './deployments.gateway';
import { ApiKeysService } from '../auth/api-keys/api-keys.service';

describe('DeploymentsGateway Authentication & Authorization', () => {
  let gateway: DeploymentsGateway;
  let jwtServiceMock: any;
  let prismaMock: any;

  beforeEach(() => {
    jwtServiceMock = {
      verifyAsync: jest.fn((token: string) => {
        if (token === 'valid-member-jwt')
          return Promise.resolve({ sub: 'user-1' });
        if (token === 'valid-outsider-jwt')
          return Promise.resolve({ sub: 'user-2' });
        return Promise.reject(new Error('invalid token'));
      }),
    };

    prismaMock = {
      user: {
        findUnique: jest.fn(({ where }) => {
          if (where.id === 'user-1' || where.id === 'user-2') {
            return Promise.resolve({ id: where.id, status: 'ACTIVE' });
          }
          return Promise.resolve(null);
        }),
      },
      apiKey: {
        findUnique: jest.fn(({ where }) => {
          if (where.keyHash === ApiKeysService.hashKey('smy_live_validkey')) {
            return Promise.resolve({
              id: 'key-1',
              organizationId: 'org-1',
              createdByUserId: 'user-1',
              revokedAt: null,
              scopes: ['projects:read'],
              createdBy: { id: 'user-1', status: 'ACTIVE' },
            });
          }
          return Promise.resolve(null);
        }),
      },
      deployment: {
        findUnique: jest.fn(({ where }) => {
          if (where.id === 'dep-org1') {
            return Promise.resolve({
              id: 'dep-org1',
              project: {
                id: 'proj-1',
                ownerId: 'user-1',
                organizationId: 'org-1',
              },
            });
          }
          return Promise.resolve(null);
        }),
      },
      organizationMember: {
        findUnique: jest.fn(({ where }) => {
          const { organizationId, userId } = where.organizationId_userId;
          if (organizationId === 'org-1' && userId === 'user-1') {
            return Promise.resolve({
              organizationId: 'org-1',
              userId: 'user-1',
              role: 'DEVELOPER',
            });
          }
          return Promise.resolve(null);
        }),
      },
    };

    gateway = new DeploymentsGateway(jwtServiceMock, prismaMock);
  });

  function mockSocket(opts?: {
    cookie?: string;
    authorization?: string;
    authToken?: string;
  }) {
    return {
      id: 'sock-1',
      data: {},
      handshake: {
        headers: {
          ...(opts?.cookie ? { cookie: opts.cookie } : {}),
          ...(opts?.authorization ? { authorization: opts.authorization } : {}),
        },
        auth: opts?.authToken ? { token: opts.authToken } : {},
      },
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
    } as any;
  }

  it('disconnects unauthenticated connections and blocks unauthenticated joins', async () => {
    const anon = mockSocket();
    await gateway.handleConnection(anon);
    expect(anon.emit).toHaveBeenCalledWith('deployment:error', {
      message: 'Unauthorized',
    });
    expect(anon.disconnect).toHaveBeenCalledWith(true);

    const joinRes = await gateway.handleJoin(
      { deploymentId: 'dep-org1' },
      anon,
    );
    expect(joinRes).toEqual({ ok: false, error: 'Unauthorized' });
    expect(anon.join).not.toHaveBeenCalled();
  });

  it('forbids authenticated outsiders from joining another workspace deployment room', async () => {
    const outsider = mockSocket({
      cookie: 'access_token=valid-outsider-jwt',
    });
    await gateway.handleConnection(outsider);
    expect(outsider.disconnect).not.toHaveBeenCalled();

    const joinRes = await gateway.handleJoin(
      { deploymentId: 'dep-org1' },
      outsider,
    );
    expect(joinRes).toEqual({ ok: false, error: 'Forbidden' });
    expect(outsider.emit).toHaveBeenCalledWith('deployment:error', {
      message: 'Forbidden',
    });
    expect(outsider.join).not.toHaveBeenCalled();
  });

  it('allows workspace members (via httpOnly cookie JWT) and org-scoped API keys to join', async () => {
    const member = mockSocket({
      cookie: 'other=1; access_token=valid-member-jwt',
    });
    await gateway.handleConnection(member);
    const res1 = await gateway.handleJoin({ deploymentId: 'dep-org1' }, member);
    expect(res1).toEqual({ ok: true, deploymentId: 'dep-org1' });
    expect(member.join).toHaveBeenCalledWith('deployment:dep-org1');

    const apiKeySock = mockSocket({
      authorization: 'Bearer smy_live_validkey',
    });
    await gateway.handleConnection(apiKeySock);
    const res2 = await gateway.handleJoin(
      { deploymentId: 'dep-org1' },
      apiKeySock,
    );
    expect(res2).toEqual({ ok: true, deploymentId: 'dep-org1' });
    expect(apiKeySock.join).toHaveBeenCalledWith('deployment:dep-org1');
  });

  it('rejects expired API keys on WS connect and blocks cross-tenant join:runtime', async () => {
    prismaMock.apiKey.findUnique.mockResolvedValueOnce({
      id: 'key-exp',
      organizationId: 'org-1',
      createdByUserId: 'user-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() - 60_000),
      scopes: ['projects:read'],
      createdBy: { id: 'user-1', status: 'ACTIVE' },
    });

    const expiredSock = mockSocket({
      authorization: 'Bearer smy_live_expiredkey',
    });
    await gateway.handleConnection(expiredSock);
    expect(expiredSock.emit).toHaveBeenCalledWith('deployment:error', {
      message: 'Unauthorized',
    });
    expect(expiredSock.disconnect).toHaveBeenCalledWith(true);

    prismaMock.project = {
      findUnique: jest.fn().mockResolvedValue({
        id: 'proj-1',
        ownerId: 'user-1',
        organizationId: 'org-1',
        containerId: 'ctr-123456',
      }),
    };

    const anon = mockSocket();
    const anonRuntime = await gateway.handleJoinRuntime(
      { projectId: 'proj-1' },
      anon,
    );
    expect(anonRuntime).toEqual({ ok: false, error: 'Unauthorized' });
    expect(anon.disconnect).toHaveBeenCalledWith(true);

    const outsider = mockSocket({
      cookie: 'access_token=valid-outsider-jwt',
    });
    const outsiderRuntime = await gateway.handleJoinRuntime(
      { projectId: 'proj-1' },
      outsider,
    );
    expect(outsiderRuntime).toEqual({ ok: false, error: 'Forbidden' });
    expect(outsider.emit).toHaveBeenCalledWith('runtime:status', {
      projectId: 'proj-1',
      streaming: false,
      reason: 'Runtime logs are available to owners and developers only.',
    });
  });
});
