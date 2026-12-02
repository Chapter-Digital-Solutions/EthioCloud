import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createOAuthGuard } from './oauth-base.guard';

@Injectable()
export class GithubOauthGuard extends createOAuthGuard('github') {
  constructor(jwtService: JwtService) {
    super(jwtService);
  }
}
