import { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthGuard } from '@nestjs/passport';

export const OAUTH_LINK_COOKIE = 'semay_oauth_link';

export function sanitizeNextPath(
  raw?: string | string[] | null,
  fallback = '/settings',
): string {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (
    typeof val === 'string' &&
    val.startsWith('/') &&
    !val.startsWith('//') &&
    !val.includes('\\') &&
    !/[\u0000-\u001f\u007f]/.test(val)
  ) {
    return val;
  }
  return fallback;
}

/**
 * Shared Passport OAuth guard that distinguishes login/signup from authenticated
 * provider linking (`?mode=link&next=/new`) using a signed httpOnly intent cookie.
 */
export function createOAuthGuard(strategy: 'github' | 'google') {
  class BaseOAuthGuard extends AuthGuard(strategy) {
    constructor(public readonly jwtService: JwtService) {
      super();
    }

    getAuthenticateOptions(context: ExecutionContext) {
      if (strategy === 'google') {
        return { prompt: 'select_account' };
      }
      return undefined;
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
      const req = context.switchToHttp().getRequest();
      const res = context.switchToHttp().getResponse();
      const isCallback =
        req.path?.includes('/callback') ||
        Boolean(req.query?.code) ||
        Boolean(req.query?.error);

      if (!isCallback) {
        const mode = Array.isArray(req.query?.mode)
          ? req.query.mode[0]
          : req.query?.mode;
        const safeNext = sanitizeNextPath(req.query?.next, '/settings');
        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
        const isProd = process.env.NODE_ENV === 'production';

        if (mode === 'link') {
          const accessToken = req.cookies?.access_token;
          if (!accessToken) {
            res.redirect(
              `${frontendUrl}/login?next=${encodeURIComponent(safeNext)}`,
            );
            return false;
          }

          try {
            const payload = this.jwtService.verify(accessToken);
            if (
              !payload?.sub ||
              (payload.purpose && payload.purpose !== 'access')
            ) {
              res.redirect(
                `${frontendUrl}/login?next=${encodeURIComponent(safeNext)}`,
              );
              return false;
            }

            const linkToken = this.jwtService.sign(
              {
                purpose: 'oauth_link',
                linkUserId: payload.sub,
                next: safeNext,
              },
              { expiresIn: '10m' },
            );

            res.cookie(OAUTH_LINK_COOKIE, linkToken, {
              httpOnly: true,
              sameSite: 'lax',
              secure: isProd,
              path: '/',
              maxAge: 10 * 60 * 1000,
            });
          } catch {
            res.redirect(
              `${frontendUrl}/login?next=${encodeURIComponent(safeNext)}`,
            );
            return false;
          }
        } else {
          res.clearCookie(OAUTH_LINK_COOKIE, { path: '/' });
        }
      }

      return (await super.canActivate(context)) as boolean;
    }
  }

  return BaseOAuthGuard;
}
