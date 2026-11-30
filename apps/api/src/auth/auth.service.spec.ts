import {
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  let service: AuthService;
  let usersServiceMock: any;
  let jwtServiceMock: any;
  let prismaMock: any;
  let emailServiceMock: any;

  let usersByEmail: Record<string, any>;
  let refreshTokensByHash: Record<string, any>;
  let verificationTokens: any[];

  beforeEach(() => {
    usersByEmail = {};
    refreshTokensByHash = {};
    verificationTokens = [];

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
          const found = verificationTokens.find(
            (t) => t.email === where.email && t.token === where.token,
          );
          return Promise.resolve(found || null);
        }),
      },
      user: {
        update: jest.fn(({ where, data }) => {
          const u = usersByEmail[where.email];
          if (u) Object.assign(u, data);
          return Promise.resolve(u);
        }),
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
          Object.values(refreshTokensByHash).forEach((r) => {
            if (r.tokenHash === where.tokenHash || r.userId === where.userId) {
              Object.assign(r, data);
            }
          });
          return Promise.resolve({ count: 1 });
        }),
      },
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
    const otp = verificationTokens[0].token;

    const session = await service.verifyOtp('abebe@semay.et', otp);
    expect(session.access_token).toBe('jwt-user-1');
    expect(session.refresh_token).toBeTruthy();

    // Login with valid credentials
    const loginSession = await service.login({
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
});
