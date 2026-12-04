import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ensureLegacyResourcesBackfilled } from '../../common/workspace/workspace-scope';

export type OrgRole = 'OWNER' | 'DEVELOPER' | 'VIEWER';

export const ORG_ROLES_KEY = 'org_roles';
export const RequireRole = (...roles: OrgRole[]) =>
  SetMetadata(ORG_ROLES_KEY, roles);

@Injectable()
export class OrgRoleGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredRoles = this.reflector.getAllAndOverride<OrgRole[]>(
      ORG_ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.id;
    if (!userId) {
      throw new ForbiddenException('Authentication required.');
    }

    const headerOrgId = req.headers?.['x-organization-id'];
    const requestedOrgId = Array.isArray(headerOrgId)
      ? headerOrgId[0]
      : headerOrgId ||
        (req.baseUrl?.includes('/organizations') ||
        req.route?.path?.includes('organizations')
          ? req.params?.id
          : undefined);

    let membership = requestedOrgId
      ? await this.prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: String(requestedOrgId),
              userId,
            },
          },
        })
      : await this.prisma.organizationMember.findFirst({
          where: { userId },
          orderBy: { joinedAt: 'asc' },
        });

    if (!membership && requestedOrgId) {
      throw new ForbiddenException(
        'You are not a member of the selected organization.',
      );
    }

    // Auto-provision personal organization for legacy users without memberships
    if (!membership) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, firstName: true, email: true },
      });
      if (!user) {
        throw new ForbiddenException('User account not found.');
      }

      const baseSlug = (
        user.firstName ||
        user.email.split('@')[0] ||
        'workspace'
      )
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      const org = await this.prisma.organization.create({
        data: {
          ownerId: userId,
          name: `${user.firstName || 'Personal'}'s Workspace`,
          slug: `${baseSlug}-${userId.slice(0, 6)}`,
        },
      });
      membership = await this.prisma.organizationMember.create({
        data: {
          organizationId: org.id,
          userId,
          role: 'OWNER',
        },
      });
    }

    req.organizationId = membership.organizationId;
    req.orgRole = membership.role as OrgRole;

    // Ensure legacy resources (organizationId: null) are attached to the user's personal org
    await ensureLegacyResourcesBackfilled(this.prisma, userId);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    if (!requiredRoles.includes(membership.role as OrgRole)) {
      throw new ForbiddenException(
        `Insufficient organization role (${membership.role}). Required: ${requiredRoles.join(' or ')}.`,
      );
    }

    return true;
  }
}
