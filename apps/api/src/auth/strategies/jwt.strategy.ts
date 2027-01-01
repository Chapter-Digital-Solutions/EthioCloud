import { ExtractJwt, Strategy } from 'passport-jwt';
import { PassportStrategy } from '@nestjs/passport';
import { Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { UsersService } from '../../users/users.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveJwtSecret } from '../../common/config/secrets';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private usersService: UsersService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (req: Request) => req?.cookies?.access_token || null,
        ExtractJwt.fromAuthHeaderAsBearerToken(),
      ]),
      ignoreExpiration: false,
      secretOrKey: resolveJwtSecret(),
    });
  }

  async validate(payload: any) {
    // Purpose-scoped JWTs (2FA login challenge, OAuth link intent) are signed
    // with the same secret but must NEVER authenticate API requests.
    if (payload?.purpose && payload.purpose !== 'access') {
      throw new UnauthorizedException('Invalid token purpose.');
    }
    if (!payload?.sub) {
      throw new UnauthorizedException();
    }
    const user = await this.usersService.user({ id: payload.sub });
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException();
    }
    if (payload?.sid && this.prisma?.refreshToken) {
      const activeSession = await this.prisma.refreshToken.findFirst({
        where: {
          id: String(payload.sid),
          userId: user.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
      if (!activeSession) {
        throw new UnauthorizedException('Session has been revoked.');
      }
    }
    const {
      passwordHash,
      twoFactorSecret: _twoFactorSecret,
      twoFactorBackupCodes: _twoFactorBackupCodes,
      ...safeUser
    } = user as any;
    return { ...safeUser, sid: payload?.sid ? String(payload.sid) : undefined };
  }
}
