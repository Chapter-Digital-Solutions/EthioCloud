import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthRateLimitGuard } from './guards/rate-limit.guard';
import { ApiKeysService } from './api-keys/api-keys.service';
import { resolveEncryptionSecret, resolveJwtSecret } from '../common/config/secrets';
import { EncryptionService } from '../common/crypto/encryption.service';
import { EmailService } from '../common/email/email.service';

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

function buildAuth(overrides: any = {}) {
  const users: Record<string, any> = overrides.users || {};
  const prisma: any = {
    organizationMember: {
      findFirst: jest.fn().mockResolvedValue({ id: 'm1' }),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    organization: { create: jest.fn().mockResolvedValue({ id: 'org-1' }) },
    refreshToken: {
      create: jest.fn(async ({ data }: any) => ({ id: 'rt-1', ...data })),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    verificationToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    passwordResetToken: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({}),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    user: {
      findUnique: jest.fn(async ({ where }: any) =>
        where.id
          ? Object.values(users).find((u: any) => u.id === where.id) || null
          : users[where.email] || null,
      ),
      update: jest.fn(async ({ where, data }: any) => {
        const u = where.id
          ? Object.values(users).find((x: any) => x.id === where.id)
          : users[where.email];
        if (u) Object.assign(u, data);
        return u;
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    oAuthAccount: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    ...overrides.prisma,
  };
  const usersService: any = {
    user: jest.fn(async ({ email, id }: any) =>
      email
        ? users[email] || null
        : Object.values(users).find((u: any) => u.id === id) || null,
    ),
    createUser: jest.fn(async (data: any) => {
      const u = { id: 'u-new', ...data };
      users[data.email] = u;
      return u;
    }),
  };
  const jwt: any = {
    sign: jest.fn((payload: any) => `jwt-${payload.purpose || 'access'}`),
    verify: jest.fn(),
  };
  const email: any = {
    sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
    sendPasswordResetEmail: jest.fn().mockResolvedValue(undefined),
  };
  const service = new AuthService(usersService, jwt, prisma, email);
  return { service, prisma, users, email, jwt };
}

describe('Auth security hardening', () => {
  jest.setTimeout(20_000);

  it('rejects 2FA-challenge and OAuth-link JWTs as access tokens', async () => {
    const usersService: any = {
      user: jest.fn().mockResolvedValue({
        id: 'u1',
        email: 'a@semay.et',
        status: 'ACTIVE',
        passwordHash: 'x',
        twoFactorSecret: 's',
        twoFactorBackupCodes: ['h'],
      }),
    };
    const strategy = new JwtStrategy(usersService, undefined as any);
    await expect(
      strategy.validate({ sub: 'u1', purpose: '2fa_login' }),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      strategy.validate({ sub: 'u1', purpose: 'oauth_link' }),
    ).rejects.toThrow(UnauthorizedException);
    const ok: any = await strategy.validate({ sub: 'u1', purpose: 'access' });
    expect(ok.passwordHash).toBeUndefined();
    expect(ok.twoFactorSecret).toBeUndefined();
    expect(ok.twoFactorBackupCodes).toBeUndefined();
  });

  it('login does not enumerate unknown vs OAuth-only accounts', async () => {
    const { service } = buildAuth({
      users: {
        'oauth@semay.et': {
          id: 'u2',
          email: 'oauth@semay.et',
          passwordHash: null,
          status: 'ACTIVE',
          emailVerified: true,
        },
      },
    });
    await expect(
      service.login({ email: 'ghost@semay.et', password: 'Whatever1!' }),
    ).rejects.toThrow('Invalid credentials');
    await expect(
      service.login({ email: 'oauth@semay.et', password: 'Whatever1!' }),
    ).rejects.toThrow('Invalid credentials');
  });

  it('email OTP cannot bypass 2FA or suspension', async () => {
    const user = {
      id: 'u1',
      email: 'a@semay.et',
      firstName: 'A',
      lastName: 'B',
      role: 'USER',
      status: 'ACTIVE',
      emailVerified: false,
      twoFactorEnabled: true,
    };
    const { service, prisma } = buildAuth({ users: { 'a@semay.et': user } });
    prisma.verificationToken.findFirst.mockResolvedValue({
      id: 'vt1',
      email: 'a@semay.et',
      token: sha('123456'),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const res: any = await service.verifyOtp('a@semay.et', '123456');
    expect(res.requiresTwoFactor).toBe(true);
    expect(res.access_token).toBeUndefined();
    expect(prisma.refreshToken.create).not.toHaveBeenCalled();

    user.twoFactorEnabled = false;
    (user as any).status = 'SUSPENDED';
    await expect(service.verifyOtp('a@semay.et', '123456')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('short reset/verify codes require an email scope; codes are hashed at rest', async () => {
    const { service, prisma, email } = buildAuth({
      users: {
        'a@semay.et': {
          id: 'u1',
          email: 'a@semay.et',
          status: 'ACTIVE',
          emailVerified: true,
        },
      },
    });
    await expect(
      service.resetPassword('123456', 'StrongPassword123!'),
    ).rejects.toThrow(BadRequestException);
    await expect(service.verifyEmail('123456')).rejects.toThrow(
      BadRequestException,
    );

    await service.forgotPassword('a@semay.et');
    const stored = prisma.passwordResetToken.create.mock.calls[0][0].data;
    const sentOtp = email.sendPasswordResetEmail.mock.calls[0][1];
    expect(stored.token).toBe(sha(sentOtp));
    expect(stored.token).not.toBe(sentOtp);
  });

  it('resend-verification is silent for unknown and verified emails', async () => {
    const { service, email } = buildAuth({
      users: {
        'a@semay.et': {
          id: 'u1',
          email: 'a@semay.et',
          emailVerified: true,
          status: 'ACTIVE',
        },
      },
    });
    await expect(
      service.resendVerificationEmail('ghost@semay.et'),
    ).resolves.toBeUndefined();
    await expect(
      service.resendVerificationEmail('a@semay.et'),
    ).resolves.toBeUndefined();
    expect(email.sendVerificationEmail).not.toHaveBeenCalled();
  });

  it('OAuth cannot pre-hijack an unverified password account', async () => {
    const { service } = buildAuth({
      users: {
        'victim@semay.et': {
          id: 'u1',
          email: 'victim@semay.et',
          passwordHash: 'attacker-hash',
          emailVerified: false,
          status: 'ACTIVE',
          twoFactorEnabled: false,
        },
      },
    });
    await expect(
      service.validateOAuthUser(
        { email: 'victim@semay.et', providerId: 'g1', emailVerified: true },
        'GOOGLE',
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.validateOAuthUser(
        { email: 'new@semay.et', providerId: 'g2', emailVerified: false },
        'GOOGLE',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('2FA rotation requires existing factor and a strong secret', async () => {
    const user: any = {
      id: 'u1',
      email: 'a@semay.et',
      status: 'ACTIVE',
      emailVerified: true,
      twoFactorEnabled: true,
      twoFactorSecret: null,
      twoFactorBackupCodes: [],
      passwordHash: null,
    };
    const { service } = buildAuth({ users: { 'a@semay.et': user } });
    const setup = await service.setupTwoFactor('u1');
    const code = (service as any).generateTotpCode(setup.secret, 0);
    await expect(
      service.enableTwoFactor('u1', setup.secret, code),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      service.enableTwoFactor('u1', 'AAAA', '000000', { password: 'x' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('account deletion requires DELETE confirmation plus re-authentication', async () => {
    const user: any = {
      id: 'u1',
      email: 'a@semay.et',
      status: 'ACTIVE',
      emailVerified: true,
      twoFactorEnabled: false,
      passwordHash: 'not-a-real-hash',
    };
    const { service } = buildAuth({ users: { 'a@semay.et': user } });
    await expect(service.deleteAccount('u1')).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.deleteAccount('u1', { confirm: 'DELETE' }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('profile defaultOrganizationId must be a membership', async () => {
    const user: any = {
      id: 'u1',
      email: 'a@semay.et',
      firstName: 'A',
      lastName: 'B',
      status: 'ACTIVE',
    };
    const { service } = buildAuth({ users: { 'a@semay.et': user } });
    await expect(
      service.updateProfile('u1', 'A', 'B', undefined, 'org-foreign'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.updateProfile('u1', 'A', 'B', 'javascript:alert(1)'),
    ).rejects.toThrow(BadRequestException);
  });

  it('auth rate limit cannot be bypassed with query strings and buckets per account', async () => {
    const guard = new AuthRateLimitGuard();
    const ctx = (url: string, email?: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({
            ip: '1.2.3.4',
            method: 'POST',
            path: '/api/v1/auth/login',
            url,
            body: email ? { email } : {},
          }),
          getResponse: () => ({ setHeader: jest.fn() }),
        }),
      }) as any;
    let blocked = false;
    for (let i = 0; i < 15; i++) {
      try {
        await guard.canActivate(ctx(`/api/v1/auth/login?x=${i}`));
      } catch {
        blocked = true;
        break;
      }
    }
    expect(blocked).toBe(true);
    await guard.onModuleDestroy();
  });

  it('API keys cannot DELETE, write scope implies read, removed creators are rejected', async () => {
    const rawKey = 'smy_live_' + 'a'.repeat(48);
    const baseKey = {
      id: 'k1',
      organizationId: 'org-1',
      createdByUserId: 'u1',
      keyHash: ApiKeysService.hashKey(rawKey),
      scopes: ['projects:deploy'],
      expiresAt: null,
      revokedAt: null,
      createdBy: {
        id: 'u1',
        email: 'a@semay.et',
        role: 'USER',
        status: 'ACTIVE',
      },
    };
    const prisma: any = {
      apiKey: {
        findUnique: jest.fn().mockResolvedValue(baseKey),
        update: jest.fn().mockResolvedValue({}),
      },
      organizationMember: {
        findUnique: jest.fn().mockResolvedValue({ role: 'DEVELOPER' }),
      },
    };
    const guard = new JwtAuthGuard(prisma);
    const ctx = (method: string, url: string) => {
      const req: any = {
        headers: { authorization: `Bearer ${rawKey}` },
        method,
        originalUrl: url,
        url,
      };
      return {
        req,
        context: {
          switchToHttp: () => ({ getRequest: () => req }),
        } as any,
      };
    };
    // deploy implies read
    await expect(
      guard.canActivate(ctx('GET', '/api/v1/projects').context),
    ).resolves.toBe(true);
    // DELETE forbidden even with deploy scope
    await expect(
      guard.canActivate(ctx('DELETE', '/api/v1/projects/p1').context),
    ).rejects.toThrow(ForbiddenException);
    // creator removed from org
    prisma.organizationMember.findUnique.mockResolvedValue(null);
    await expect(
      guard.canActivate(ctx('GET', '/api/v1/projects').context),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('production secrets must be strong; encryption supports previous-key rotation', () => {
    const prevEnv = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      process.env.JWT_SECRET = 'short';
      expect(() => resolveJwtSecret()).toThrow(/too short/);
      process.env.JWT_SECRET = 'x'.repeat(40);
      process.env.ENCRYPTION_KEY = 'y'.repeat(40);
      expect(resolveJwtSecret()).toHaveLength(40);
      expect(resolveEncryptionSecret()).toHaveLength(40);

      process.env.ENCRYPTION_KEY = 'old-key-material-0123456789abcdef';
      const oldSvc = new EncryptionService();
      const cipher = oldSvc.encrypt('db-password');
      process.env.ENCRYPTION_KEY = 'new-key-material-0123456789abcdef';
      process.env.ENCRYPTION_KEY_PREVIOUS =
        'old-key-material-0123456789abcdef';
      const newSvc = new EncryptionService();
      expect(newSvc.decrypt(cipher)).toBe('db-password');
      expect(newSvc.decrypt(newSvc.encrypt('fresh'))).toBe('fresh');
    } finally {
      process.env = prevEnv;
    }
  });

  it('email fails closed in production when no provider is configured', async () => {
    const prevEnv = { ...process.env };
    try {
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASS;
      delete process.env.RESEND_API_KEY;
      process.env.NODE_ENV = 'production';
      const svc = new EmailService(undefined as any);
      await expect(
        svc.sendVerificationEmail('a@semay.et', '123456'),
      ).rejects.toThrow(/not configured/);
    } finally {
      process.env = prevEnv;
    }
  });
});

describe('TOTP replay protection', () => {
  it('a TOTP step can authenticate only once', async () => {
    const { service, prisma } = buildAuth();
    const secret = (service as any).base32Encode(crypto.randomBytes(20));
    const code = (service as any).generateTotpCode(secret, 0);
    const user: any = {
      id: 'u-totp',
      twoFactorSecret: secret,
      twoFactorBackupCodes: [],
    };
    prisma.user.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(
      (service as any).verifyUserTwoFactorCode(user, code),
    ).resolves.toBe(true);
    await expect(
      (service as any).verifyUserTwoFactorCode(user, code),
    ).resolves.toBe(false);
  });
});
