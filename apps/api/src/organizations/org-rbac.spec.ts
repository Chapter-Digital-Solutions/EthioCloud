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
        findUnique: jest.fn(() => Promise.resolve(null)),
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
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(invitations[where.token] || null),
        ),
        update: jest.fn(({ where, data }) => {
          const row = Object.values(invitations).find((i) => i.id === where.id);
          if (row) Object.assign(row, data);
          return Promise.resolve(row);
        }),
      },
    };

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
  ): ExecutionContext {
    const handler = controllerClass.prototype[methodName];
    return {
      getHandler: () => handler,
      getClass: () => controllerClass,
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: userId },
          headers: { 'x-organization-id': orgId },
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
});
