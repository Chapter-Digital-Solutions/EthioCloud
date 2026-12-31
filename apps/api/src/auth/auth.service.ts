import {
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  UnauthorizedException,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { S3Client, ListObjectsV2Command, DeleteObjectCommand, DeleteBucketCommand } from '@aws-sdk/client-s3';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';
import { ActivityService } from '../activity/activity.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { isDisposableEmail } from '../common/abuse/abuse.util';
import {
  getCurrentRequestMeta,
  RequestMeta,
} from '../common/util/request-meta.util';

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private readonly execFileAsync = promisify(execFile);

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private prisma: PrismaService,
    private emailService: EmailService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

  private encryptOAuthToken(token?: string | null): string | null {
    if (!token) return null;
    return this.encryption ? this.encryption.encrypt(token) : token;
  }

  private decryptOAuthToken(token?: string | null): string | null {
    if (!token) return null;
    return this.encryption ? this.encryption.decrypt(token) : token;
  }

  private encryptTwoFactorSecret(secret: string): string {
    return this.encryption ? this.encryption.encrypt(secret) : secret;
  }

  private decryptTwoFactorSecret(stored?: string | null): string | null {
    if (!stored) return null;
    if (stored.startsWith('enc:v1:') && this.encryption) {
      return this.encryption.decrypt(stored);
    }
    return stored;
  }

  private createTwoFactorChallenge(user: {
    id: string;
    email: string;
  }): string {
    return this.jwtService.sign(
      { sub: user.id, email: user.email, purpose: '2fa_login' },
      { expiresIn: '5m' },
    );
  }

  private async verifyUserTwoFactorCode(
    user: {
      id: string;
      twoFactorSecret: string | null;
      twoFactorBackupCodes: string[];
    },
    rawCode: string,
  ): Promise<boolean> {
    const clean = (rawCode || '').trim();
    if (!clean) return false;

    const secret = this.decryptTwoFactorSecret(user.twoFactorSecret);
    const matchedStep = secret ? this.matchTotpStep(secret, clean) : null;
    if (matchedStep !== null) {
      // Replay protection: each 30s step may authenticate once. Claim it
      // atomically so a captured code cannot be reused in its window.
      const claim = await (this.prisma.user as any).updateMany?.({
        where: {
          id: user.id,
          OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: matchedStep } }],
        },
        data: { lastTotpStep: matchedStep },
      });
      if (claim) return claim.count === 1;
      return true; // legacy test doubles without updateMany
    }

    const normalizedBackup = clean.toUpperCase();
    const hashedBackup = crypto
      .createHash('sha256')
      .update(normalizedBackup)
      .digest('hex');
    if (
      Array.isArray(user.twoFactorBackupCodes) &&
      user.twoFactorBackupCodes.includes(hashedBackup)
    ) {
      // Claim the code atomically: only the request that actually removes it
      // from the stored array may succeed, so concurrent replays of the same
      // backup code cannot both authenticate.
      const remaining = user.twoFactorBackupCodes.filter(
        (c) => c !== hashedBackup,
      );
      const claim = await (this.prisma.user as any).updateMany?.({
        where: {
          id: user.id,
          twoFactorBackupCodes: { has: hashedBackup },
        },
        data: { twoFactorBackupCodes: remaining },
      });
      if (claim && claim.count !== 1) return false;
      if (!claim) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: { twoFactorBackupCodes: remaining },
        });
      }
      return true;
    }

    return false;
  }

  private hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /** OTPs / reset codes are stored only as SHA-256 hashes at rest. */
  private hashOneTimeCode(code: string): string {
    return crypto.createHash('sha256').update(code.trim()).digest('hex');
  }

  private normalizeEmail(email: string): string {
    return (email || '').trim().toLowerCase();
  }

  private async hashPassword(password: string): Promise<string> {
    // Explicit Argon2id parameters (OWASP-recommended range) instead of
    // relying on library defaults that may drift between versions.
    return argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 4,
    });
  }

  private dummyHashPromise: Promise<string> | null = null;
  /** Burns equivalent Argon2 time for unknown accounts (anti-enumeration). */
  private async burnPasswordVerifyTime(password: string): Promise<void> {
    this.dummyHashPromise ??= this.hashPassword(
      crypto.randomBytes(24).toString('hex'),
    );
    const dummy = await this.dummyHashPromise;
    await argon2.verify(dummy, password || 'x').catch(() => false);
  }

  private async ensurePersonalOrganization(user: {
    id: string;
    email: string;
    firstName: string;
  }) {
    const existing = await this.prisma.organizationMember.findFirst({
      where: { userId: user.id },
      select: { id: true },
    });
    if (existing) return;

    const baseSlug = (user.firstName || user.email.split('@')[0] || 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');

    try {
      const org = await this.prisma.organization.create({
        data: {
          ownerId: user.id,
          name: `${user.firstName || 'Personal'}'s Workspace`,
          slug: `${baseSlug}-${user.id.slice(0, 6)}`,
        },
      });
      await this.prisma.organizationMember.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: 'OWNER',
        },
      });
    } catch (err: any) {
      if (err?.code !== 'P2002') throw err;
    }
  }

  private async issueSession(
    user: {
      id: string;
      email: string;
      firstName: string;
      lastName: string;
      role: string;
      emailVerified: boolean;
      mustChangePassword?: boolean;
      twoFactorEnabled?: boolean;
    },
    meta?: RequestMeta,
  ) {
    await this.ensurePersonalOrganization(user);

    const refresh_token = crypto.randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days
    const resolvedMeta = meta ?? getCurrentRequestMeta();

    const session = await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashRefreshToken(refresh_token),
        ipAddress: resolvedMeta.ipAddress ?? null,
        userAgent: resolvedMeta.userAgent ?? null,
        lastActiveAt: new Date(),
        expiresAt,
      },
    });

    const payload = {
      email: user.email,
      sub: user.id,
      role: user.role,
      purpose: 'access',
      ...(session?.id ? { sid: session.id } : {}),
    };
    const access_token = this.jwtService.sign(payload);

    return {
      access_token,
      refresh_token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        emailVerified: user.emailVerified,
        mustChangePassword: Boolean((user as any).mustChangePassword),
        twoFactorEnabled: Boolean((user as any).twoFactorEnabled),
      },
    };
  }

  async refreshAccessToken(refreshToken: string, meta?: RequestMeta) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token is required.');
    }

    const tokenHash = this.hashRefreshToken(refreshToken);
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!existing || existing.revokedAt || new Date() > existing.expiresAt) {
      throw new UnauthorizedException('Refresh token is invalid or expired.');
    }

    if (existing.user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is suspended or inactive.');
    }

    // Rotate refresh token with an atomic claim so two concurrent refreshes
    // of the same token cannot both mint new sessions (replay race).
    const claim = await this.prisma.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (!claim || claim.count !== 1) {
      throw new UnauthorizedException('Refresh token is invalid or expired.');
    }

    const resolvedMeta = meta ?? getCurrentRequestMeta();
    return this.issueSession(existing.user, {
      ipAddress: resolvedMeta.ipAddress ?? existing.ipAddress ?? null,
      userAgent: resolvedMeta.userAgent ?? existing.userAgent ?? null,
    });
  }

  async logout(refreshToken?: string, userId?: string) {
    if (refreshToken) {
      await this.prisma.refreshToken.updateMany({
        where: {
          tokenHash: this.hashRefreshToken(refreshToken),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    } else if (userId) {
      await this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    return { message: 'Logged out successfully.' };
  }

  /**
   * Seed the platform superadmin from server env only
   * (SEMAY_ADMIN_EMAIL + SEMAY_ADMIN_PASSWORD). The password is never in
   * code/repo/logs. Existing user: role ensured, password NOT reset.
   * New user: created verified with mustChangePassword=true.
   */
  async onModuleInit() {
    const email = (process.env.SEMAY_ADMIN_EMAIL || '').trim().toLowerCase();
    const password = process.env.SEMAY_ADMIN_PASSWORD || '';
    if (!email || !password) return;
    try {
      const existing = await this.prisma.user.findUnique({ where: { email } });
      if (existing) {
        if (existing.role !== 'SUPER_ADMIN' || existing.status !== 'ACTIVE') {
          await this.prisma.user.update({
            where: { id: existing.id },
            data: { role: 'SUPER_ADMIN', status: 'ACTIVE' },
          });
          this.logger.log('Superadmin role ensured for configured admin email.');
        }
        return;
      }
      const user = await this.prisma.user.create({
        data: {
          firstName: 'Semay',
          lastName: 'Admin',
          email,
          passwordHash: await this.hashPassword(password),
          role: 'SUPER_ADMIN',
          status: 'ACTIVE',
          emailVerified: true,
          mustChangePassword: true,
        },
      });
      await this.ensurePersonalOrganization(user as any);
      this.logger.log('Superadmin account seeded from server env; password change required on first login.');
    } catch (err: any) {
      this.logger.error(`Superadmin seeding failed: ${err?.message || err}`);
    }
  }

  private async assertSignupAllowed(email: string) {
    if (isDisposableEmail(email)) {
      throw new ForbiddenException(
        'Disposable email addresses are not accepted. Use a permanent email address.',
      );
    }
    const signupsSetting = await this.prisma.systemSetting
      ?.findUnique?.({ where: { key: 'signupsEnabled' } })
      ?.catch(() => null);
    if (signupsSetting && signupsSetting.value === false) {
      throw new ForbiddenException(
        'New user registrations are currently disabled by the platform super administrator.',
      );
    }

    const signupMode = (process.env.SIGNUP_MODE || 'open').toLowerCase();
    if (signupMode !== 'invite' && signupMode !== 'allowlist') return;

    const normalizedEmail = email.trim().toLowerCase();
    const allowlist = (process.env.ALLOWED_SIGNUP_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const isAllowlisted = allowlist.includes(normalizedEmail);

    let hasInvite = false;
    if (signupMode === 'invite' && !isAllowlisted) {
      const invite = await this.prisma.organizationInvitation.findFirst({
        where: {
          email: normalizedEmail,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      hasInvite = Boolean(invite);
    }

    if (!isAllowlisted && !hasInvite) {
      throw new ForbiddenException(
        'Registration is currently invite-only. Request an invitation or ask an administrator to allowlist your email.',
      );
    }
  }

  private async isEmailVerificationRequired(): Promise<boolean> {
    const setting = await this.prisma.systemSetting
      ?.findUnique?.({ where: { key: 'requireEmailVerification' } })
      ?.catch(() => null);
    return setting ? setting.value !== false : true;
  }

  async register(registerDto: RegisterDto) {
    registerDto = {
      ...registerDto,
      email: this.normalizeEmail(registerDto.email),
      firstName: registerDto.firstName.trim(),
      lastName: registerDto.lastName.trim(),
    };
    await this.assertSignupAllowed(registerDto.email);

    const existingUser = await this.usersService.user({
      email: registerDto.email,
    });
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    const hashedPassword = await this.hashPassword(registerDto.password);
    const requireVerification = await this.isEmailVerificationRequired();

    const user = await this.usersService.createUser({
      firstName: registerDto.firstName,
      lastName: registerDto.lastName,
      email: registerDto.email,
      passwordHash: hashedPassword,
      role: 'USER',
      status: 'ACTIVE',
      emailVerified: !requireVerification,
    });

    await this.ensurePersonalOrganization(user);

    if (!requireVerification) {
      const { passwordHash, ...result } = user;
      return result;
    }

    // Delete any previous tokens for this email
    await this.prisma.verificationToken.deleteMany({
      where: { email: user.email },
    });

    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // Expires in 15 minutes

    await this.prisma.verificationToken.create({
      data: {
        email: user.email,
        token: this.hashOneTimeCode(otp),
        expiresAt,
      },
    });

    // Send Verification OTP Email
    await this.emailService.sendVerificationEmail(user.email, otp);

    // exclude password
    const { passwordHash, ...result } = user;
    return result;
  }

  /**
   * After email ownership is proven, mint a session only if the account is
   * active and does not require a second factor. Email OTP must never be a
   * 2FA/suspension bypass.
   */
  private async sessionAfterEmailProof(user: any) {
    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is suspended or inactive.');
    }
    if (user.twoFactorEnabled) {
      return {
        requiresTwoFactor: true as const,
        twoFactorToken: this.createTwoFactorChallenge(user),
      };
    }
    const session = await this.issueSession(user);
    void this.activity?.recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      category: 'auth',
      action: 'USER_LOGIN',
      title: 'Signed in to console',
      subtitle: `${user.email}`,
    });
    return session;
  }

  private async findVerificationToken(email: string, code: string) {
    const clean = (code || '').trim();
    // Hashed at rest; the plaintext alternative only matches rows written
    // before hashing shipped, and those rows are deleted on use.
    return this.prisma.verificationToken.findFirst({
      where: {
        email: this.normalizeEmail(email),
        token: { in: [this.hashOneTimeCode(clean), clean] },
      },
    });
  }

  async verifyOtp(email: string, otp: string) {
    const verificationToken = await this.findVerificationToken(email, otp);

    if (!verificationToken) {
      throw new NotFoundException('Invalid verification code.');
    }

    if (new Date() > verificationToken.expiresAt) {
      await this.prisma.verificationToken.delete({
        where: { id: verificationToken.id },
      });
      throw new BadRequestException(
        'Verification code has expired. Please request a new one.',
      );
    }

    const user = await this.prisma.user.update({
      where: { email: verificationToken.email },
      data: { emailVerified: true },
    });

    await this.prisma.verificationToken.deleteMany({
      where: { email: verificationToken.email },
    });

    return this.sessionAfterEmailProof(user);
  }

  async verifyEmail(token: string, email?: string) {
    const clean = (token || '').trim();
    if (!email && clean.length < 32) {
      // A 6-digit code is only meaningful scoped to one mailbox; accepting it
      // globally would let anyone verify (and sign in as) whichever account
      // happens to hold that code.
      throw new BadRequestException(
        'Verification link is incomplete. Enter the 6-digit code with your email instead.',
      );
    }
    const verificationToken = email
      ? await this.findVerificationToken(email, clean)
      : await this.prisma.verificationToken.findFirst({
          where: {
            token: { in: [this.hashOneTimeCode(clean), clean] },
          },
        });

    if (!verificationToken) {
      throw new NotFoundException('Verification token not found or invalid');
    }

    if (new Date() > verificationToken.expiresAt) {
      await this.prisma.verificationToken.delete({
        where: { id: verificationToken.id },
      });
      throw new BadRequestException('Verification token has expired');
    }

    const user = await this.prisma.user.update({
      where: { email: verificationToken.email },
      data: { emailVerified: true },
    });

    await this.prisma.verificationToken.deleteMany({
      where: { email: verificationToken.email },
    });

    return this.sessionAfterEmailProof(user);
  }

  async login(loginDto: LoginDto, meta?: RequestMeta) {
    const email = this.normalizeEmail(loginDto.email);
    const user = await this.usersService.user({ email });
    if (!user || !user.passwordHash) {
      // Same error and same Argon2 cost whether the account is unknown or
      // OAuth-only, so login cannot be used to enumerate registered emails.
      await this.burnPasswordVerifyTime(loginDto.password);
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await argon2.verify(
      user.passwordHash,
      loginDto.password,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is suspended or inactive.');
    }

    if (!user.emailVerified && (await this.isEmailVerificationRequired())) {
      throw new ForbiddenException(
        'Please verify your email address before logging in.',
      );
    }

    const resolvedMeta = meta ?? getCurrentRequestMeta();
    if (user.twoFactorEnabled) {
      if (!loginDto.twoFactorCode) {
        return {
          requiresTwoFactor: true as const,
          twoFactorToken: this.createTwoFactorChallenge(user),
        };
      }
      const valid2fa = await this.verifyUserTwoFactorCode(
        user,
        loginDto.twoFactorCode,
      );
      if (!valid2fa) {
        throw new UnauthorizedException(
          'Invalid 2FA verification or backup code.',
        );
      }
    }

    const session = await this.issueSession(user, resolvedMeta);
    void this.activity?.recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      category: 'auth',
      action: 'USER_LOGIN',
      title: 'Signed in to console',
      subtitle: `${user.email}`,
      ipAddress: resolvedMeta.ipAddress,
      userAgent: resolvedMeta.userAgent,
    });
    return session;
  }

  async completeTwoFactorLogin(
    twoFactorToken: string,
    code: string,
    meta?: RequestMeta,
  ) {
    let decoded: any;
    try {
      decoded = this.jwtService.verify(twoFactorToken);
    } catch {
      throw new UnauthorizedException(
        'Two-factor session expired. Please sign in again.',
      );
    }
    if (decoded?.purpose !== '2fa_login' || !decoded?.sub) {
      throw new UnauthorizedException('Invalid two-factor challenge token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: decoded.sub },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is suspended or inactive.');
    }
    if (!user.twoFactorEnabled) {
      throw new BadRequestException(
        'Two-factor authentication is not enabled for this account.',
      );
    }
    if (!user.emailVerified && (await this.isEmailVerificationRequired())) {
      throw new ForbiddenException(
        'Please verify your email address before logging in.',
      );
    }

    const valid = await this.verifyUserTwoFactorCode(user, code);
    if (!valid) {
      throw new UnauthorizedException(
        'Invalid 2FA verification or backup code.',
      );
    }

    const resolvedMeta = meta ?? getCurrentRequestMeta();
    const session = await this.issueSession(user, resolvedMeta);
    void this.activity?.recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      category: 'auth',
      action: 'USER_LOGIN',
      title: 'Signed in to console (2FA)',
      subtitle: `${user.email}`,
      ipAddress: resolvedMeta.ipAddress,
      userAgent: resolvedMeta.userAgent,
    });
    return session;
  }

  async linkOAuthAccount(
    loggedInUserId: string,
    oauthUser: any,
    provider: string,
  ) {
    const { email, username, providerId, accessToken } = oauthUser;
    const label = provider === 'GITHUB' ? 'GitHub' : 'Google';
    const handle = username ? ` (@${username})` : email ? ` (${email})` : '';

    const user = await this.prisma.user.findUnique({
      where: { id: loggedInUserId },
    });
    if (!user || user.status !== 'ACTIVE') {
      throw new ForbiddenException('Your account is suspended or inactive.');
    }

    const existingAccount = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: providerId,
        },
      },
    });

    if (existingAccount && existingAccount.userId !== loggedInUserId) {
      throw new ConflictException(
        `This ${label} account${handle} is already connected to another Semay user. Sign out of ${label} in your browser and connect your own account.`,
      );
    }

    if (existingAccount) {
      await this.prisma.oAuthAccount.update({
        where: { id: existingAccount.id },
        data: {
          accessToken: accessToken
            ? this.encryptOAuthToken(accessToken)
            : existingAccount.accessToken,
        },
      });
      return { linked: true, provider };
    }

    const userProviderRow = await this.prisma.oAuthAccount.findFirst({
      where: { userId: loggedInUserId, provider },
    });

    if (userProviderRow) {
      await this.prisma.oAuthAccount.update({
        where: { id: userProviderRow.id },
        data: {
          providerAccountId: providerId,
          accessToken: this.encryptOAuthToken(accessToken),
        },
      });
    } else {
      await this.prisma.oAuthAccount.create({
        data: {
          userId: loggedInUserId,
          provider,
          providerAccountId: providerId,
          accessToken: this.encryptOAuthToken(accessToken),
        },
      });
    }

    return { linked: true, provider };
  }

  async validateOAuthUser(
    oauthUser: any,
    provider: string,
    meta?: RequestMeta,
  ) {
    const { firstName, lastName, avatarUrl, providerId, accessToken } =
      oauthUser;
    const email = this.normalizeEmail(oauthUser.email || '');
    if (!email || !providerId) {
      throw new BadRequestException(
        `${provider} did not return a usable account email.`,
      );
    }
    if (oauthUser.emailVerified === false) {
      throw new ForbiddenException(
        `Your ${provider} email address is not verified with the provider. Verify it there first.`,
      );
    }
    const resolvedMeta = meta ?? getCurrentRequestMeta();

    // Resolve existing linked OAuth account first to prevent email-mismatch collisions
    const oauthAccount = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: providerId,
        },
      },
      include: { user: true },
    });

    if (oauthAccount?.user) {
      if (oauthAccount.user.status !== 'ACTIVE') {
        throw new ForbiddenException('Your account is suspended or inactive.');
      }
      const existingPlainToken = oauthAccount.accessToken
        ? this.decryptOAuthToken(oauthAccount.accessToken)
        : null;
      if (
        accessToken &&
        (accessToken !== existingPlainToken ||
          !oauthAccount.accessToken?.startsWith('enc:v1:'))
      ) {
        await this.prisma.oAuthAccount.update({
          where: { id: oauthAccount.id },
          data: { accessToken: this.encryptOAuthToken(accessToken) },
        });
      }
      let linkedUser = oauthAccount.user;
      if (!linkedUser.emailVerified) {
        linkedUser = await this.prisma.user.update({
          where: { id: linkedUser.id },
          data: { emailVerified: true },
        });
      }
      if (linkedUser.twoFactorEnabled) {
        return {
          requiresTwoFactor: true as const,
          twoFactorToken: this.createTwoFactorChallenge(linkedUser),
        };
      }
      const session = await this.issueSession(linkedUser, resolvedMeta);
      void this.activity?.recordAudit({
        actorUserId: linkedUser.id,
        actorEmail: linkedUser.email,
        category: 'auth',
        action: 'USER_LOGIN',
        title: `Signed in via ${provider}`,
        subtitle: `${linkedUser.email}`,
        ipAddress: resolvedMeta.ipAddress,
        userAgent: resolvedMeta.userAgent,
      });
      return session;
    }

    let user = await this.usersService.user({ email });

    if (!user) {
      await this.assertSignupAllowed(email);
      user = await this.usersService.createUser({
        email,
        firstName,
        lastName,
        avatarUrl,
        passwordHash: null,
        role: 'USER',
        status: 'ACTIVE',
        emailVerified: true,
      });
    } else {
      if (user.status !== 'ACTIVE') {
        throw new ForbiddenException('Your account is suspended or inactive.');
      }
      if (!user.emailVerified && user.passwordHash) {
        // Pre-hijacking guard: someone may have registered this email with a
        // password they control before the real owner arrives via OAuth.
        // Never silently link + mark verified; the password holder must prove
        // mailbox ownership first (verify OTP or password reset).
        throw new ForbiddenException(
          'An unverified password account already exists for this email. Verify it via the emailed code or reset its password, then sign in.',
        );
      }
      if (!user.emailVerified) {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
        });
      }
    }

    await this.prisma.oAuthAccount.create({
      data: {
        userId: user.id,
        provider,
        providerAccountId: providerId,
        accessToken: this.encryptOAuthToken(accessToken),
      },
    });

    if (user.twoFactorEnabled) {
      return {
        requiresTwoFactor: true as const,
        twoFactorToken: this.createTwoFactorChallenge(user),
      };
    }

    const session = await this.issueSession(user, resolvedMeta);
    void this.activity?.recordAudit({
      actorUserId: user.id,
      actorEmail: user.email,
      category: 'auth',
      action: 'USER_LOGIN',
      title: `Signed in via ${provider}`,
      subtitle: `${user.email}`,
      ipAddress: resolvedMeta.ipAddress,
      userAgent: resolvedMeta.userAgent,
    });
    return session;
  }

  async resendVerificationEmail(rawEmail: string) {
    const email = this.normalizeEmail(rawEmail);
    const user = await this.usersService.user({ email });
    // Identical silent outcome for unknown / already-verified / unverified
    // addresses: this endpoint must not reveal which emails are registered.
    if (!user || user.emailVerified) return;

    await this.prisma.verificationToken.deleteMany({ where: { email } });

    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.prisma.verificationToken.create({
      data: { email, token: this.hashOneTimeCode(otp), expiresAt },
    });

    await this.emailService.sendVerificationEmail(email, otp);
  }

  async forgotPassword(rawEmail: string) {
    const email = this.normalizeEmail(rawEmail);
    // Always return success to avoid revealing if email exists
    const user = await this.usersService.user({ email });
    if (!user) return;

    await this.prisma.passwordResetToken.deleteMany({ where: { email } });

    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.prisma.passwordResetToken.create({
      data: { email, token: this.hashOneTimeCode(otp), expiresAt },
    });

    await this.emailService.sendPasswordResetEmail(email, otp);
  }

  async resetPassword(
    codeOrToken: string,
    newPassword: string,
    email?: string,
  ) {
    const cleanCode = (codeOrToken || '').trim();
    if (!email && cleanCode.length < 32) {
      // Short OTPs are only valid scoped to a mailbox (see verifyEmail).
      throw new BadRequestException(
        'Enter the reset code together with your email address.',
      );
    }
    const candidates = [this.hashOneTimeCode(cleanCode), cleanCode];
    const resetToken = email
      ? await this.prisma.passwordResetToken.findFirst({
          where: {
            email: this.normalizeEmail(email),
            token: { in: candidates },
          },
        })
      : await this.prisma.passwordResetToken.findFirst({
          where: { token: { in: candidates } },
        });

    if (!resetToken) {
      throw new NotFoundException(
        'Reset code is invalid or has already been used.',
      );
    }

    if (new Date() > resetToken.expiresAt) {
      await this.prisma.passwordResetToken.delete({
        where: { id: resetToken.id },
      });
      throw new BadRequestException(
        'Reset code has expired. Please request a new one.',
      );
    }

    const hashedPassword = await this.hashPassword(newPassword);

    // Completing a reset proves mailbox ownership, so the address is verified.
    await this.prisma.user.update({
      where: { email: resetToken.email },
      data: { passwordHash: hashedPassword, emailVerified: true },
    });

    await this.prisma.passwordResetToken.deleteMany({
      where: { email: resetToken.email },
    });
    await this.prisma.verificationToken
      ?.deleteMany?.({ where: { email: resetToken.email } })
      ?.catch(() => undefined);
    const resetUser = await this.usersService.user({ email: resetToken.email });
    if (resetUser) {
      await this.prisma.refreshToken
        ?.updateMany?.({
          where: { userId: resetUser.id, revokedAt: null },
          data: { revokedAt: new Date() },
        })
        ?.catch(() => undefined);
    }

    return { message: 'Password reset successful. You can now log in.' };
  }

  async getProfileWithAccounts(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        accounts: {
          select: { provider: true, providerAccountId: true, createdAt: true },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const {
      passwordHash,
      twoFactorSecret: _secret,
      twoFactorBackupCodes: _backupCodes,
      ...safeUser
    } = user;
    const githubAccount = user.accounts.find((a) => a.provider === 'GITHUB');
    return {
      ...safeUser,
      hasPassword: Boolean(passwordHash),
      linkedProviders: user.accounts.map((a) => a.provider),
      githubAccountId: githubAccount?.providerAccountId || null,
    };
  }

  async updateProfile(
    userId: string,
    firstName: string,
    lastName: string,
    avatarUrl?: string | null,
    defaultOrganizationId?: string | null,
  ) {
    const data: Record<string, any> = {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
    };
    if (avatarUrl !== undefined) {
      const cleanAvatar = avatarUrl ? avatarUrl.trim() : null;
      if (cleanAvatar) {
        let parsed: URL;
        try {
          parsed = new URL(cleanAvatar);
        } catch {
          throw new BadRequestException('Avatar URL is invalid.');
        }
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new BadRequestException(
            'Avatar URL must be an http(s) URL.',
          );
        }
        if (cleanAvatar.length > 2048) {
          throw new BadRequestException('Avatar URL is too long.');
        }
      }
      data.avatarUrl = cleanAvatar;
    }
    if (defaultOrganizationId !== undefined) {
      if (defaultOrganizationId) {
        const membership =
          await this.prisma.organizationMember?.findUnique?.({
            where: {
              organizationId_userId: {
                organizationId: defaultOrganizationId,
                userId,
              },
            },
            select: { id: true },
          });
        if (!membership) {
          throw new ForbiddenException(
            'You are not a member of that organization.',
          );
        }
      }
      data.defaultOrganizationId = defaultOrganizationId || null;
    }
    const user = await this.prisma.user.update({
      where: { id: userId },
      data,
    });
    const {
      passwordHash,
      twoFactorSecret: _secret,
      twoFactorBackupCodes: _backupCodes,
      ...safeUser
    } = user;
    void this.activity?.recordAudit({
      organizationId: defaultOrganizationId ?? null,
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'PROFILE_UPDATED',
      title: 'Updated personal profile',
      subtitle: `${safeUser.firstName} ${safeUser.lastName}`,
    });
    return safeUser;
  }

  async changePassword(
    userId: string,
    newPassword: string,
    currentPassword?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    if (user.passwordHash) {
      if (!currentPassword) {
        throw new BadRequestException('Current password is required.');
      }
      const valid = await argon2.verify(user.passwordHash, currentPassword);
      if (!valid) {
        throw new UnauthorizedException('Current password is incorrect.');
      }
    }

    const hashedPassword = await this.hashPassword(newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hashedPassword, mustChangePassword: false },
    });
    await this.prisma.refreshToken
      ?.updateMany?.({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      ?.catch(() => undefined);

    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'PASSWORD_CHANGED',
      title: 'Password changed; all sessions revoked',
      subtitle: user.email,
    });
    return { message: 'Password updated successfully.' };
  }

  async unlinkOAuthProvider(userId: string, provider: string) {
    const upper = provider.toUpperCase();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: true },
    });
    if (!user) throw new NotFoundException('User not found');

    if (!user.passwordHash && user.accounts.length <= 1) {
      throw new BadRequestException(
        'Cannot unlink your only sign-in method. Set a password first.',
      );
    }

    await this.prisma.oAuthAccount.deleteMany({
      where: { userId, provider: upper },
    });

    return { message: `${upper} account unlinked.` };
  }

  async deleteAccount(
    userId: string,
    confirmation?: { confirm?: string; password?: string; code?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    // Irreversible: a stolen session alone must not delete the account.
    // Require explicit confirmation plus re-authentication (password, or a
    // 2FA/backup code for OAuth-only accounts that have 2FA enabled).
    if (confirmation?.confirm !== 'DELETE') {
      throw new BadRequestException(
        'Type DELETE to confirm account deletion.',
      );
    }
    let reauthenticated = false;
    if (confirmation.password && user.passwordHash) {
      reauthenticated = await argon2.verify(
        user.passwordHash,
        confirmation.password,
      );
    } else if (confirmation.code && user.twoFactorEnabled) {
      reauthenticated = await this.verifyUserTwoFactorCode(
        user,
        confirmation.code,
      );
    } else if (!user.passwordHash && !user.twoFactorEnabled) {
      // OAuth-only account without 2FA has no re-auth factor available via
      // the API; explicit DELETE confirmation is the strongest gate we have.
      reauthenticated = true;
    }
    if (!reauthenticated) {
      throw new UnauthorizedException(
        'Provide your current password or a valid 2FA/backup code to delete your account.',
      );
    }

    const ownedOrgs = await this.prisma.organization.findMany({
      where: { ownerId: userId },
      include: {
        members: {
          select: { userId: true, role: true },
        },
      },
    });

    const orgsToTransfer: Array<{ orgId: string; newOwnerId: string }> = [];
    const soloOrgIds: string[] = [];

    for (const org of ownedOrgs) {
      const otherMembers = org.members.filter((m) => m.userId !== userId);
      if (otherMembers.length === 0) {
        soloOrgIds.push(org.id);
        continue;
      }
      const nextOwner = otherMembers.find((m) => m.role === 'OWNER');
      if (nextOwner) {
        orgsToTransfer.push({ orgId: org.id, newOwnerId: nextOwner.userId });
      } else {
        throw new BadRequestException(
          `Transfer ownership or remove other members from '${org.name}' before deleting your account.`,
        );
      }
    }

    const transferredOrgIds = orgsToTransfer.map((t) => t.orgId);
    const cleanupTargets = await this.collectAccountCleanupTargets(
      userId,
      soloOrgIds,
      transferredOrgIds,
    );

    await this.prisma.$transaction(async (tx) => {
      for (const transfer of orgsToTransfer) {
        await (tx as any).project?.updateMany?.({
          where: { organizationId: transfer.orgId, ownerId: userId },
          data: { ownerId: transfer.newOwnerId },
        });
        await (tx as any).databaseInstance?.updateMany?.({
          where: { organizationId: transfer.orgId, ownerId: userId },
          data: { ownerId: transfer.newOwnerId },
        });
        await (tx as any).storageBucket?.updateMany?.({
          where: { organizationId: transfer.orgId, ownerId: userId },
          data: { ownerId: transfer.newOwnerId },
        });
        await tx.organization.update({
          where: { id: transfer.orgId },
          data: { ownerId: transfer.newOwnerId },
        });
      }

      if (soloOrgIds.length > 0) {
        await (tx as any).cloudPod?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).persistentVolume?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).backgroundWorker?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).durablePipeline?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).mediaDomainRule?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).privateLinkConfig?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).supportTicket?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await (tx as any).apiKey?.deleteMany?.({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.project.deleteMany({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.databaseInstance.deleteMany({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.storageBucket.deleteMany({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.subscription.deleteMany({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.paymentTransaction.deleteMany({
          where: { organizationId: { in: soloOrgIds } },
        });
        await tx.organization.deleteMany({
          where: { id: { in: soloOrgIds } },
        });
      }

      const orphanOwnerWhere =
        transferredOrgIds.length > 0
          ? { ownerId: userId, organizationId: { notIn: transferredOrgIds } }
          : { ownerId: userId };
      await tx.project.deleteMany({ where: orphanOwnerWhere });
      await tx.databaseInstance.deleteMany({ where: orphanOwnerWhere });
      await tx.storageBucket.deleteMany({ where: orphanOwnerWhere });
      await (tx as any).apiKey?.deleteMany?.({
        where: { createdByUserId: userId },
      });
      await tx.subscription.deleteMany({ where: { userId } });
      await tx.paymentTransaction.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await (tx as any).verificationToken?.deleteMany?.({
        where: { email: user.email },
      });
      await (tx as any).passwordResetToken?.deleteMany?.({
        where: { email: user.email },
      });
      await tx.oAuthAccount.deleteMany({ where: { userId } });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.user.delete({ where: { id: userId } });
    });

    await this.cleanupDeletedAccountResources(cleanupTargets);

    return { message: 'Account deleted successfully.' };
  }

  private async collectAccountCleanupTargets(
    userId: string,
    soloOrgIds: string[],
    transferredOrgIds: string[],
  ) {
    const scopeOr: any[] = [{ ownerId: userId, organizationId: null }];
    if (soloOrgIds.length > 0) {
      scopeOr.push({ organizationId: { in: soloOrgIds } });
    }
    if (transferredOrgIds.length > 0) {
      scopeOr.push({
        ownerId: userId,
        organizationId: { notIn: transferredOrgIds },
      });
    }

    const [projects, dbs, buckets, pods, workers] = await Promise.all([
      (this.prisma.project as any)
        ?.findMany?.({
          where: { OR: scopeOr },
          select: { id: true, containerId: true, containerIds: true },
        })
        ?.catch(() => []) ?? [],
      (this.prisma.databaseInstance as any)
        ?.findMany?.({
          where: { OR: scopeOr },
          select: { containerId: true },
        })
        ?.catch(() => []) ?? [],
      (this.prisma.storageBucket as any)
        ?.findMany?.({
          where: { OR: scopeOr },
          select: { name: true },
        })
        ?.catch(() => []) ?? [],
      soloOrgIds.length > 0
        ? (this.prisma as any).cloudPod
            ?.findMany?.({
              where: { organizationId: { in: soloOrgIds } },
              select: { id: true, containerId: true },
            })
            ?.catch(() => []) ?? []
        : [],
      soloOrgIds.length > 0
        ? (this.prisma as any).backgroundWorker
            ?.findMany?.({
              where: { organizationId: { in: soloOrgIds } },
              select: { id: true, pid: true },
            })
            ?.catch(() => []) ?? []
        : [],
    ]);

    // Workers attached to the user's own projects outside solo orgs
    // (organizationId null / transferred orgs) must not leak either.
    const ownedProjectIds = (projects || [])
      .map((p: any) => p.id)
      .filter((id: any) => typeof id === 'string' && id.length > 0);
    const projectWorkers =
      ownedProjectIds.length > 0
        ? (await (this.prisma as any).backgroundWorker
            ?.findMany?.({
              where: { projectId: { in: ownedProjectIds } },
              select: { id: true, pid: true },
            })
            ?.catch(() => [])) || []
        : [];
    const allWorkers = [...(workers || []), ...projectWorkers];

    const containerIds = Array.from(
      new Set<string>(
        [
          ...(projects || []).flatMap((p: any) => [
            p.containerId,
            ...(Array.isArray(p.containerIds) ? p.containerIds : []),
          ]),
          ...(dbs || []).map((d: any) => d.containerId),
          ...(pods || []).map((c: any) => c.containerId),
        ].filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    );
    const workerPids = allWorkers
      .map((w: any) => w.pid)
      .filter((pid: any): pid is number => typeof pid === 'number' && pid > 0);
    // Containers are removed BY NAME as well as by id: a worker/pod whose
    // containerId was never recorded still runs as semay-worker-<id> /
    // semay-pod-<id> and would otherwise leak past account deletion.
    const namedContainers = Array.from(
      new Set<string>([
        ...allWorkers
          .map((w: any) => w.id)
          .filter((id: any) => typeof id === 'string' && id.length > 0)
          .map((id: string) => `semay-worker-${id}`),
        ...(pods || [])
          .map((pod: any) => pod.id)
          .filter((id: any) => typeof id === 'string' && id.length > 0)
          .map((id: string) => `semay-pod-${id}`),
      ]),
    );
    const workerIds = Array.from(
      new Set<string>(
        allWorkers
          .map((w: any) => w.id)
          .filter((id: any) => typeof id === 'string' && id.length > 0),
      ),
    );
    const bucketNames = (buckets || [])
      .map((b: any) => b.name)
      .filter((n: any): n is string => typeof n === 'string' && n.length > 0);

    return { containerIds, workerPids, bucketNames, namedContainers, workerIds };
  }

  private async cleanupDeletedAccountResources(targets: {
    containerIds: string[];
    workerPids: number[];
    bucketNames: string[];
    namedContainers?: string[];
    workerIds?: string[];
  }) {
    if (targets.namedContainers && targets.namedContainers.length > 0) {
      await this.execFileAsync('docker', [
        'rm',
        '-f',
        ...targets.namedContainers,
      ]).catch((err) =>
        this.logger.warn(
          `Best-effort worker/pod container cleanup during account delete skipped: ${err?.message}`,
        ),
      );
    }
    if (targets.workerIds && targets.workerIds.length > 0) {
      const dataDir = process.env.SEMAY_DATA_DIR?.trim()
        ? path.resolve(process.env.SEMAY_DATA_DIR.trim())
        : path.resolve(process.cwd(), 'data');
      for (const workerId of targets.workerIds) {
        try {
          fs.rmSync(path.join(dataDir, 'compute', 'workers', workerId), {
            recursive: true,
            force: true,
          });
        } catch {}
      }
    }
    if (targets.containerIds.length > 0) {
      await this.execFileAsync('docker', [
        'rm',
        '-f',
        ...targets.containerIds,
      ]).catch((err) =>
        this.logger.warn(
          `Best-effort container cleanup during account delete skipped: ${err?.message}`,
        ),
      );
    }

    for (const pid of targets.workerPids) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already exited
      }
    }

    if (
      targets.bucketNames.length > 0 &&
      process.env.MINIO_ACCESS_KEY &&
      process.env.MINIO_SECRET_KEY
    ) {
      const endpoint = process.env.MINIO_ENDPOINT || 'http://127.0.0.1:9000';
      const s3 = new S3Client({
        endpoint: endpoint.startsWith('http') ? endpoint : `http://${endpoint}`,
        region: 'us-east-1',
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.MINIO_ACCESS_KEY,
          secretAccessKey: process.env.MINIO_SECRET_KEY,
        },
      });
      for (const bucketName of targets.bucketNames) {
        try {
          let token: string | undefined;
          do {
            const page = await s3.send(
              new ListObjectsV2Command({
                Bucket: bucketName,
                ContinuationToken: token,
              }),
            );
            for (const obj of page.Contents || []) {
              if (obj.Key) {
                await s3.send(
                  new DeleteObjectCommand({ Bucket: bucketName, Key: obj.Key }),
                );
              }
            }
            token = page.IsTruncated ? page.NextContinuationToken : undefined;
          } while (token);
          await s3.send(new DeleteBucketCommand({ Bucket: bucketName }));
        } catch (err: any) {
          this.logger.warn(
            `Best-effort MinIO cleanup for ${bucketName} skipped: ${err?.message}`,
          );
        }
      }
    }
  }

  private base32Encode(buf: Buffer): string {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0;
    let value = 0;
    let out = '';
    for (const byte of buf) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        out += alphabet[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) {
      out += alphabet[(value << (5 - bits)) & 31];
    }
    return out;
  }

  private base32Decode(str: string): Buffer {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const cleaned = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
    let bits = 0;
    let value = 0;
    const out: number[] = [];
    for (const ch of cleaned) {
      const idx = alphabet.indexOf(ch);
      if (idx === -1) continue;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        out.push((value >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    return Buffer.from(out);
  }

  private generateTotpCode(secretBase32: string, stepOffset = 0): string {
    const key = this.base32Decode(secretBase32);
    const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
    const msg = Buffer.alloc(8);
    msg.writeBigUInt64BE(BigInt(counter), 0);
    const hmac = crypto.createHmac('sha1', key).update(msg).digest();
    const offset = hmac[hmac.length - 1] & 0x0f;
    const code =
      ((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff);
    return (code % 1_000_000).toString().padStart(6, '0');
  }

  private verifyTotpCode(secretBase32: string, code: string): boolean {
    return this.matchTotpStep(secretBase32, code) !== null;
  }

  /** Returns the absolute 30s step a code belongs to, or null. */
  private matchTotpStep(secretBase32: string, code: string): number | null {
    const clean = (code || '').trim();
    if (!/^\d{6}$/.test(clean)) return null;
    for (const offset of [-1, 0, 1]) {
      const expected = this.generateTotpCode(secretBase32, offset);
      const a = Buffer.from(expected);
      const b = Buffer.from(clean);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return Math.floor(Date.now() / 1000 / 30) + offset;
      }
    }
    return null;
  }

  async setupTwoFactor(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    const secret = this.base32Encode(crypto.randomBytes(20));
    const issuer = encodeURIComponent('Semay Cloud');
    const account = encodeURIComponent(user.email);
    const otpauthUrl = `otpauth://totp/${issuer}:${account}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    return { secret, otpauthUrl };
  }

  async enableTwoFactor(
    userId: string,
    secret: string,
    code: string,
    confirmation?: { password?: string; currentCode?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!/^[A-Z2-7]{32,64}$/.test((secret || '').trim().toUpperCase())) {
      throw new BadRequestException(
        'Invalid 2FA secret. Start setup again to generate a fresh secret.',
      );
    }
    if (user.twoFactorEnabled) {
      // Rotating an active second factor requires proving the existing one
      // (or the account password); a hijacked session alone must not be able
      // to replace the victim's authenticator.
      let verified = false;
      if (confirmation?.currentCode) {
        verified = await this.verifyUserTwoFactorCode(
          user,
          confirmation.currentCode,
        );
      } else if (confirmation?.password && user.passwordHash) {
        verified = await argon2.verify(
          user.passwordHash,
          confirmation.password,
        );
      }
      if (!verified) {
        throw new UnauthorizedException(
          'Provide your current password or a valid existing 2FA/backup code to replace 2FA.',
        );
      }
    }
    if (!this.verifyTotpCode(secret, code)) {
      throw new BadRequestException('Invalid 6-digit verification code.');
    }

    const backupCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(4).toString('hex')}-${crypto.randomBytes(4).toString('hex')}`.toUpperCase(),
    );
    const hashedCodes = backupCodes.map((c) =>
      crypto.createHash('sha256').update(c).digest('hex'),
    );

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: this.encryptTwoFactorSecret(secret),
        twoFactorBackupCodes: hashedCodes,
      },
    });

    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'TWO_FACTOR_ENABLED',
      title: 'Enabled Two-Factor Authentication (2FA)',
      subtitle: user.email,
    });

    return { enabled: true, backupCodes };
  }

  async disableTwoFactor(
    userId: string,
    confirmation?: { password?: string; code?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    if (user.twoFactorEnabled) {
      const hasCode = Boolean(confirmation?.code?.trim());
      const hasPassword = Boolean(confirmation?.password);
      let verified = false;
      if (hasCode) {
        verified = await this.verifyUserTwoFactorCode(
          user,
          confirmation!.code!,
        );
      } else if (hasPassword && user.passwordHash) {
        verified = await argon2.verify(
          user.passwordHash,
          confirmation!.password!,
        );
      }
      if (!verified) {
        throw new UnauthorizedException(
          'Provide your current password or a valid 2FA/backup code to disable 2FA.',
        );
      }
    }

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        twoFactorBackupCodes: [],
      },
    });

    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'TWO_FACTOR_DISABLED',
      title: 'Disabled Two-Factor Authentication (2FA)',
      subtitle: user.email,
    });

    return { enabled: false };
  }


  // ---------------------------------------------------------------------------
  // Account settings completeness (Slice C): email change with re-verification,
  // notification preferences, data export, revoke-other-sessions, backup-code
  // regeneration. No schema change: pending email changes reuse
  // VerificationToken with a namespaced key, preferences reuse SystemSetting
  // with a per-user key. A dedicated UserNotificationPreference /
  // pendingEmail column is requested from the parent slice.
  // ---------------------------------------------------------------------------

  private async reauthenticate(
    user: any,
    confirmation?: { password?: string; code?: string },
  ): Promise<boolean> {
    if (confirmation?.password && user.passwordHash) {
      return argon2.verify(user.passwordHash, confirmation.password);
    }
    if (confirmation?.code && user.twoFactorEnabled) {
      return this.verifyUserTwoFactorCode(user, confirmation.code);
    }
    // OAuth-only without 2FA has no re-auth factor the API can check.
    return !user.passwordHash && !user.twoFactorEnabled;
  }

  async requestEmailChange(
    userId: string,
    rawNewEmail: string,
    confirmation?: { password?: string; code?: string },
  ) {
    const newEmail = this.normalizeEmail(rawNewEmail || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail.length > 255) {
      throw new BadRequestException('Enter a valid new email address.');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (newEmail === user.email) {
      throw new BadRequestException('That is already your account email.');
    }
    if (!(await this.reauthenticate(user, confirmation))) {
      throw new UnauthorizedException(
        'Provide your current password or a valid 2FA/backup code to change your email.',
      );
    }
    const taken = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { id: true },
    });
    if (taken) {
      throw new ConflictException('That email is already used by another Semay account.');
    }
    // Rate limit: one pending change per user, replaced on re-request; the
    // code itself is 6 digits, hashed, 15-minute expiry, bound to user+email.
    const key = `email-change:${userId}:${newEmail}`;
    const otp = String(crypto.randomInt(100000, 1000000));
    await this.prisma.verificationToken.deleteMany({
      where: { email: { startsWith: `email-change:${userId}:` } },
    });
    await this.prisma.verificationToken.create({
      data: {
        email: key,
        token: this.hashOneTimeCode(`${userId}:${newEmail}:${otp}`),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
      },
    });
    // The code goes to the NEW address (proof of control). If email delivery
    // is not configured this throws and the change simply cannot complete —
    // fail closed rather than changing email unverified.
    await this.emailService.sendVerificationEmail(newEmail, otp);
    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'EMAIL_CHANGE_REQUESTED',
      title: 'Email change requested',
      subtitle: `${user.email} -> ${newEmail} (pending verification)`,
    });
    return {
      pendingEmail: newEmail,
      message: `We sent a 6-digit code to ${newEmail}. Your sign-in email stays ${user.email} until you enter it.`,
    };
  }

  async confirmEmailChange(userId: string, rawNewEmail: string, otp: string) {
    const newEmail = this.normalizeEmail(rawNewEmail || '');
    const key = `email-change:${userId}:${newEmail}`;
    const row = await this.prisma.verificationToken.findFirst({
      where: {
        email: key,
        token: this.hashOneTimeCode(`${userId}:${newEmail}:${(otp || '').trim()}`),
      },
    });
    if (!row) throw new BadRequestException('Invalid verification code.');
    if (new Date() > row.expiresAt) {
      await this.prisma.verificationToken.delete({ where: { id: row.id } });
      throw new BadRequestException('Verification code has expired. Request a new one.');
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    const taken = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { id: true },
    });
    if (taken && taken.id !== userId) {
      throw new ConflictException('That email is already used by another Semay account.');
    }
    const oldEmail = user.email;
    await this.prisma.user.update({
      where: { id: userId },
      data: { email: newEmail, emailVerified: true },
    });
    await this.prisma.verificationToken.deleteMany({
      where: { email: { startsWith: `email-change:${userId}:` } },
    });
    // Email is the account identity: revoke every session so a hijacked
    // session cannot ride through the change, and warn the old address.
    await this.prisma.refreshToken
      ?.updateMany?.({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } })
      ?.catch(() => undefined);
    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: newEmail,
      category: 'auth',
      action: 'EMAIL_CHANGED',
      title: 'Account email changed; all sessions revoked',
      subtitle: `${oldEmail} -> ${newEmail}`,
    });
    await this.emailService
      .sendPipelineDeliveryEmail(
        oldEmail,
        'account-security',
        'Your Semay email was changed',
        `The sign-in email for your Semay account was changed from ${oldEmail} to ${newEmail}, and all sessions were signed out. If this was not you, contact support (atoradepuda694@gmail.com) immediately.`,
      )
      .catch(() => undefined);
    return {
      email: newEmail,
      sessionsRevoked: true,
      message: 'Email changed. Sign in again with your new email.',
    };
  }

  async getNotificationPreferences(userId: string) {
    const row = await (this.prisma as any).systemSetting
      ?.findUnique?.({ where: { key: `notificationPrefs:${userId}` } })
      ?.catch(() => null);
    const value = row?.value && typeof row.value === 'object' ? row.value : {};
    return {
      // In-app notifications are always recorded; these control email copies
      // for the flows Semay emails about today (billing, support, security).
      emailBilling: value.emailBilling !== false,
      emailSupport: value.emailSupport !== false,
      emailSecurity: value.emailSecurity !== false,
      emailProduct: value.emailProduct === true,
    };
  }

  async updateNotificationPreferences(
    userId: string,
    prefs: Record<string, unknown>,
  ) {
    const current = await this.getNotificationPreferences(userId);
    const next = { ...current };
    for (const key of Object.keys(current) as Array<keyof typeof current>) {
      if (prefs?.[key] !== undefined) {
        if (typeof prefs[key] !== 'boolean') {
          throw new BadRequestException(`${key} must be true or false.`);
        }
        next[key] = prefs[key] as boolean;
      }
    }
    // Security email (password/email/2FA changes) cannot be silenced: it is
    // the account-takeover alarm.
    next.emailSecurity = true;
    await (this.prisma as any).systemSetting.upsert({
      where: { key: `notificationPrefs:${userId}` },
      update: { value: next, updatedById: userId },
      create: {
        key: `notificationPrefs:${userId}`,
        value: next,
        description: 'Per-user notification email preferences',
        updatedById: userId,
      },
    });
    void this.activity?.recordAudit({
      actorUserId: userId,
      category: 'auth',
      action: 'NOTIFICATION_PREFS_UPDATED',
      title: 'Updated notification preferences',
      subtitle: JSON.stringify(next),
    });
    return next;
  }

  /** Everything Semay holds about the account, secrets excluded. */
  async exportAccountData(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    const [memberships, projects, subscriptions, payments, tickets, apiKeys, sessions, audit] =
      await Promise.all([
        this.prisma.organizationMember.findMany({
          where: { userId },
          include: { organization: { select: { id: true, name: true, slug: true } } },
        }).catch(() => []),
        (this.prisma as any).project?.findMany?.({
          where: { ownerId: userId },
          select: { id: true, name: true, framework: true, appType: true, organizationId: true, createdAt: true },
        }).catch(() => []) ?? [],
        (this.prisma as any).subscription?.findMany?.({
          where: { userId },
          select: { id: true, organizationId: true, planId: true, status: true, provider: true, currentPeriodStart: true, currentPeriodEnd: true, cancelledAt: true },
        }).catch(() => []) ?? [],
        (this.prisma as any).paymentTransaction?.findMany?.({
          where: { userId },
          select: { txRef: true, organizationId: true, planId: true, amountEtb: true, currency: true, provider: true, status: true, createdAt: true, verifiedAt: true },
          orderBy: { createdAt: 'desc' },
          take: 1000,
        }).catch(() => []) ?? [],
        (this.prisma as any).supportTicket?.findMany?.({
          where: { userId },
          select: { id: true, subject: true, description: true, priority: true, status: true, resolutionNote: true, createdAt: true, updatedAt: true },
        }).catch(() => []) ?? [],
        (this.prisma as any).apiKey?.findMany?.({
          where: { createdByUserId: userId },
          select: { id: true, name: true, keyPrefix: true, scopes: true, expiresAt: true, lastUsedAt: true, revokedAt: true, createdAt: true },
        }).catch(() => []) ?? [],
        this.prisma.refreshToken.findMany({
          where: { userId },
          select: { id: true, userAgent: true, ipAddress: true, lastActiveAt: true, expiresAt: true, revokedAt: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }).catch(() => []),
        (this.prisma as any).auditLog?.findMany?.({
          where: { actorUserId: userId },
          select: { category: true, action: true, title: true, subtitle: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 500,
        }).catch(() => []) ?? [],
      ]);
    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'ACCOUNT_DATA_EXPORTED',
      title: 'Exported account data',
      subtitle: user.email,
    });
    return {
      exportedAt: new Date().toISOString(),
      note: 'Secrets are never exported: no password hash, 2FA secret/backup codes, API key values, session tokens, env vars, or database credentials. Project code/data lives in your deployments, databases, and buckets — export those from their pages before deleting anything.',
      profile: {
        id: user.id,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        emailVerified: user.emailVerified,
        twoFactorEnabled: user.twoFactorEnabled,
        role: user.role,
        createdAt: user.createdAt,
      },
      notificationPreferences: await this.getNotificationPreferences(userId),
      memberships,
      projects,
      subscriptions,
      payments,
      supportTickets: tickets,
      apiKeys,
      sessions,
      auditLog: audit,
    };
  }

  async revokeOtherSessions(userId: string, currentSessionId?: string) {
    const result = await this.prisma.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
        ...(currentSessionId ? { id: { not: currentSessionId } } : {}),
      },
      data: { revokedAt: new Date() },
    });
    void this.activity?.recordAudit({
      actorUserId: userId,
      category: 'auth',
      action: 'OTHER_SESSIONS_REVOKED',
      title: `Revoked ${result?.count ?? 0} other session(s)`,
      subtitle: currentSessionId ? 'Current session kept.' : 'All sessions revoked.',
    });
    return { revoked: result?.count ?? 0, currentSessionKept: Boolean(currentSessionId) };
  }

  async regenerateBackupCodes(
    userId: string,
    confirmation?: { password?: string; code?: string },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!user.twoFactorEnabled) {
      throw new BadRequestException('Enable 2FA first — backup codes belong to it.');
    }
    if (!(await this.reauthenticate(user, confirmation))) {
      throw new UnauthorizedException(
        'Provide your current password or a valid 2FA/backup code to regenerate backup codes.',
      );
    }
    const backupCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(4).toString('hex')}-${crypto.randomBytes(4).toString('hex')}`.toUpperCase(),
    );
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorBackupCodes: backupCodes.map((c) =>
          crypto.createHash('sha256').update(c).digest('hex'),
        ),
      },
    });
    void this.activity?.recordAudit({
      actorUserId: userId,
      actorEmail: user.email,
      category: 'auth',
      action: 'TWO_FACTOR_BACKUP_CODES_REGENERATED',
      title: 'Regenerated 2FA backup codes (old codes invalid)',
      subtitle: user.email,
    });
    return { backupCodes, message: 'Old backup codes no longer work. Store these somewhere safe — they are shown once.' };
  }

  async listSessions(userId: string, currentSessionId?: string) {
    const now = new Date();
    const rows = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { lastActiveAt: 'desc' },
      select: {
        id: true,
        userAgent: true,
        ipAddress: true,
        lastActiveAt: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return rows.map((row: any) => ({
      ...row,
      current: Boolean(currentSessionId && row.id === currentSessionId),
    }));
  }

  async revokeSession(userId: string, sessionId: string) {
    const session = await this.prisma.refreshToken.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
    });
    if (!session) {
      throw new NotFoundException('Active session not found');
    }

    await this.prisma.refreshToken.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });

    void this.activity?.recordAudit({
      actorUserId: userId,
      category: 'auth',
      action: 'SESSION_REVOKED',
      title: 'Revoked active session',
      subtitle: `${session.ipAddress || 'Unknown IP'} · ${session.userAgent?.slice(0, 60) || 'Browser'}`,
    });

    return { revoked: true };
  }
}
