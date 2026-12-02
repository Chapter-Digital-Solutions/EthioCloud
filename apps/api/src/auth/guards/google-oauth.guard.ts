import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createOAuthGuard } from './oauth-base.guard';

@Injectable()
export class GoogleOauthGuard extends createOAuthGuard('google') {
  constructor(jwtService: JwtService) {
    super(jwtService);
  }
}
