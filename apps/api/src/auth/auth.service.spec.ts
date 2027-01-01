import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  jest.setTimeout(20_000);
  let service: AuthService;
  let usersServiceMock: any;
  let jwtServiceMock: any;
  let prismaMock: any;
  let emailServiceMock: any;

  let usersByEmail: Record<string, any>;
  let refreshTokensByHash: Record<string, any>;
  let verificationTokens: any[];
  let oauthAccounts: any[];

  beforeEach(() => {
    usersByEmail = {};
    refreshTokensByHash = {};
    verificationTokens = [];
    oauthAccounts = [];

    usersServiceMock = {
      user: jest.fn(({ email, id }) => {
        if (email) return Promise.resolve(usersByEmail[email] || null);
        return Promise.resolve(
          Object.values(usersByEmail).find((u) => u.id === id) || null,
        );
      }),
      createUser: jest.fn((data) => {
        const user = {
          id: `user-${Object.keys(usersByEmail).length + 1}`,
          ...data,
        };
        usersByEmail[data.email] = user;
        return Promise.resolve(user);
      }),
    };

    jwtServiceMock = {
      sign: jest.fn((payload) => `jwt-${payload.sub}`),
    };

    prismaMock = {
      organizationMember: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'mem-1', role: 'OWNER' }),
      },
      organization: {
        create: jest.fn().mockResolvedValue({ id: 'org-1', name: 'Workspace' }),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      project: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      databaseInstance: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      storageBucket: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      subscription: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      paymentTransaction: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      notification: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      verificationToken: {
        deleteMany: jest.fn(({ where }) => {
          verificationTokens = verificationTokens.filter(
            (t) => t.email !== where.email,
          );
          return Promise.resolve({ count: 1 });
        }),
        create: jest.fn(({ data }) => {
          const row = { id: `vt-${verificationTokens.length + 1}`, ...data };
          verificationTokens.push(row);
          return Promise.resolve(row);
        }),
        findFirst: jest.fn(({ where }) => {
          const candidates = Array.isArray(where.token?.in)
            ? where.token.in
            : [where.token];
          const found = verificationTokens.find(
            (t) =>
              (!where.email || t.email === where.email) &&
              candidates.includes(t.token),
          );
          return Promise.resolve(found || null);
        }),
        delete: jest.fn(({ where }) => {
          verificationTokens = verificationTokens.filter(
            (t) => t.id !== where.id && t.token !== where.token,
          );
          return Promise.resolve({ id: where.id });
        }),
      },
      user: {
        findUnique: jest.fn(({ where }) => {
          const u = where.id
            ? Object.values(usersByEmail).find((x) => x.id === where.id)
            : usersByEmail[where.email];
          return Promise.resolve(u || null);
        }),
        update: jest.fn(({ where, data }) => {
          const u = where.id
            ? Object.values(usersByEmail).find((x) => x.id === where.id)
            : usersByEmail[where.email];
          if (u) Object.assign(u, data);
          return Promise.resolve(u);
        }),
        updateMany: jest.fn(({ where, data }) => {
          const u = Object.values(usersByEmail).find((x) => x.id === where.id);
          const needed = where.twoFactorBackupCodes?.has;
          if (!u || (needed && !u.twoFactorBackupCodes?.includes(needed))) {
            return Promise.resolve({ count: 0 });
          }
          Object.assign(u, data);
          return Promise.resolve({ count: 1 });
        }),
        delete: jest.fn(({ where }) => {
          const entry = Object.entries(usersByEmail).find(
            ([, u]) => u.id === where.id,
          );
          if (entry) delete usersByEmail[entry[0]];
          return Promise.resolve({ id: where.id });
        }),
      },
      oAuthAccount: {
        findUnique: jest.fn(({ where, include }) => {
          const key = where.provider_providerAccountId;
          const found = oauthAccounts.find(
            (a) =>
              a.provider === key?.provider &&
              a.providerAccountId === key?.providerAccountId,
          );
          if (!found) return Promise.resolve(null);
          if (include?.user) {
            const user = Object.values(usersByEmail).find(
              (u) => u.id === found.userId,
            );
            return Promise.resolve({ ...found, user });
          }
          return Promise.resolve(found);
        }),
        findFirst: jest.fn(({ where }) => {
          const found = oauthAccounts.find(
            (a) => a.userId === where.userId && a.provider === where.provider,
          );
          return Promise.resolve(found || null);
        }),
        create: jest.fn(({ data }) => {
          const row = { id: `oa-${oauthAccounts.length + 1}`, ...data };
          oauthAccounts.push(row);
          return Promise.resolve(row);
        }),
        update: jest.fn(({ where, data }) => {
          const row = oauthAccounts.find((a) => a.id === where.id);
          if (row) Object.assign(row, data);
          return Promise.resolve(row);
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      refreshToken: {
        create: jest.fn(({ data }) => {
          const row = {
            id: `rt-${Object.keys(refreshTokensByHash).length + 1}`,
            revokedAt: null,
            ...data,
          };
          refreshTokensByHash[data.tokenHash] = row;
          return Promise.resolve(row);
        }),
        findUnique: jest.fn(({ where }) => {
          const row = refreshTokensByHash[where.tokenHash];
          if (!row) return Promise.resolve(null);
          const user = Object.values(usersByEmail).find(
            (u) => u.id === row.userId,
          );
          return Promise.resolve({ ...row, user });
        }),
        update: jest.fn(({ where, data }) => {
          const row = Object.values(refreshTokensByHash).find(
            (r) => r.id === where.id,
          );
          if (row) Object.assign(row, data);
          return Promise.resolve(row);
        }),
        updateMany: jest.fn(({ where, data }) => {
          let count = 0;
          Object.values(refreshTokensByHash).forEach((r) => {
            const matches =
              (where.id && r.id === where.id && !r.revokedAt) ||
              (where.tokenHash && r.tokenHash === where.tokenHash) ||
              (where.userId && r.userId === where.userId);
            if (matches) {
              Object.assign(r, data);
              count += 1;
            }
          });
          return Promise.resolve({ count });
        }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn((cb: (tx: any) => Promise<any>) => cb(prismaMock)),
    };

    emailServiceMock = {
      sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
    };

    service = new AuthService(
      usersServiceMock,
      jwtServiceMock,
      prismaMock,
      emailServiceMock,
    );
  });

  it('registers a user, hashes password, provisions personal org, and rejects duplicates', async () => {
    const res = await service.register({
      firstName: 'Abebe',
      lastName: 'Kebede',
      email: 'abebe@semay.et',
      password: 'StrongPassword123!',
    });

    expect(res.email).toBe('abebe@semay.et');
    expect((res as any).passwordHash).toBeUndefined();
    expect(prismaMock.organization.create).toHaveBeenCalledTimes(1);
    expect(emailServiceMock.sendVerificationEmail).toHaveBeenCalledTimes(1);

    await expect(
      service.register({
        firstName: 'Abebe',
        lastName: 'Kebede',
        email: 'abebe@semay.et',
        password: 'StrongPassword123!',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('verifies OTP, logs in, rotates refresh token, and revokes on logout', async () => {
    await service.register({
      firstName: 'Abebe',
      lastName: 'Kebede',
      email: 'abebe@semay.et',
      password: 'StrongPassword123!',
    });
    // OTP is hashed at rest; the plaintext only exists in the sent email.
    expect(verificationTokens[0].token).toMatch(/^[0-9a-f]{64}$/);
    const otp = emailServiceMock.sendVerificationEmail.mock.calls[0][1];

    const session: any = await service.verifyOtp('abebe@semay.et', otp);
    expect(session.access_token).toBe('jwt-user-1');
    expect(session.refresh_token).toBeTruthy();

    // Login with valid credentials
    const loginSession: any = await service.login({
      email: 'abebe@semay.et',
      password: 'StrongPassword123!',
    });
    expect(loginSession.access_token).toBe('jwt-user-1');

    // Invalid password fails
    await expect(
      service.login({ email: 'abebe@semay.et', password: 'WrongPassword!' }),
    ).rejects.toThrow(UnauthorizedException);

    // Suspended user fails login
    usersByEmail['abebe@semay.et'].status = 'SUSPENDED';
    await expect(
      service.login({
        email: 'abebe@semay.et',
        password: 'StrongPassword123!',
      }),
    ).rejects.toThrow(ForbiddenException);
    usersByEmail['abebe@semay.et'].status = 'ACTIVE';

    // Refresh token rotation
    const rotated = await service.refreshAccessToken(
      loginSession.refresh_token,
    );
    expect(rotated.refresh_token).not.toBe(loginSession.refresh_token);

    // Reusing old refresh token fails
    await expect(
      service.refreshAccessToken(loginSession.refresh_token),
    ).rejects.toThrow(UnauthorizedException);

    // Logout revokes new token
    await service.logout(rotated.refresh_token);
    await expect(
      service.refreshAccessToken(rotated.refresh_token),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('links OAuth provider strictly to the logged-in user and blocks hijacking another user', async () => {
    const userA = await service.register({
      firstName: 'Tsedenia',
      lastName: 'Worku',
      email: 'tsedenia@semay.et',
      password: 'StrongPassword123!',
    });
    const userB = await service.register({
      firstName: 'Mieraf',
      lastName: 'Abebe',
      email: 'mieraf@semay.et',
      password: 'StrongPassword123!',
    });

    // User A links their own GitHub account (even if GitHub email differs from tsedenia@semay.et)
    const linkRes = await service.linkOAuthAccount(
      userA.id,
      {
        email: 'different-gh-email@users.noreply.github.com',
        username: 'tsedi',
        providerId: 'gh-101',
        accessToken: 'gho_aaa',
      },
      'GITHUB',
    );
    expect(linkRes).toEqual({ linked: true, provider: 'GITHUB' });
    expect(oauthAccounts).toHaveLength(1);
    expect(oauthAccounts[0].userId).toBe(userA.id);

    // User B tries to connect the same GitHub account (gh-101) while logged in as User B -> ConflictException
    await expect(
      service.linkOAuthAccount(
        userB.id,
        {
          email: 'tsedenia@semay.et',
          username: 'tsedi',
          providerId: 'gh-101',
          accessToken: 'gho_aaa',
        },
        'GITHUB',
      ),
    ).rejects.toThrow(ConflictException);
    expect(oauthAccounts[0].userId).toBe(userA.id);
  });

  it('deletes solo workspace resources and rejects account deletion when non-owner members remain', async () => {
    const user = await service.register({
      firstName: 'Dawit',
      lastName: 'Bekele',
      email: 'dawit@semay.et',
      password: 'StrongPassword123!',
    });

    // Owned org with a non-owner member must block account deletion
    prismaMock.organization.findMany.mockResolvedValueOnce([
      {
        id: 'org-shared',
        name: 'Shared Team',
        ownerId: user.id,
        members: [
          { userId: user.id, role: 'OWNER' },
          { userId: 'other-dev', role: 'DEVELOPER' },
        ],
      },
    ]);
    await expect(
      service.deleteAccount(user.id, {
        confirm: 'DELETE',
        password: 'StrongPassword123!',
      }),
    ).rejects.toThrow(
      BadRequestException,
    );
    expect(prismaMock.user.delete).not.toHaveBeenCalled();

    // Owned solo org + org with co-owner succeeds: transfers co-owner org & deletes solo org resources
    prismaMock.organization.findMany.mockResolvedValueOnce([
      {
        id: 'org-solo',
        name: 'Solo Org',
        ownerId: user.id,
        members: [{ userId: user.id, role: 'OWNER' }],
      },
      {
        id: 'org-coowned',
        name: 'Co-owned Org',
        ownerId: user.id,
        members: [
          { userId: user.id, role: 'OWNER' },
          { userId: 'co-owner-2', role: 'OWNER' },
        ],
      },
    ]);

    const res = await service.deleteAccount(user.id, {
      confirm: 'DELETE',
      password: 'StrongPassword123!',
    });
    expect(res).toEqual({ message: 'Account deleted successfully.' });
    expect(prismaMock.organization.update).toHaveBeenCalledWith({
      where: { id: 'org-coowned' },
      data: { ownerId: 'co-owner-2' },
    });
    expect(prismaMock.project.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: { in: ['org-solo'] } },
    });
    expect(prismaMock.databaseInstance.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: { in: ['org-solo'] } },
    });
    expect(prismaMock.storageBucket.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: { in: ['org-solo'] } },
    });
    expect(prismaMock.subscription.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: { in: ['org-solo'] } },
    });
    expect(prismaMock.organization.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['org-solo'] } },
    });
    expect(prismaMock.user.delete).toHaveBeenCalledWith({
      where: { id: user.id },
    });
  });

  it('encrypts twoFactorSecret, enforces 2FA on login & OAuth, and persists ipAddress/userAgent on session and audit', async () => {
    const encryptionMock = {
      encrypt: jest.fn((v: string) => `enc:v1:iv:tag:${v}`),
      decrypt: jest.fn((v: string) => v.replace('enc:v1:iv:tag:', '')),
    };
    const activityMock = {
      recordAudit: jest.fn().mockResolvedValue(undefined),
    };
    jwtServiceMock.verify = jest.fn((tok: string) => {
      if (tok === '2fa-challenge-user-1') {
        return { sub: 'user-1', email: '2fa@semay.et', purpose: '2fa_login' };
      }
      throw new Error('invalid token');
    });
    jwtServiceMock.sign = jest.fn((payload: any, opts?: any) =>
      opts?.expiresIn === '5m'
        ? `2fa-challenge-${payload.sub}`
        : `jwt-${payload.sub}`,
    );

    const authSvc = new AuthService(
      usersServiceMock,
      jwtServiceMock,
      prismaMock,
      emailServiceMock,
      activityMock as any,
      encryptionMock as any,
    );

    const user = await authSvc.register({
      firstName: 'Hana',
      lastName: 'Tesfaye',
      email: '2fa@semay.et',
      password: 'StrongPassword123!',
    });
    usersByEmail['2fa@semay.et'].emailVerified = true;

    const setup = await authSvc.setupTwoFactor(user.id);
    const validTotp = (authSvc as any).generateTotpCode(setup.secret, 0);
    const enabled = await authSvc.enableTwoFactor(
      user.id,
      setup.secret,
      validTotp,
    );
    expect(enabled.enabled).toBe(true);
    expect(enabled.backupCodes).toHaveLength(8);
    expect(usersByEmail['2fa@semay.et'].twoFactorSecret).toBe(
      `enc:v1:iv:tag:${setup.secret}`,
    );

    // 1. Password login without TOTP code returns challenge without creating refresh token
    const challenge = await authSvc.login(
      { email: '2fa@semay.et', password: 'StrongPassword123!' },
      { ipAddress: '196.188.1.5', userAgent: 'SemayTest/1.0' },
    );
    expect(challenge).toEqual({
      requiresTwoFactor: true,
      twoFactorToken: '2fa-challenge-user-1',
    });
    expect(Object.keys(refreshTokensByHash)).toHaveLength(0);

    // 2. Wrong TOTP code rejected
    await expect(
      authSvc.completeTwoFactorLogin('2fa-challenge-user-1', '000000', {
        ipAddress: '196.188.1.5',
        userAgent: 'SemayTest/1.0',
      }),
    ).rejects.toThrow(UnauthorizedException);

    // 3. Valid single-use backup code succeeds, consumes backup code, and records IP/UA
    const backup = enabled.backupCodes[0];
    const verifiedSession: any = await authSvc.completeTwoFactorLogin(
      '2fa-challenge-user-1',
      backup,
      { ipAddress: '196.188.1.5', userAgent: 'SemayTest/1.0' },
    );
    expect(verifiedSession.access_token).toBe('jwt-user-1');
    const storedRefresh = Object.values(refreshTokensByHash)[0];
    expect(storedRefresh.ipAddress).toBe('196.188.1.5');
    expect(storedRefresh.userAgent).toBe('SemayTest/1.0');
    expect(activityMock.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'USER_LOGIN',
        ipAddress: '196.188.1.5',
        userAgent: 'SemayTest/1.0',
      }),
    );

    // Reusing consumed backup code fails
    await expect(
      authSvc.completeTwoFactorLogin('2fa-challenge-user-1', backup),
    ).rejects.toThrow(UnauthorizedException);

    // 4. OAuth login for 2FA user also returns challenge instead of full session
    oauthAccounts.push({
      id: 'oa-2fa',
      userId: user.id,
      provider: 'GITHUB',
      providerAccountId: 'gh-2fa',
      accessToken: 'enc:v1:iv:tag:gho_tok',
      user: usersByEmail['2fa@semay.et'],
    });
    const oauthChallenge = await authSvc.validateOAuthUser(
      {
        email: '2fa@semay.et',
        providerId: 'gh-2fa',
        accessToken: 'gho_tok',
      },
      'GITHUB',
      { ipAddress: '196.188.1.5', userAgent: 'SemayTest/1.0' },
    );
    expect(oauthChallenge).toEqual({
      requiresTwoFactor: true,
      twoFactorToken: '2fa-challenge-user-1',
    });
  });
});
