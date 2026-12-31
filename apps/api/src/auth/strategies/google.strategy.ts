import { PassportStrategy } from '@nestjs/passport';
import { Strategy, VerifyCallback } from 'passport-google-oauth20';
import { Injectable } from '@nestjs/common';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor() {
    super({
      clientID: process.env.GOOGLE_CLIENT_ID || 'placeholder-google-client-id',
      clientSecret:
        process.env.GOOGLE_CLIENT_SECRET || 'placeholder-google-client-secret',
      callbackURL: `${process.env.API_URL || 'http://localhost:3001'}/api/v1/auth/google/callback`,
      scope: ['email', 'profile'],
    });
  }

  async validate(
    accessToken: string,
    refreshToken: string,
    profile: any,
    done: VerifyCallback,
  ): Promise<any> {
    const { name, emails, photos, id } = profile;
    const email = emails?.[0]?.value;
    if (!email) {
      return done(new Error('Google account did not return an email address.'));
    }
    const user = {
      email,
      emailVerified: profile?._json?.email_verified !== false,
      firstName: name?.givenName || '',
      lastName: name?.familyName || '',
      avatarUrl: photos?.[0]?.value || null,
      providerId: id,
    };
    done(null, user);
  }
}
