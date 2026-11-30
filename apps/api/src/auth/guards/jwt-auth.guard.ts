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

  private resolveRequiredScope(method: string, path: string): string | null {
    const cleanPath = (path || '').toLowerCase();
    const upperMethod = (method || 'GET').toUpperCase();

    if (cleanPath.includes('/projects')) {
      return upperMethod === 'GET' ? 'projects:read' : 'projects:deploy';
    }
    if (cleanPath.includes('/deployments')) {
      return upperMethod === 'GET' ? 'projects:read' : 'projects:deploy';
    }
    if (cleanPath.includes('/databases')) {
      return 'databases:read';
    }
    if (cleanPath.includes('/storage')) {
      return 'storage:write';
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

      const requiredScope = this.resolveRequiredScope(
        req.method,
        req.originalUrl || req.url,
      );
      if (requiredScope && !apiKey.scopes.includes(requiredScope)) {
        throw new ForbiddenException(
          `API key lacks required scope '${requiredScope}'.`,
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
