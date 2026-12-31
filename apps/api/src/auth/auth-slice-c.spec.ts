import * as argon2 from 'argon2';
import { AuthService } from './auth.service';

/** Slice C: email change w/ re-verify, notification prefs, data export,
 * revoke-others, backup-code regeneration, current-session flag. */
describe('AuthService Slice C (settings completeness)', () => {
  jest.setTimeout(30_000);
  let service: AuthService;
  let user: any;
  let tokens: any[];
  let settings: Record<string, any>;
  let sessions: any[];
  let email: any;
  let sentOtp = '';

  beforeEach(async () => {
    user = {
      id: 'user-1', firstName: 'A', lastName: 'B', email: 'old@semay.et',
      emailVerified: true, twoFactorEnabled: false, twoFactorSecret: null,
      twoFactorBackupCodes: [], role: 'USER', status: 'ACTIVE',
      passwordHash: await argon2.hash('CorrectHorse1!'),
      createdAt: new Date(),
    };
    tokens = [];
    settings = {};
    sessions = [
      { id: 's-1', userId: 'user-1', revokedAt: null, expiresAt: new Date(Date.now() + 864e5), lastActiveAt: new Date(), createdAt: new Date(), userAgent: 'Chrome', ipAddress: '1.2.3.4' },
      { id: 's-2', userId: 'user-1', revokedAt: null, expiresAt: new Date(Date.now() + 864e5), lastActiveAt: new Date(), createdAt: new Date(), userAgent: 'Firefox', ipAddress: '5.6.7.8' },
    ];
    email = {
      sendVerificationEmail: jest.fn((_to: string, otp: string) => { sentOtp = otp; return Promise.resolve(); }),
      sendPipelineDeliveryEmail: jest.fn(() => Promise.resolve()),
    };
    const prisma: any = {
      user: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(
            where.id === user.id || where.email === user.email ? user : null,
          )),
        update: jest.fn(({ data }) => { Object.assign(user, data); return Promise.resolve(user); }),
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      verificationToken: {
        deleteMany: jest.fn(({ where }) => {
          tokens = tokens.filter((t) => !t.email.startsWith(where.email.startsWith));
          return Promise.resolve({ count: 1 });
        }),
        create: jest.fn(({ data }) => { const r = { id: `vt-${tokens.length + 1}`, ...data }; tokens.push(r); return Promise.resolve(r); }),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(tokens.find((t) => t.email === where.email && t.token === where.token) || null)),
        delete: jest.fn(({ where }) => { tokens = tokens.filter((t) => t.id !== where.id); return Promise.resolve({}); }),
      },
      refreshToken: {
        findMany: jest.fn(() => Promise.resolve(sessions.filter((s) => !s.revokedAt))),
        updateMany: jest.fn(({ where, data }) => {
          let count = 0;
          for (const s of sessions) {
            if (s.revokedAt) continue;
            if (where.id?.not && s.id === where.id.not) continue;
            Object.assign(s, data); count++;
          }
          return Promise.resolve({ count });
        }),
      },
      systemSetting: {
        findUnique: jest.fn(({ where }) => Promise.resolve(settings[where.key] || null)),
        upsert: jest.fn(({ where, update, create }) => {
          settings[where.key] = settings[where.key] ? { ...settings[where.key], ...update } : create;
          return Promise.resolve(settings[where.key]);
        }),
      },
      organizationMember: { findMany: jest.fn(() => Promise.resolve([])) },
      project: { findMany: jest.fn(() => Promise.resolve([{ id: 'p-1', name: 'app' }])) },
      subscription: { findMany: jest.fn(() => Promise.resolve([])) },
      paymentTransaction: { findMany: jest.fn(() => Promise.resolve([])) },
      supportTicket: { findMany: jest.fn(() => Promise.resolve([])) },
      apiKey: { findMany: jest.fn(() => Promise.resolve([{ id: 'k-1', keyPrefix: 'sk_live_ab' }])) },
      auditLog: { findMany: jest.fn(() => Promise.resolve([])), create: jest.fn(() => Promise.resolve({})) },
    };
    service = new AuthService(
      { user: jest.fn() } as any,
      { sign: jest.fn(() => 'jwt') } as any,
      prisma,
      email,
    );
  });

  it('email change requires re-auth, verifies new address, revokes sessions, warns old address', async () => {
    await expect(
      service.requestEmailChange('user-1', 'new@semay.et', { password: 'wrong' }),
    ).rejects.toThrow(/password or a valid 2FA/);
    const pending = await service.requestEmailChange('user-1', 'new@semay.et', { password: 'CorrectHorse1!' });
    expect(pending.pendingEmail).toBe('new@semay.et');
    expect(user.email).toBe('old@semay.et'); // unchanged until verified
    await expect(service.confirmEmailChange('user-1', 'new@semay.et', '000000')).rejects.toThrow(/Invalid/);
    const done = await service.confirmEmailChange('user-1', 'new@semay.et', sentOtp);
    expect(done.email).toBe('new@semay.et');
    expect(user.email).toBe('new@semay.et');
    expect(sessions.every((s) => s.revokedAt)).toBe(true);
    expect(email.sendPipelineDeliveryEmail).toHaveBeenCalledWith(
      'old@semay.et', expect.anything(), expect.stringContaining('changed'), expect.anything(),
    );
    // OTP is single-use
    await expect(service.confirmEmailChange('user-1', 'new@semay.et', sentOtp)).rejects.toThrow(/Invalid/);
  });

  it('notification prefs persist; security email cannot be silenced', async () => {
    const defaults = await service.getNotificationPreferences('user-1');
    expect(defaults).toMatchObject({ emailBilling: true, emailProduct: false });
    const updated = await service.updateNotificationPreferences('user-1', {
      emailBilling: false, emailSecurity: false,
    });
    expect(updated.emailBilling).toBe(false);
    expect(updated.emailSecurity).toBe(true);
    expect((await service.getNotificationPreferences('user-1')).emailBilling).toBe(false);
  });

  it('data export contains account facts and no secrets', async () => {
    const data: any = await service.exportAccountData('user-1');
    expect(data.profile.email).toBe('old@semay.et');
    expect(data.projects).toHaveLength(1);
    const serialized = JSON.stringify(data);
    expect(serialized).not.toContain(user.passwordHash);
    expect(serialized).not.toMatch(/passwordHash|twoFactorSecret|keyHash|tokenHash/);
  });

  it('sessions mark current; revoke-others keeps current', async () => {
    const list = await service.listSessions('user-1', 's-1');
    expect(list.find((s: any) => s.id === 's-1').current).toBe(true);
    expect(list.find((s: any) => s.id === 's-2').current).toBe(false);
    const res = await service.revokeOtherSessions('user-1', 's-1');
    expect(res).toMatchObject({ revoked: 1, currentSessionKept: true });
    expect(sessions[0].revokedAt).toBeNull();
    expect(sessions[1].revokedAt).toBeTruthy();
  });

  it('backup codes regenerate only with 2FA on + re-auth; old codes invalidated', async () => {
    await expect(
      service.regenerateBackupCodes('user-1', { password: 'CorrectHorse1!' }),
    ).rejects.toThrow(/Enable 2FA/);
    user.twoFactorEnabled = true;
    user.twoFactorBackupCodes = ['oldhash'];
    await expect(
      service.regenerateBackupCodes('user-1', { password: 'wrong' }),
    ).rejects.toThrow(/password or a valid 2FA/);
    const res = await service.regenerateBackupCodes('user-1', { password: 'CorrectHorse1!' });
    expect(res.backupCodes).toHaveLength(8);
    expect(user.twoFactorBackupCodes).not.toContain('oldhash');
    expect(user.twoFactorBackupCodes).not.toContain(res.backupCodes[0]);
  });
});
