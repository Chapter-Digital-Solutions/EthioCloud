import {
  Injectable,
  Logger,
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
import { execFile } from 'child_process';
import { promisify } from 'util';
import { S3Client, ListObjectsV2Command, DeleteObjectCommand, DeleteBucketCommand } from '@aws-sdk/client-s3';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';
import { ActivityService } from '../activity/activity.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import {
  getCurrentRequestMeta,
  RequestMeta,
} from '../common/util/request-meta.util';

@Injectable()
export class AuthService {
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
    if (secret && this.verifyTotpCode(secret, clean)) {
      return true;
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
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          twoFactorBackupCodes: user.twoFactorBackupCodes.filter(
            (c) => c !== hashedBackup,
          ),
        },
      });
      return true;
    }

    return false;
  }

  private hashRefreshToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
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

    // Rotate refresh token
    await this.prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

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

  private async assertSignupAllowed(email: string) {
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
    await this.assertSignupAllowed(registerDto.email);

    const existingUser = await this.usersService.user({
      email: registerDto.email,
    });
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    const hashedPassword = await argon2.hash(registerDto.password);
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
        token: otp,
        expiresAt,
      },
    });

    // Send Verification OTP Email
    await this.emailService.sendVerificationEmail(user.email, otp);

    // exclude password
    const { passwordHash, ...result } = user;
    return result;
  }

  async verifyOtp(email: string, otp: string) {
    const verificationToken = await this.prisma.verificationToken.findFirst({
      where: { email, token: otp.trim() },
    });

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

  async verifyEmail(token: string) {
    const verificationToken = await this.prisma.verificationToken.findUnique({
      where: { token },
    });

    if (!verificationToken) {
      throw new NotFoundException('Verification token not found or invalid');
    }

    if (new Date() > verificationToken.expiresAt) {
      // Clean up expired token
      await this.prisma.verificationToken.delete({
        where: { token },
      });
      throw new BadRequestException('Verification token has expired');
    }

    // Mark user as verified
    const user = await this.prisma.user.update({
      where: { email: verificationToken.email },
      data: { emailVerified: true },
    });

    // Clean up used token
    await this.prisma.verificationToken.delete({
      where: { token },
    });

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

  async login(loginDto: LoginDto, meta?: RequestMeta) {
    const user = await this.usersService.user({ email: loginDto.email });
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // If passwordHash is null, they must use OAuth
    if (!user.passwordHash) {
      throw new UnauthorizedException(
        'Please log in using your Google or GitHub account',
      );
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
    const { email, firstName, lastName, avatarUrl, providerId, accessToken } =
      oauthUser;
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

  async resendVerificationEmail(email: string) {
    const user = await this.usersService.user({ email });
    if (!user) return; // Silently do nothing for security

    if (user.emailVerified) {
      throw new ConflictException('Email is already verified');
    }

    // Delete old tokens for this email
    await this.prisma.verificationToken.deleteMany({
      where: { email },
    });

    // Generate new 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

    await this.prisma.verificationToken.create({
      data: { email, token: otp, expiresAt },
    });

    await this.emailService.sendVerificationEmail(email, otp);
  }

  async forgotPassword(email: string) {
    // Always return success to avoid revealing if email exists
    const user = await this.usersService.user({ email });
    if (!user) return; // Silently do nothing

    // Delete any existing reset tokens for this email
    await this.prisma.passwordResetToken.deleteMany({ where: { email } });

    // Generate a 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 min expiry

    await this.prisma.passwordResetToken.create({
      data: { email, token: otp, expiresAt },
    });

    await this.emailService.sendPasswordResetEmail(email, otp);
  }

  async resetPassword(
    codeOrToken: string,
    newPassword: string,
    email?: string,
  ) {
    const cleanCode = (codeOrToken || '').trim();
    const resetToken = email
      ? await this.prisma.passwordResetToken.findFirst({
          where: { email, token: cleanCode },
        })
      : await this.prisma.passwordResetToken.findUnique({
          where: { token: cleanCode },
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

    const hashedPassword = await argon2.hash(newPassword);

    await this.prisma.user.update({
      where: { email: resetToken.email },
      data: { passwordHash: hashedPassword },
    });

    // Delete token so it can't be reused and revoke existing active sessions
    await this.prisma.passwordResetToken.deleteMany({
      where: { email: resetToken.email },
    });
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
      data.avatarUrl = avatarUrl ? avatarUrl.trim() : null;
    }
    if (defaultOrganizationId !== undefined) {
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

    const hashedPassword = await argon2.hash(newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: hashedPassword },
    });
    await this.prisma.refreshToken
      ?.updateMany?.({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      ?.catch(() => undefined);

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

  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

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
          select: { containerId: true, containerIds: true },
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
              select: { containerId: true },
            })
            ?.catch(() => []) ?? []
        : [],
      soloOrgIds.length > 0
        ? (this.prisma as any).backgroundWorker
            ?.findMany?.({
              where: { organizationId: { in: soloOrgIds } },
              select: { pid: true },
            })
            ?.catch(() => []) ?? []
        : [],
    ]);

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
    const workerPids = (workers || [])
      .map((w: any) => w.pid)
      .filter((pid: any): pid is number => typeof pid === 'number' && pid > 0);
    const bucketNames = (buckets || [])
      .map((b: any) => b.name)
      .filter((n: any): n is string => typeof n === 'string' && n.length > 0);

    return { containerIds, workerPids, bucketNames };
  }

  private async cleanupDeletedAccountResources(targets: {
    containerIds: string[];
    workerPids: number[];
    bucketNames: string[];
  }) {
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
    const clean = (code || '').trim();
    if (!/^\d{6}$/.test(clean)) return false;
    for (const offset of [-1, 0, 1]) {
      if (this.generateTotpCode(secretBase32, offset) === clean) {
        return true;
      }
    }
    return false;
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

  async enableTwoFactor(userId: string, secret: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    if (!this.verifyTotpCode(secret, code)) {
      throw new BadRequestException('Invalid 6-digit verification code.');
    }

    const backupCodes = Array.from({ length: 8 }, () =>
      `${crypto.randomBytes(2).toString('hex')}-${crypto.randomBytes(2).toString('hex')}`.toUpperCase(),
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

  async listSessions(userId: string) {
    const now = new Date();
    return this.prisma.refreshToken.findMany({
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
