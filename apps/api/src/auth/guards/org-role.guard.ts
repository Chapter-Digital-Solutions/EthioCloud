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

export const SKIP_ORG_CONTEXT_KEY = 'skip_org_context';
export const SkipOrgContext = () => SetMetadata(SKIP_ORG_CONTEXT_KEY, true);

export const ORG_PARAM_KEY = 'org_param';
export const OrgFromParam = (paramName = 'id') =>
  SetMetadata(ORG_PARAM_KEY, paramName);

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
    const skipOrgContext = this.reflector.getAllAndOverride<boolean>(
      SKIP_ORG_CONTEXT_KEY,
      [context.getHandler(), context.getClass()],
    );
    const orgParamName = this.reflector.getAllAndOverride<string>(
      ORG_PARAM_KEY,
      [context.getHandler(), context.getClass()],
    );

    const req = context.switchToHttp().getRequest();
    const userId: string | undefined = req.user?.id;
    if (!userId) {
      throw new ForbiddenException('Authentication required.');
    }

    if (skipOrgContext && (!requiredRoles || requiredRoles.length === 0)) {
      // Org-context-free routes (list/create org, accept invite) are
      // interactive-session only; API keys must never reach them.
      if (req.user?.apiKeyId) {
        throw new ForbiddenException(
          'API keys are not permitted to access this endpoint.',
        );
      }
      return true;
    }

    const isOrganizationsRoute =
      Boolean(orgParamName) ||
      Boolean(req.baseUrl?.includes('/organizations')) ||
      Boolean(req.route?.path?.includes('organizations')) ||
      context.getClass()?.name === 'OrganizationsController';

    const paramKey = orgParamName || 'id';
    const paramOrgId = isOrganizationsRoute
      ? req.params?.[paramKey]
      : undefined;

    const headerOrgId = req.headers?.['x-organization-id'];
    const normalizedHeaderOrgId = Array.isArray(headerOrgId)
      ? headerOrgId[0]
      : headerOrgId;

    // On organization-parameterized routes (/organizations/:id/...), the path param
    // MUST take precedence over x-organization-id to prevent cross-tenant RBAC bypass.
    const requestedOrgId = paramOrgId
      ? String(paramOrgId)
      : normalizedHeaderOrgId
        ? String(normalizedHeaderOrgId)
        : undefined;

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
      try {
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
      } catch (err: any) {
        if (err?.code !== 'P2002') throw err;
        membership = await this.prisma.organizationMember.findFirst({
          where: { userId },
          orderBy: { joinedAt: 'asc' },
        });
        if (!membership) throw err;
      }
    }

    if (!['OWNER', 'DEVELOPER', 'VIEWER'].includes(membership.role)) {
      throw new ForbiddenException('Invalid organization role.');
    }
    req.organizationId = membership.organizationId;
    req.orgRole = membership.role as OrgRole;

    const isLeaveOrgRoute =
      isOrganizationsRoute &&
      (req.route?.path?.includes('leave') ||
        String(req.originalUrl || req.url || '').includes('/leave'));

    // Enforce workspace-wide 2FA requirement for interactive users when enabled
    // Always allow users to leave an organization so lack of 2FA cannot trap them.
    if (!req.user?.apiKeyId && !isLeaveOrgRoute) {
      const orgPolicy = await this.prisma.organization?.findUnique({
        where: { id: membership.organizationId },
        select: { require2fa: true, suspendedAt: true, suspendReason: true },
      });
      const method = String(req.method || 'GET').toUpperCase();
      if ((orgPolicy as any)?.suspendedAt && method !== 'GET' && method !== 'HEAD') {
        throw new ForbiddenException(
          `This workspace is suspended by the platform administrator${(orgPolicy as any).suspendReason ? `: ${(orgPolicy as any).suspendReason}` : ''}. Contact support to appeal.`,
        );
      }
      if (orgPolicy?.require2fa) {
        const memberUser = await this.prisma.user?.findUnique({
          where: { id: userId },
          select: { twoFactorEnabled: true },
        });
        if (!memberUser?.twoFactorEnabled) {
          throw new ForbiddenException(
            'This workspace enforces Two-Factor Authentication (2FA). Please enable 2FA in Settings -> Security to continue.',
          );
        }
      }
    }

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
