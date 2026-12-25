import { Module } from '@nestjs/common';
import { AuthService } from './auth.service';
import { UsersModule } from '../users/users.module';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { ApiKeysController } from './api-keys/api-keys.controller';
import { ApiKeysService } from './api-keys/api-keys.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './strategies/google.strategy';
import { GithubStrategy } from './strategies/github.strategy';
import { GoogleOauthGuard } from './guards/google-oauth.guard';
import { GithubOauthGuard } from './guards/github-oauth.guard';
import { resolveJwtSecret } from '../common/config/secrets';

@Module({
  imports: [
    UsersModule,
    PassportModule,
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: resolveJwtSecret(),
        signOptions: {
          expiresIn: (process.env.JWT_ACCESS_EXPIRES_IN ||
            process.env.JWT_EXPIRES_IN ||
            '15m') as any,
        },
      }),
    }),
  ],
  providers: [
    AuthService,
    ApiKeysService,
    JwtStrategy,
    GoogleStrategy,
    GithubStrategy,
    GoogleOauthGuard,
    GithubOauthGuard,
  ],
  controllers: [AuthController, ApiKeysController],
  exports: [AuthService, ApiKeysService],
})
export class AuthModule {}
