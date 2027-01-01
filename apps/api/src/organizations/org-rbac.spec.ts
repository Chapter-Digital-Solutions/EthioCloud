jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));

jest.mock('bullmq', () => ({
  Queue: class {},
  Job: class {},
}));

import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { OrgRoleGuard } from '../auth/guards/org-role.guard';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { ProjectsController } from '../projects/projects.controller';
import { DeploymentsController } from '../deployments/deployments.controller';
import { BillingController } from '../billing/billing.controller';

describe('Organization RBAC (OWNER, DEVELOPER, VIEWER)', () => {
  let guard: OrgRoleGuard;
  let reflector: Reflector;
  let prismaMock: any;
  let orgsService: OrganizationsService;

  const membersByKey: Record<string, any> = {
    'org-1:owner-1': {
      organizationId: 'org-1',
      userId: 'owner-1',
      role: 'OWNER',
    },
    'org-1:dev-1': {
      organizationId: 'org-1',
      userId: 'dev-1',
      role: 'DEVELOPER',
    },
    'org-1:viewer-1': {
      organizationId: 'org-1',
      userId: 'viewer-1',
      role: 'VIEWER',
    },
  };
  const invitations: Record<string, any> = {};

  beforeEach(() => {
    reflector = new Reflector();
    prismaMock = {
      organizationMember: {
        findUnique: jest.fn(({ where }) => {
          const key = `${where.organizationId_userId.organizationId}:${where.organizationId_userId.userId}`;
          return Promise.resolve(membersByKey[key] || null);
        }),
        findFirst: jest.fn(({ where }) => {
          const found = Object.values(membersByKey).find(
            (m) => m.userId === where.userId,
          );
          return Promise.resolve(found || null);
        }),
        upsert: jest.fn(({ where, create, update }) => {
          const key = `${where.organizationId_userId.organizationId}:${where.organizationId_userId.userId}`;
          membersByKey[key] = membersByKey[key]
            ? { ...membersByKey[key], ...update }
            : create;
          return Promise.resolve(membersByKey[key]);
        }),
      },
      organization: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(
            where.id === 'org-1'
              ? { id: 'org-1', name: 'Acme Ethiopia' }
              : null,
          ),
        ),
      },
      user: {
        findUnique: jest.fn(({ where }) => {
          const users: Record<string, any> = {
            'new-user-99': {
              id: 'new-user-99',
              email: 'newdev@semay.et',
              emailVerified: true,
              status: 'ACTIVE',
            },
            'wrong-user-1': {
              id: 'wrong-user-1',
              email: 'wrong@semay.et',
              emailVerified: true,
              status: 'ACTIVE',
            },
          };
          return Promise.resolve(users[where.id] || null);
        }),
      },
      organizationInvitation: {
        create: jest.fn(({ data }) => {
          const row = {
            id: `inv-${Object.keys(invitations).length + 1}`,
            ...data,
          };
          invitations[data.token] = row;
          return Promise.resolve(row);
        }),
        findMany: jest.fn(({ where, select }) => {
          const rows = Object.values(invitations).filter(
            (i) => i.organizationId === where.organizationId && !i.acceptedAt,
          );
          if (!select) return Promise.resolve(rows);
          return Promise.resolve(
            rows.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(([key]) => Boolean(select[key])),
              ),
            ),
          );
        }),
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(invitations[where.token] || null),
        ),
        findFirst: jest.fn(({ where }) => {
          if (where.token) {
            const candidates = where.token.in || [where.token];
            const row = candidates
              .map((t: string) => invitations[t])
              .find(Boolean);
            return Promise.resolve(
              row
                ? {
                    ...row,
                    organization: { id: 'org-1', name: 'Acme Ethiopia' },
                  }
                : null,
            );
          }
          return Promise.resolve(null); // no pending duplicate
        }),
        updateMany: jest.fn(({ where, data }) => {
          const row = Object.values(invitations).find(
            (i) => i.id === where.id && !i.acceptedAt,
          );
          if (!row) return Promise.resolve({ count: 0 });
          Object.assign(row, data);
          return Promise.resolve({ count: 1 });
        }),
        update: jest.fn(({ where, data }) => {
          const row = Object.values(invitations).find((i) => i.id === where.id);
          if (row) Object.assign(row, data);
          return Promise.resolve(row);
        }),
      },
    };
    prismaMock.organizationMember.create = jest.fn(({ data }) => {
      const key = `${data.organizationId}:${data.userId}`;
      membersByKey[key] = { id: `mem-${key}`, ...data };
      return Promise.resolve(membersByKey[key]);
    });
    prismaMock.organizationMember.findMany = jest.fn(({ where }) =>
      Promise.resolve(
        Object.values(membersByKey).filter(
          (m) => m.organizationId === where.organizationId,
        ),
      ),
    );

    guard = new OrgRoleGuard(reflector, prismaMock);
    orgsService = new OrganizationsService(prismaMock, {
      sendOrganizationInviteEmail: jest.fn().mockResolvedValue(undefined),
    } as any);
  });

  function mockContext(
    controllerClass: any,
    methodName: string,
    userId: string,
    orgId = 'org-1',
    headerOrgId = orgId,
  ): ExecutionContext {
    const handler = controllerClass.prototype[methodName];
    return {
      getHandler: () => handler,
      getClass: () => controllerClass,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: userId },
          headers: headerOrgId ? { 'x-organization-id': headerOrgId } : {},
          params: { id: orgId },
          baseUrl: '',
          route: { path: '' },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows OWNER to invite DEVELOPER and VIEWER and accept invitations', async () => {
    const canInvite = await guard.canActivate(
      mockContext(OrganizationsController, 'invite', 'owner-1'),
    );
    expect(canInvite).toBe(true);

    const invDev = await orgsService.inviteMember(
      'org-1',
      'newdev@semay.et',
      'DEVELOPER',
    );
    const invViewer = await orgsService.inviteMember(
      'org-1',
      'viewer@semay.et',
      'VIEWER',
    );
    expect(invDev.role).toBe('DEVELOPER');
    expect(invViewer.role).toBe('VIEWER');

    const accepted = await orgsService.acceptInvitation(
      'new-user-99',
      invDev.token,
    );
    expect(accepted.accepted).toBe(true);
    expect(accepted.member.role).toBe('DEVELOPER');
  });

  it('allows DEVELOPER to deploy & create projects, but blocks billing & member removal with 403', async () => {
    await expect(
      guard.canActivate(mockContext(ProjectsController, 'create', 'dev-1')),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        mockContext(DeploymentsController, 'triggerProjectDeployment', 'dev-1'),
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(mockContext(BillingController, 'checkout', 'dev-1')),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      guard.canActivate(
        mockContext(OrganizationsController, 'removeMember', 'dev-1'),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows VIEWER to read projects, but blocks project creation, deployment, and deletion with 403', async () => {
    await expect(
      guard.canActivate(mockContext(ProjectsController, 'findAll', 'viewer-1')),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(mockContext(ProjectsController, 'create', 'viewer-1')),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      guard.canActivate(
        mockContext(
          DeploymentsController,
          'triggerProjectDeployment',
          'viewer-1',
        ),
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      guard.canActivate(mockContext(ProjectsController, 'remove', 'viewer-1')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks cross-tenant RBAC bypass when x-organization-id differs from :id param', async () => {
    await expect(
      guard.canActivate(
        mockContext(
          OrganizationsController,
          'invite',
          'owner-1',
          'org-2',
          'org-1',
        ),
      ),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      guard.canActivate(
        mockContext(
          OrganizationsController,
          'getMembers',
          'owner-1',
          'org-2',
          'org-1',
        ),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('does not block list, create, or acceptInvite when x-organization-id is stale', async () => {
    await expect(
      guard.canActivate(
        mockContext(
          OrganizationsController,
          'list',
          'owner-1',
          '',
          'deleted-org-999',
        ),
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        mockContext(
          OrganizationsController,
          'create',
          'owner-1',
          '',
          'deleted-org-999',
        ),
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        mockContext(
          OrganizationsController,
          'acceptInvite',
          'owner-1',
          '',
          'deleted-org-999',
        ),
      ),
    ).resolves.toBe(true);
  });

  it('rejects invitation acceptance by a user with a different email and hides invite tokens from VIEWERs', async () => {
    const inv = await orgsService.inviteMember(
      'org-1',
      'newdev@semay.et',
      'DEVELOPER',
    );

    await expect(
      orgsService.acceptInvitation('wrong-user-1', inv.token),
    ).rejects.toThrow(ForbiddenException);

    const viewerResult = await orgsService.getMembers('org-1', 'VIEWER');
    expect(viewerResult.invitations).toHaveLength(0);

    const ownerResult = await orgsService.getMembers('org-1', 'OWNER');
    expect(ownerResult.invitations.length).toBeGreaterThan(0);
    // Tokens are hashed at rest and never readable back, even by OWNERs.
    expect(ownerResult.invitations[0]).not.toHaveProperty('token');
  });

  it('enforces organization require2fa policy in OrgRoleGuard for users without 2FA enabled', async () => {
    prismaMock.organization.findUnique.mockResolvedValueOnce({
      id: 'org-1',
      require2fa: true,
    });
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'dev-1',
      twoFactorEnabled: false,
    });

    await expect(
      guard.canActivate(
        mockContext(ProjectsController, 'findAll', 'dev-1', 'org-1'),
      ),
    ).rejects.toThrow(ForbiddenException);

    prismaMock.organization.findUnique.mockResolvedValueOnce({
      id: 'org-1',
      require2fa: true,
    });
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'dev-1',
      twoFactorEnabled: true,
    });

    await expect(
      guard.canActivate(
        mockContext(ProjectsController, 'findAll', 'dev-1', 'org-1'),
      ),
    ).resolves.toBe(true);
  });
});
