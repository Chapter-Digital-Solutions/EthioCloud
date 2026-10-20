import { Injectable, UnauthorizedException, ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private prisma: PrismaService,
    private emailService: EmailService
  ) {}

  async register(registerDto: RegisterDto) {
    const existingUser = await this.usersService.user({ email: registerDto.email });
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

    // Generate Verification Token
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24); // Expires in 24 hours

    await this.prisma.verificationToken.create({
      data: {
        email: user.email,
        token,
        expiresAt,
      },
    });

    // Send Verification Email
    await this.emailService.sendVerificationEmail(user.email, token);

    // exclude password
    const { passwordHash, ...result } = user;
    return result;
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

    // Auto-login: issue JWT
    const payload = { email: user.email, sub: user.id, role: user.role };
    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        emailVerified: user.emailVerified,
      }
    };
  }

  async login(loginDto: LoginDto) {
    const user = await this.usersService.user({ email: loginDto.email });
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // If passwordHash is null, they must use OAuth
    if (!user.passwordHash) {
      throw new UnauthorizedException('Please log in using your Google or GitHub account');
    }

    const isPasswordValid = await argon2.verify(user.passwordHash, loginDto.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const payload = { email: user.email, sub: user.id, role: user.role };
    return {
      access_token: this.jwtService.sign(payload),
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        emailVerified: user.emailVerified,
      }
    };
  }

  async validateOAuthUser(oauthUser: any, provider: string) {
    const { email, firstName, lastName, avatarUrl, providerId, accessToken } = oauthUser;

    let user = await this.usersService.user({ email });

    if (!user) {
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
      if (!user.emailVerified) {
        user = await this.prisma.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
        });
      }
    }

    const oauthAccount = await this.prisma.oAuthAccount.findUnique({
      where: {
        provider_providerAccountId: {
          provider,
          providerAccountId: providerId,
        },
      },
    });

    if (!oauthAccount) {
      await this.prisma.oAuthAccount.create({
        data: {
          userId: user.id,
          provider,
          providerAccountId: providerId,
          accessToken: accessToken || null,
        },
      });
    } else if (accessToken) {
      await this.prisma.oAuthAccount.update({
        where: { id: oauthAccount.id },
        data: { accessToken },
      });
    }

    const payload = { email: user.email, sub: user.id, role: user.role };
    return {
      access_token: this.jwtService.sign(payload),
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

    // Generate new token
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 24);

    await this.prisma.verificationToken.create({
      data: { email, token, expiresAt },
    });

    await this.emailService.sendVerificationEmail(email, token);
  }

  async forgotPassword(email: string) {
    // Always return success to avoid revealing if email exists
    const user = await this.usersService.user({ email });
    if (!user) return; // Silently do nothing

    // Delete any existing reset tokens for this email
    await this.prisma.passwordResetToken.deleteMany({ where: { email } });

    // Generate a new reset token
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 1); // 1 hour expiry

    await this.prisma.passwordResetToken.create({
      data: { email, token, expiresAt },
    });

    await this.emailService.sendPasswordResetEmail(email, token);
  }

  async resetPassword(token: string, newPassword: string) {
    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { token },
    });

    if (!resetToken) {
      throw new NotFoundException('Reset token is invalid or has already been used.');
    }

    if (new Date() > resetToken.expiresAt) {
      await this.prisma.passwordResetToken.delete({ where: { token } });
      throw new BadRequestException('Reset token has expired. Please request a new one.');
    }

    const hashedPassword = await argon2.hash(newPassword);

    await this.prisma.user.update({
      where: { email: resetToken.email },
      data: { passwordHash: hashedPassword },
    });

    // Delete token so it can't be reused
    await this.prisma.passwordResetToken.delete({ where: { token } });

    return { message: 'Password reset successful. You can now log in.' };
  }
}
