import * as path from 'path';
import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ApiKeysService } from '../api-keys/api-keys.service';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(@Optional() private readonly prisma?: PrismaService) {
    super();
  }

  private resolveRequiredScope(method: string, rawUrl: string): string | null {
    const rawPath = (rawUrl || '').split('?')[0].split('#')[0].toLowerCase();
    const normalizedPath = path.posix.normalize(rawPath || '/');
    if (normalizedPath.includes('..')) {
      return null;
    }

    const routePath = normalizedPath.replace(/^\/api\/v1(?=\/|$)/, '') || '/';
    const upperMethod = (method || 'GET').toUpperCase();

    const matchesPrefix = (prefix: string) =>
      routePath === prefix || routePath.startsWith(`${prefix}/`);

    const isRead = upperMethod === 'GET' || upperMethod === 'HEAD';
    if (matchesPrefix('/projects') || matchesPrefix('/deployments')) {
      return isRead ? 'projects:read' : 'projects:deploy';
    }
    if (matchesPrefix('/databases')) {
      return isRead ? 'databases:read' : 'databases:write';
    }
    if (matchesPrefix('/storage')) {
      return isRead ? 'storage:read' : 'storage:write';
    }
    return null;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const authHeader: string | undefined = req.headers?.authorization;

    if (
      authHeader &&
      authHeader.startsWith('Bearer smy_live_') &&
      this.prisma
    ) {
      const rawKey = authHeader.slice('Bearer '.length).trim();
      const keyHash = ApiKeysService.hashKey(rawKey);

      const apiKey = await this.prisma.apiKey.findUnique({
        where: { keyHash },
        include: {
          createdBy: {
            select: { id: true, email: true, role: true, status: true },
          },
        },
      });

      if (!apiKey || apiKey.revokedAt || apiKey.createdBy.status !== 'ACTIVE') {
        throw new UnauthorizedException('API key is invalid or revoked.');
      }
      if (apiKey.expiresAt && apiKey.expiresAt <= new Date()) {
        throw new UnauthorizedException('API key has expired.');
      }

      const requiredScope = this.resolveRequiredScope(
        req.method,
        req.originalUrl || req.url,
      );
      if (!requiredScope) {
        throw new ForbiddenException(
          'API keys are not permitted to access this endpoint.',
        );
      }
      // API keys are automation credentials: they may deploy/write within
      // scope but may never delete resources. Deletion requires an
      // interactive session.
      if ((req.method || '').toUpperCase() === 'DELETE') {
        throw new ForbiddenException(
          'API keys are not permitted to delete resources. Use an interactive session.',
        );
      }
      const writeImpliesRead: Record<string, string> = {
        'projects:read': 'projects:deploy',
        'databases:read': 'databases:write',
        'storage:read': 'storage:write',
      };
      const hasRequiredScope =
        apiKey.scopes.includes(requiredScope) ||
        (writeImpliesRead[requiredScope]
          ? apiKey.scopes.includes(writeImpliesRead[requiredScope])
          : false);
      if (!hasRequiredScope) {
        throw new ForbiddenException(
          `API key lacks required scope '${requiredScope}'.`,
        );
      }

      // The creator must still belong to the key's organization; removing a
      // member immediately neuters keys they created even before revocation
      // cleanup runs. (OrgRoleGuard re-checks role for the route as well.)
      const membership = await this.prisma.organizationMember
        ?.findUnique?.({
          where: {
            organizationId_userId: {
              organizationId: apiKey.organizationId,
              userId: apiKey.createdByUserId,
            },
          },
          select: { role: true },
        })
        .catch(() => null);
      if (membership === null && this.prisma.organizationMember) {
        throw new UnauthorizedException(
          'API key creator is no longer a member of this organization.',
        );
      }
      if (membership?.role === 'VIEWER') {
        throw new UnauthorizedException(
          'API key creator no longer has write access in this organization.',
        );
      }

      req.user = {
        id: apiKey.createdByUserId,
        email: apiKey.createdBy.email,
        role: apiKey.createdBy.role,
        apiKeyId: apiKey.id,
        apiKeyScopes: apiKey.scopes,
      };
      req.headers['x-organization-id'] = apiKey.organizationId;

      this.prisma.apiKey
        .update({
          where: { id: apiKey.id },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => {});

      return true;
    }

    return (await super.canActivate(context)) as boolean;
  }
}
