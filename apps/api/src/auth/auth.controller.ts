import {
  Controller,
  Post,
  Patch,
  Delete,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  Request,
  UseGuards,
  Query,
  Res,
  Param,
  BadRequestException,
  OnModuleDestroy,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SharedEphemeralStore } from '../common/guards/rate-limit.helper';
import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MinLength,
  MaxLength,
} from 'class-validator';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { GoogleOauthGuard } from './guards/google-oauth.guard';
import { GithubOauthGuard } from './guards/github-oauth.guard';
import { OAUTH_LINK_COOKIE, sanitizeNextPath } from './guards/oauth-base.guard';
import { AuthRateLimitGuard } from './guards/rate-limit.guard';
import { extractRequestMeta } from '../common/util/request-meta.util';

class VerifyTwoFactorLoginDto {
  @IsString()
  @IsNotEmpty()
  twoFactorToken: string;

  @IsString()
  @IsNotEmpty()
  code: string;

  @IsBoolean()
  @IsOptional()
  remember?: boolean;
}

class OAuthExchangeDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsBoolean()
  @IsOptional()
  remember?: boolean;
}

class VerifyOtpDto {
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsString()
  @IsNotEmpty()
  otp: string;
}

class RefreshTokenDto {
  @IsString()
  @IsOptional()
  refreshToken?: string;
}

class LogoutDto {
  @IsString()
  @IsOptional()
  refreshToken?: string;
}

class UpdateProfileDto {
  @IsString()
  @IsNotEmpty()
  firstName: string;

  @IsString()
  @IsNotEmpty()
  lastName: string;

  @IsString()
  @IsOptional()
  avatarUrl?: string;

  @IsString()
  @IsOptional()
  defaultOrganizationId?: string;
}

class EnableTwoFactorDto {
  @IsString()
  @IsNotEmpty()
  secret: string;

  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsOptional()
  password?: string;

  @IsString()
  @IsOptional()
  currentCode?: string;

  @IsBoolean()
  @IsOptional()
  remember?: boolean;
}

class ChangePasswordDto {
  @IsString()
  @IsOptional()
  currentPassword?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,}$/, {
    message:
      'Password must be at least 8 characters and include uppercase, lowercase, number, and special character',
  })
  @IsNotEmpty()
  newPassword: string;
}

class DeleteAccountDto {
  @IsString()
  @IsOptional()
  confirm?: string;

  @IsString()
  @IsOptional()
  password?: string;

  @IsString()
  @IsOptional()
  code?: string;
}

class EmailChangeRequestDto {
  @IsEmail() @IsNotEmpty() newEmail: string;
  @IsString() @IsOptional() password?: string;
  @IsString() @IsOptional() code?: string;
}

class EmailChangeConfirmDto {
  @IsEmail() @IsNotEmpty() newEmail: string;
  @IsString() @IsNotEmpty() @MaxLength(10) otp: string;
}

class NotificationPrefsDto {
  @IsBoolean() @IsOptional() emailBilling?: boolean;
  @IsBoolean() @IsOptional() emailSupport?: boolean;
  @IsBoolean() @IsOptional() emailSecurity?: boolean;
  @IsBoolean() @IsOptional() emailProduct?: boolean;
}

class DisableTwoFactorDto {
  @IsString()
  @IsOptional()
  password?: string;

  @IsString()
  @IsOptional()
  code?: string;
}

@Controller('auth')
export class AuthController implements OnModuleDestroy {
  private readonly oauthCodes = new SharedEphemeralStore<any>('oauth-codes');

  constructor(
    private authService: AuthService,
    private jwtService: JwtService,
  ) {}

  async onModuleDestroy() {
    await this.oauthCodes.close();
  }

  private async createOAuthCode(data: any): Promise<string> {
    const code = crypto.randomBytes(24).toString('hex');
    await this.oauthCodes.setOnce(code, data, 60_000);
    return code;
  }

