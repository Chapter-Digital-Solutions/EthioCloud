import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-github2';
import { Injectable } from '@nestjs/common';

@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor() {
    super({
      clientID: process.env.GITHUB_CLIENT_ID || 'placeholder-github-client-id',
      clientSecret:
        process.env.GITHUB_CLIENT_SECRET || 'placeholder-github-client-secret',
      callbackURL: `${process.env.API_URL || 'http://localhost:3001'}/api/v1/auth/github/callback`,
      // 'repo' is required to clone private repositories for deploys; the token
      // is stored encrypted and only used against api.github.com / git clone.
      scope: ['user:email', 'repo'],
    });
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: any,
  ): Promise<any> {
    const { displayName, username, emails, photos, id } = profile;
    // Never fabricate an email: a made-up address can collide with a real
    // account. Prefer a verified primary email from the provider payload.
    const emailEntry =
      (emails || []).find((e: any) => e.primary && e.verified) ||
      (emails || []).find((e: any) => e.verified) ||
      (emails || [])[0];
    const email = emailEntry?.value;
    if (!email) {
      return done(
        new Error(
          'GitHub account has no accessible email. Make an email public or add a verified email on GitHub, then retry.',
        ),
      );
    }
    const nameParts = (displayName || username || '').split(' ');

    const user = {
      email,
      emailVerified: emailEntry?.verified !== false,
      username: username || '',
      firstName: nameParts[0] || '',
      lastName: nameParts.slice(1).join(' ') || '',
      avatarUrl: photos?.[0]?.value || null,
      providerId: id.toString(),
      accessToken,
    };
    done(null, user);
  }
}
