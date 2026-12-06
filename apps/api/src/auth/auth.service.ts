import {
  Injectable,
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
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';
import { ActivityService } from '../activity/activity.service';
import { EncryptionService } from '../common/crypto/encryption.service';

@Injectable()
export class AuthService {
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
  }

  private async issueSession(user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    role: string;
    emailVerified: boolean;
  }) {
    await this.ensurePersonalOrganization(user);
    const payload = { email: user.email, sub: user.id, role: user.role };
    const access_token = this.jwtService.sign(payload);

    const refresh_token = crypto.randomBytes(48).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashRefreshToken(refresh_token),
        expiresAt,
      },
    });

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

  async refreshAccessToken(refreshToken: string) {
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

    return this.issueSession(existing.user);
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

  async register(registerDto: RegisterDto) {
    await this.assertSignupAllowed(registerDto.email);

    const existingUser = await this.usersService.user({
      email: registerDto.email,
    });
    if (existingUser) {
      throw new ConflictException('User with this email already exists');
    }

    const hashedPassword = await argon2.hash(registerDto.password);

    const user = await this.usersService.createUser({
      firstName: registerDto.firstName,
      lastName: registerDto.lastName,
      email: registerDto.email,
      passwordHash: hashedPassword,
      role: 'USER',
      status: 'ACTIVE',
      emailVerified: false,
    });

    await this.ensurePersonalOrganization(user);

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

  async login(loginDto: LoginDto) {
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

    if (!user.emailVerified) {
      throw new ForbiddenException(
        'Please verify your email address before logging in.',
      );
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

  async validateOAuthUser(oauthUser: any, provider: string) {
    const { email, firstName, lastName, avatarUrl, providerId, accessToken } =
      oauthUser;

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
      return this.issueSession(linkedUser);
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

    // Delete token so it can't be reused
    await this.prisma.passwordResetToken.deleteMany({
      where: { email: resetToken.email },
    });

    return { message: 'Password reset successful. You can now log in.' };
  }

  async getProfileWithAccounts(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { accounts: { select: { provider: true, createdAt: true } } },
    });
    if (!user) throw new NotFoundException('User not found');
    const { passwordHash, ...safeUser } = user;
    return {
      ...safeUser,
      hasPassword: Boolean(passwordHash),
      linkedProviders: user.accounts.map((a) => a.provider),
    };
  }

  async updateProfile(userId: string, firstName: string, lastName: string) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      },
    });
    const { passwordHash, ...safeUser } = user;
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

    await this.prisma.$transaction(async (tx) => {
      for (const transfer of orgsToTransfer) {
        await tx.organization.update({
          where: { id: transfer.orgId },
          data: { ownerId: transfer.newOwnerId },
        });
      }

      if (soloOrgIds.length > 0) {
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
        await tx.organization.deleteMany({
          where: { id: { in: soloOrgIds } },
        });
      }

      await tx.project.deleteMany({ where: { ownerId: userId } });
      await tx.databaseInstance.deleteMany({ where: { ownerId: userId } });
      await tx.storageBucket.deleteMany({ where: { ownerId: userId } });
      await tx.subscription.deleteMany({ where: { userId } });
      await tx.paymentTransaction.deleteMany({ where: { userId } });
      await tx.notification.deleteMany({ where: { userId } });
      await tx.oAuthAccount.deleteMany({ where: { userId } });
      await tx.refreshToken.deleteMany({ where: { userId } });
      await tx.user.delete({ where: { id: userId } });
    });

    return { message: 'Account deleted successfully.' };
  }
}
