import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { OrganizationsService } from './organizations.service';

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

function build() {
  const invitations: any[] = [];
  const members: any[] = [
    { id: 'm-owner', organizationId: 'org-1', userId: 'owner-1', role: 'OWNER' },
    { id: 'm-dev', organizationId: 'org-1', userId: 'dev-1', role: 'DEVELOPER' },
  ];
  const prisma: any = {
    organization: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'org-1',
        name: 'Acme',
        slug: 'acme',
        ownerId: 'owner-1',
        require2fa: false,
        webhookUrl: 'https://hooks.example.com/secret-token',
        createdAt: new Date(),
      }),
      count: jest.fn().mockResolvedValue(1),
      update: jest.fn().mockResolvedValue({}),
    },
    organizationMember: {
      findUnique: jest.fn(async ({ where }: any) => {
        const { organizationId, userId } = where.organizationId_userId;
        return (
          members.find(
            (m) => m.organizationId === organizationId && m.userId === userId,
          ) || null
        );
      }),
      findFirst: jest.fn(async ({ where }: any) =>
        members.find(
          (m) =>
            (!where.id || m.id === where.id) &&
            m.organizationId === where.organizationId &&
            (!where.role || m.role === where.role),
        ) || null,
      ),
      findMany: jest.fn().mockResolvedValue(
        members.map((m) => ({
          ...m,
          joinedAt: new Date(),
          user: { email: `${m.userId}@semay.et`, firstName: 'F', lastName: 'L' },
        })),
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `m-${members.length + 1}`, ...data };
        members.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = members.find((m) => m.id === where.id);
        Object.assign(row, data);
        return row;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const idx = members.findIndex((m) => m.id === where.id);
        const [row] = members.splice(idx, 1);
        return row;
      }),
      count: jest.fn(async ({ where }: any) =>
        members.filter(
          (m) => m.organizationId === where.organizationId && m.role === where.role,
        ).length,
      ),
    },
    organizationInvitation: {
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `inv-${invitations.length + 1}`, acceptedAt: null, ...data };
        invitations.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        if (where.token) {
          const candidates = where.token.in || [where.token];
          const row = invitations.find((i) => candidates.includes(i.token));
          return row
            ? { ...row, organization: { id: 'org-1', name: 'Acme', webhookUrl: 'x' } }
            : null;
        }
        return (
          invitations.find(
            (i) =>
              i.organizationId === where.organizationId &&
              i.email === where.email &&
              !i.acceptedAt,
          ) || null
        );
      }),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(async ({ where, data }: any) => {
        const row = invitations.find((i) => i.id === where.id);
        Object.assign(row, data);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const row = invitations.find((i) => i.id === where.id && !i.acceptedAt);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      }),
      delete: jest.fn().mockResolvedValue({}),
    },
    user: {
      findUnique: jest.fn(async ({ where }: any) => {
        const users: Record<string, any> = {
          'new-1': {
            id: 'new-1',
            email: 'new@semay.et',
            emailVerified: true,
            status: 'ACTIVE',
          },
          'unverified-1': {
            id: 'unverified-1',
            email: 'new@semay.et',
            emailVerified: false,
            status: 'ACTIVE',
          },
          'owner-1': {
            id: 'owner-1',
            email: 'owner@semay.et',
            emailVerified: true,
            status: 'ACTIVE',
          },
        };
        return where.id ? users[where.id] || null : null;
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    apiKey: {
      updateMany: jest.fn().mockResolvedValue({ count: 2 }),
      findMany: jest.fn().mockResolvedValue([
        { name: 'CI', keyPrefix: 'smy_live_ab', scopes: ['projects:read'] },
      ]),
    },
    project: {
      findMany: jest.fn().mockResolvedValue([
        {
          name: 'api',
          framework: 'nestjs',
          appType: 'BACKEND',
          repositoryUrl: 'https://github.com/acme/api',
          branch: 'main',
          envVars: [{ key: 'DATABASE_URL', environment: 'ALL', isSecret: true }],
          domains: [],
          tags: [],
          status: 'ACTIVE',
        },
      ]),
    },
    databaseInstance: {
      findMany: jest.fn().mockResolvedValue([
        { name: 'db', type: 'POSTGRES', status: 'ACTIVE', createdAt: new Date() },
      ]),
    },
    storageBucket: { findMany: jest.fn().mockResolvedValue([]) },
    subscription: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const email: any = {
    sendOrganizationInviteEmail: jest.fn().mockResolvedValue(undefined),
  };
  const service = new OrganizationsService(prisma, email);
  return { service, prisma, invitations, members, email };
}

describe('Organization security hardening', () => {
  it('invitations cannot grant OWNER and tokens are hashed at rest', async () => {
    const { service, invitations } = build();
    await expect(
      service.inviteMember('org-1', 'new@semay.et', 'OWNER' as any),
    ).rejects.toThrow(BadRequestException);

    const inv: any = await service.inviteMember(
      'org-1',
      'new@semay.et',
      'DEVELOPER',
    );
    expect(inv.token).toBeTruthy();
    expect(invitations[0].token).toBe(sha(inv.token));
    expect(invitations[0].token).not.toBe(inv.token);
  });

  it('accept requires verified email, is single-use, and cannot demote existing members', async () => {
    const { service } = build();
    const inv: any = await service.inviteMember(
      'org-1',
      'new@semay.et',
      'VIEWER',
    );
    await expect(
      service.acceptInvitation('unverified-1', inv.token),
    ).rejects.toThrow(ForbiddenException);

    const accepted = await service.acceptInvitation('new-1', inv.token);
    expect(accepted.member.role).toBe('VIEWER');
    await expect(
      service.acceptInvitation('new-1', inv.token),
    ).rejects.toThrow(BadRequestException);

    // Stale VIEWER invite for the OWNER must not demote them.
    const inv2: any = await service.inviteMember(
      'org-1',
      'owner@semay.et',
      'VIEWER',
    ).catch(() => null);
    if (inv2) {
      const res = await service.acceptInvitation('owner-1', inv2.token);
      expect(res.member.role).toBe('OWNER');
    }
  });

  it('removing or demoting a member revokes their API keys in the org', async () => {
    const { service, prisma } = build();
    await service.removeMember('org-1', 'm-dev', { userId: 'owner-1' });
    expect(prisma.apiKey.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          createdByUserId: 'dev-1',
          revokedAt: null,
        }),
      }),
    );
  });

  it('webhook URL rejects SSRF targets and unknown events are dropped', async () => {
    const { service, prisma } = build();
    prisma.organization.update.mockImplementation(async ({ data }: any) => ({
      id: 'org-1',
      name: 'Acme',
      slug: 'acme',
      ...data,
    }));
    for (const bad of [
      'http://169.254.169.254/latest/meta-data',
      'http://localhost:2019/config/',
      'https://10.0.0.5/hook',
      'https://user:pass@hooks.example.com/x',
      'file:///etc/passwd',
    ]) {
      await expect(
        service.updateOrganization('org-1', 'owner-1', { webhookUrl: bad }),
      ).rejects.toThrow(BadRequestException);
    }
    const ok = await service.updateOrganization('org-1', 'owner-1', {
      webhookUrl: 'https://hooks.example.com/semay',
      webhookEvents: ['deployment.ready', 'evil.event'],
    });
    expect(ok.webhookEvents).toEqual(['deployment.ready']);
  });

  it('export contains metadata only, no secret values', async () => {
    const { service } = build();
    const data: any = await service.exportOrganization('org-1', 'owner-1');
    const serialized = JSON.stringify(data);
    expect(serialized).toContain('DATABASE_URL');
    expect(serialized).not.toContain('secret-token');
    expect(data.apiKeys[0].keyPrefix).toBe('smy_live_ab');
    expect(data.projects[0].envVarKeys[0]).not.toHaveProperty('value');
  });
});