  @UseGuards(AuthRateLimitGuard)
  @Post('register')
  async register(@Body() registerDto: RegisterDto) {
    const user = await this.authService.register(registerDto);
    return {
      success: true,
      message: 'Registration successful',
      data: user,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @Get('verify')
  async verify(
    @Query('token') token: string,
    @Query('email') email?: string,
  ) {
    const data = await this.authService.verifyEmail(token, email);
    return {
      success: true,
      message: 'Email verified successfully',
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('verify-otp')
  async verifyOtp(
    @Body() dto: VerifyOtpDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const data: any = await this.authService.verifyOtp(dto.email, dto.otp);
    if (data?.requiresTwoFactor) {
      return {
        success: true,
        message: 'Two-factor authentication required',
        data: {
          requiresTwoFactor: true,
          twoFactorToken: data.twoFactorToken,
        },
        timestamp: new Date().toISOString(),
      };
    }
    if (data?.access_token && data?.refresh_token) {
      this.setAuthCookies(res, data.access_token, data.refresh_token);
    }
    return {
      success: true,
      message: 'Email verified successfully',
      data: { user: data.user },
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('resend-verification')
  async resendVerification(@Body() dto: ResendVerificationDto) {
    await this.authService.resendVerificationEmail(dto.email);
    return {
      success: true,
      message:
        'If that email is registered and unverified, a new link has been sent.',
      timestamp: new Date().toISOString(),
    };
  }

  private setAuthCookies(
    res: any,
    accessToken: string,
    refreshToken: string,
    remember = true,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const baseOpts = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: isProd,
      path: '/',
    };
    // Omit maxAge when remember=false so cookies behave as browser-session cookies
    res.cookie('access_token', accessToken, {
      ...baseOpts,
      ...(remember ? { maxAge: 24 * 60 * 60 * 1000 } : {}),
    });
    res.cookie('refresh_token', refreshToken, {
      ...baseOpts,
      ...(remember ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}),
    });
    res.cookie('semay_remember', remember ? '1' : '0', {
      ...baseOpts,
      ...(remember ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}),
    });
  }

  private clearAuthCookies(res: any) {
    const isProd = process.env.NODE_ENV === 'production';
    const baseOpts = {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: isProd,
      path: '/',
    };
    res.clearCookie('access_token', baseOpts);
    res.clearCookie('refresh_token', baseOpts);
    res.clearCookie('semay_remember', baseOpts);
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('login')
  async login(
    @Request() req: any,
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const data = await this.authService.login(
      loginDto,
      extractRequestMeta(req),
    );
    if (!('access_token' in data)) {
      return {
        success: true,
        message: 'Two-factor authentication required',
        data: {
          requiresTwoFactor: true,
          twoFactorToken: data.twoFactorToken,
        },
        timestamp: new Date().toISOString(),
      };
    }
    this.setAuthCookies(
      res,
      data.access_token,
      data.refresh_token,
      loginDto.remember !== false,
    );
    return {
      success: true,
      message: 'Login successful',
      data: { user: data.user },
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('login/2fa')
  async verifyTwoFactorLogin(
    @Request() req: any,
    @Body() dto: VerifyTwoFactorLoginDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const data = await this.authService.completeTwoFactorLogin(
      dto.twoFactorToken,
      dto.code,
      extractRequestMeta(req),
    );
    this.setAuthCookies(
      res,
      data.access_token,
      data.refresh_token,
      dto.remember !== false,
    );
    return {
      success: true,
      message: 'Login successful',
      data: { user: data.user },
      timestamp: new Date().toISOString(),
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('refresh')
  async refresh(
    @Request() req: any,
    @Body() dto: RefreshTokenDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const token = req?.cookies?.refresh_token || dto?.refreshToken;
    if (!token) {
      throw new BadRequestException('Refresh token is required.');
    }
    const data = await this.authService.refreshAccessToken(
      token,
      extractRequestMeta(req),
    );
    const persist = req?.cookies?.semay_remember !== '0';
    this.setAuthCookies(res, data.access_token, data.refresh_token, persist);
    return {
      success: true,
      message: 'Token refreshed',
      data: { user: data.user },
      timestamp: new Date().toISOString(),
    };
  }

  @HttpCode(HttpStatus.OK)
  @Post('logout')
  async logout(
    @Request() req: any,
    @Body() dto: LogoutDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const token = req?.cookies?.refresh_token || dto?.refreshToken;
    const result = await this.authService.logout(token);
    this.clearAuthCookies(res);
    return {
      success: true,
      message: result.message,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Get('profile')
  async getProfile(@Request() req: any) {
    const data = await this.authService.getProfileWithAccounts(req.user.id);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(JwtAuthGuard)
  @Patch('profile')
  async updateProfile(@Request() req: any, @Body() dto: UpdateProfileDto) {
    const data = await this.authService.updateProfile(
      req.user.id,
      dto.firstName,
      dto.lastName,
      dto.avatarUrl,
      dto.defaultOrganizationId,
    );
    return {
      success: true,
      message: 'Profile updated',
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @Post('2fa/setup')
  async setupTwoFactor(@Request() req: any) {
    return this.authService.setupTwoFactor(req.user.id);
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @Post('2fa/enable')
  async enableTwoFactor(@Request() req: any, @Body() dto: EnableTwoFactorDto) {
    return this.authService.enableTwoFactor(req.user.id, dto.secret, dto.code, {
      password: dto.password,
      currentCode: dto.currentCode,
    });
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @Post('2fa/disable')
  async disableTwoFactor(
    @Request() req: any,
    @Body() dto?: DisableTwoFactorDto,
  ) {
    return this.authService.disableTwoFactor(req.user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Get('sessions')
  async listSessions(@Request() req: any) {
    return this.authService.listSessions(req.user.id, req.user.sid);
  }

  @UseGuards(JwtAuthGuard)
  @Post('sessions/revoke-others')
  async revokeOtherSessions(@Request() req: any) {
    return this.authService.revokeOtherSessions(req.user.id, req.user.sid);
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('email/change')
  async requestEmailChange(@Request() req: any, @Body() dto: EmailChangeRequestDto) {
    return this.authService.requestEmailChange(req.user.id, dto.newEmail, {
      password: dto.password,
      code: dto.code,
    });
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('email/change/confirm')
  async confirmEmailChange(
    @Request() req: any,
    @Body() dto: EmailChangeConfirmDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const result = await this.authService.confirmEmailChange(req.user.id, dto.newEmail, dto.otp);
    this.clearAuthCookies(res);
    return result;
  }

  @UseGuards(JwtAuthGuard)
  @Get('notification-preferences')
  async getNotificationPreferences(@Request() req: any) {
    return this.authService.getNotificationPreferences(req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Patch('notification-preferences')
  async updateNotificationPreferences(@Request() req: any, @Body() dto: NotificationPrefsDto) {
    return this.authService.updateNotificationPreferences(req.user.id, dto as any);
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @Get('account/export')
  async exportAccountData(@Request() req: any, @Res() res: any) {
    const data = await this.authService.exportAccountData(req.user.id);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="semay-account-export.json"',
    );
    res.send(JSON.stringify(data, null, 2));
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('2fa/backup-codes/regenerate')
  async regenerateBackupCodes(@Request() req: any, @Body() dto?: DisableTwoFactorDto) {
    return this.authService.regenerateBackupCodes(req.user.id, dto);
  }

  @UseGuards(JwtAuthGuard)
  @Delete('sessions/:sessionId')
  async revokeSession(
    @Request() req: any,
    @Param('sessionId') sessionId: string,
  ) {
    return this.authService.revokeSession(req.user.id, sessionId);
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('change-password')
  async changePassword(@Request() req: any, @Body() dto: ChangePasswordDto) {
    const result = await this.authService.changePassword(
      req.user.id,
      dto.newPassword,
      dto.currentPassword,
    );
    return {
      success: true,
      message: result.message,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(JwtAuthGuard)
  @UseGuards(JwtAuthGuard)
  @Delete('oauth/:provider')
  async unlinkOAuth(@Request() req: any, @Param('provider') provider: string) {
    const result = await this.authService.unlinkOAuthProvider(
      req.user.id,
      provider,
    );
    return {
      success: true,
      message: result.message,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(JwtAuthGuard, AuthRateLimitGuard)
  @Delete('account')
  async deleteAccount(
    @Request() req: any,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const result = await this.authService.deleteAccount(req.user.id, dto);
    res.clearCookie('access_token', { path: '/' });
    res.clearCookie('refresh_token', { path: '/' });
    return {
      success: true,
      message: result.message,
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('forgot-password')
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.authService.forgotPassword(dto.email);
    return {
      success: true,
      // Always return the same message to prevent email enumeration
      message: 'If that email is registered, a reset link has been sent.',
      timestamp: new Date().toISOString(),
    };
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('reset-password')
  async resetPassword(@Body() dto: ResetPasswordDto) {
    const code = dto.otp || dto.token || '';
    const result = await this.authService.resetPassword(
      code,
      dto.newPassword,
      dto.email,
    );
    return {
      success: true,
      message: result.message,
      timestamp: new Date().toISOString(),
    };
  }

  private async handleOAuthCallback(
    req: any,
    res: any,
    provider: 'GOOGLE' | 'GITHUB',
  ) {
    const frontendUrl = (
      process.env.FRONTEND_URL || 'http://localhost:3000'
    )
      .split(',')[0]
      .trim()
      .replace(/\/+$/, '');
    const linkToken = req?.cookies?.[OAUTH_LINK_COOKIE];
    res.clearCookie(OAUTH_LINK_COOKIE, { path: '/' });

    if (linkToken) {
      let nextPath = '/settings';
      try {
        const decoded = this.jwtService.verify(linkToken);
        if (decoded?.purpose !== 'oauth_link' || !decoded?.linkUserId) {
          throw new BadRequestException('Invalid OAuth link session.');
        }
        nextPath = sanitizeNextPath(decoded.next, '/settings');
        await this.authService.linkOAuthAccount(
          decoded.linkUserId,
          req.user,
          provider,
        );
        const sep = nextPath.includes('?') ? '&' : '?';
        return res.redirect(
          `${frontendUrl}${nextPath}${sep}oauth_linked=${provider.toLowerCase()}`,
        );
      } catch (err: any) {
        const msg = err?.message || `Failed to connect ${provider} account.`;
        const sep = nextPath.includes('?') ? '&' : '?';
        return res.redirect(
          `${frontendUrl}${nextPath}${sep}oauth_error=${encodeURIComponent(msg)}`,
        );
      }
    }

    try {
      const data = await this.authService.validateOAuthUser(
        req.user,
        provider,
        extractRequestMeta(req),
      );
      const code = await this.createOAuthCode(data);
      return res.redirect(
        `${frontendUrl}/verify-email?code=${code}&oauth=true`,
      );
    } catch (err: any) {
      const msg = err?.message || `${provider} sign-in failed.`;
      return res.redirect(
        `${frontendUrl}/login?oauth_error=${encodeURIComponent(msg)}`,
      );
    }
  }

  @Get('google')
  @UseGuards(GoogleOauthGuard)
  async googleAuth() {}

  @Get('google/callback')
  @UseGuards(GoogleOauthGuard)
  async googleAuthCallback(@Request() req: any, @Res() res: any) {
    return this.handleOAuthCallback(req, res, 'GOOGLE');
  }

  @Get('github')
  @UseGuards(GithubOauthGuard)
  async githubAuth() {}

  @Get('github/callback')
  @UseGuards(GithubOauthGuard)
  async githubAuthCallback(@Request() req: any, @Res() res: any) {
    return this.handleOAuthCallback(req, res, 'GITHUB');
  }

  @UseGuards(AuthRateLimitGuard)
  @HttpCode(HttpStatus.OK)
  @Post('oauth/exchange')
  async exchangeOAuthCode(
    @Body() dto: OAuthExchangeDto,
    @Res({ passthrough: true }) res: any,
  ) {
    const data = await this.oauthCodes.takeOnce(dto.code);
    if (!data) {
      throw new BadRequestException('OAuth login code is invalid or expired.');
    }
    if ('requiresTwoFactor' in data && data.requiresTwoFactor) {
      return {
        success: true,
        message: 'Two-factor authentication required',
        data: {
          requiresTwoFactor: true,
          twoFactorToken: data.twoFactorToken,
        },
        timestamp: new Date().toISOString(),
      };
    }
    this.setAuthCookies(
      res,
      data.access_token,
      data.refresh_token,
      dto.remember !== false,
    );
    return {
      success: true,
      message: 'OAuth login successful',
      data: { user: data.user },
      timestamp: new Date().toISOString(),
    };
  }
}
