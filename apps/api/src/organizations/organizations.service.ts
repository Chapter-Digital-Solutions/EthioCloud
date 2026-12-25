import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EmailService } from '../common/email/email.service';
import { ActivityService } from '../activity/activity.service';

@Injectable()
export class OrganizationsService {
  private readonly logger = new Logger(OrganizationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailService: EmailService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  async ensurePersonalOrganization(userId: string) {
    const existing = await this.prisma.organizationMember.findFirst({
      where: { userId },
      include: { organization: true },
      orderBy: { joinedAt: 'asc' },
    });
    if (existing) {
      return existing.organization;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, firstName: true, email: true },
    });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const baseSlug = (user.firstName || user.email.split('@')[0] || 'workspace')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');

    const org = await this.prisma.organization.create({
      data: {
        ownerId: userId,
        name: `${user.firstName || 'Personal'}'s Workspace`,
        slug: `${baseSlug}-${userId.slice(0, 6)}`,
      },
    });

    await this.prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId,
        role: 'OWNER',
      },
    });

    // Backfill legacy user-owned resources into their personal workspace
    await Promise.all([
      this.prisma.project.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: org.id },
      }),
      this.prisma.databaseInstance.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: org.id },
      }),
      this.prisma.storageBucket.updateMany({
        where: { ownerId: userId, organizationId: null },
        data: { organizationId: org.id },
      }),
      this.prisma.subscription.updateMany({
        where: { userId, organizationId: null },
        data: { organizationId: org.id },
      }),
    ]);

    return org;
  }

  async listForUser(userId: string) {
    await this.ensurePersonalOrganization(userId);
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId },
      include: {
        organization: true,
      },
      orderBy: { joinedAt: 'asc' },
    });

    return memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      ownerId: m.organization.ownerId,
      require2fa: m.organization.require2fa,
      webhookUrl: m.organization.webhookUrl,
      webhookEvents: m.organization.webhookEvents,
      role: m.role,
      joinedAt: m.joinedAt,
      createdAt: m.organization.createdAt,
    }));
  }

  async createOrganization(userId: string, name: string) {
    const cleanName = name.trim();
    if (!cleanName) {
      throw new BadRequestException('Organization name is required.');
    }
    const baseSlug = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const slug = `${baseSlug || 'team'}-${crypto.randomBytes(3).toString('hex')}`;

    const org = await this.prisma.organization.create({
      data: {
        ownerId: userId,
        name: cleanName,
        slug,
      },
    });

    await this.prisma.organizationMember.create({
      data: {
        organizationId: org.id,
        userId,
        role: 'OWNER',
      },
    });

    return { ...org, role: 'OWNER' };
  }

  async getMembers(orgId: string, callerRole?: string) {
    const isOwner = callerRole === 'OWNER';
    const [members, invitations] = await Promise.all([
      this.prisma.organizationMember.findMany({
        where: { organizationId: orgId },
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.organizationInvitation.findMany({
        where: {
          organizationId: orgId,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: {
          id: true,
          organizationId: true,
          email: true,
          role: true,
          expiresAt: true,
          acceptedAt: true,
          createdAt: true,
          ...(isOwner ? { token: true } : {}),
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    return { members, invitations };
  }

  async inviteMember(
    orgId: string,
    email: string,
    role: 'OWNER' | 'DEVELOPER' | 'VIEWER',
  ) {
    const cleanEmail = email.trim().toLowerCase();
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (!org) {
      throw new NotFoundException('Organization not found.');
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { email: cleanEmail },
      select: { id: true },
    });
    if (existingUser) {
      const existingMember = await this.prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: {
            organizationId: orgId,
            userId: existingUser.id,
          },
        },
      });
      if (existingMember) {
        throw new BadRequestException(
          'This user is already a member of the organization.',
        );
      }
    }

    const existingPending =
      await this.prisma.organizationInvitation.findFirst?.({
        where: {
          organizationId: orgId,
          email: cleanEmail,
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      });
    if (existingPending) {
      throw new ConflictException(
        'A pending invitation already exists for this email. Resend or revoke it instead.',
      );
    }

    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const invitation = await this.prisma.organizationInvitation.create({
      data: {
        organizationId: orgId,
        email: cleanEmail,
        role,
        token,
        expiresAt,
      },
    });

    try {
      await this.emailService.sendOrganizationInviteEmail(
        cleanEmail,
        org.name,
        role,
        token,
      );
    } catch (err: any) {
      this.logger.warn(
        `Could not send invite email to ${cleanEmail}: ${err.message}`,
      );
    }

    void this.activity?.recordAudit({
      organizationId: orgId,
      category: 'team',
      action: 'TEAM_INVITE_SENT',
      title: 'Team invitation sent',
      subtitle: `${cleanEmail} invited as ${role}`,
    });

    return invitation;
  }

  async acceptInvitation(userId: string, token: string) {
    const [invitation, user] = await Promise.all([
      this.prisma.organizationInvitation.findUnique({
        where: { token: token.trim() },
        include: { organization: true },
      }),
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true },
      }),
    ]);

    if (
      !invitation ||
      invitation.acceptedAt ||
      invitation.expiresAt < new Date()
    ) {
      throw new BadRequestException('Invitation token is invalid or expired.');
    }

    if (
      !user?.email ||
      user.email.trim().toLowerCase() !== invitation.email.trim().toLowerCase()
    ) {
      throw new ForbiddenException(
        'This invitation was issued for a different email address.',
      );
    }

    const member = await this.prisma.organizationMember.upsert({
      where: {
        organizationId_userId: {
          organizationId: invitation.organizationId,
          userId,
        },
      },
      update: { role: invitation.role },
      create: {
        organizationId: invitation.organizationId,
        userId,
        role: invitation.role,
      },
    });

    await this.prisma.organizationInvitation.update({
      where: { id: invitation.id },
      data: { acceptedAt: new Date() },
    });

    void this.activity?.recordAudit({
      organizationId: invitation.organizationId,
      actorUserId: userId,
      actorEmail: invitation.email,
      category: 'team',
      action: 'TEAM_INVITE_ACCEPTED',
      title: 'Teammate joined workspace',
      subtitle: `${invitation.email} joined ${invitation.organization.name} as ${invitation.role}`,
    });
    void this.activity?.notifyWorkspace({
      organizationId: invitation.organizationId,
      category: 'team',
      title: 'New teammate joined',
      subtitle: `${invitation.email} accepted the invitation (${invitation.role})`,
    });

    return {
      accepted: true,
      organization: invitation.organization,
      member,
    };
  }

  async updateMemberRole(
    orgId: string,
    memberId: string,
    role: 'OWNER' | 'DEVELOPER' | 'VIEWER',
  ) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: orgId },
    });
    if (!member) {
      throw new NotFoundException('Organization member not found.');
    }

    if (member.role === 'OWNER' && role !== 'OWNER') {
      const ownerCount = await this.prisma.organizationMember.count({
        where: { organizationId: orgId, role: 'OWNER' },
      });
      if (ownerCount <= 1) {
        throw new ForbiddenException(
          'Cannot demote the last OWNER of an organization.',
        );
      }
    }

    const updated = await this.prisma.organizationMember.update({
      where: { id: memberId },
      data: { role },
    });
    void this.activity?.recordAudit({
      organizationId: orgId,
      category: 'team',
      action: 'TEAM_ROLE_UPDATED',
      title: 'Member role updated',
      subtitle: `Member ${memberId} -> ${role}`,
    });
    return updated;
  }

  async removeMember(orgId: string, memberId: string) {
    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId: orgId },
    });
    if (!member) {
      throw new NotFoundException('Organization member not found.');
    }
    if (member.role === 'OWNER') {
      throw new ForbiddenException('Cannot remove an organization OWNER.');
    }

    await this.prisma.organizationMember.delete({
      where: { id: memberId },
    });
    void this.activity?.recordAudit({
      organizationId: orgId,
      category: 'team',
      action: 'TEAM_MEMBER_REMOVED',
      title: 'Member removed from workspace',
      subtitle: `Member ${memberId} removed`,
    });
    return { removed: true };
  }

  async revokeInvitation(orgId: string, inviteId: string) {
    const invite = await this.prisma.organizationInvitation.findFirst({
      where: { id: inviteId, organizationId: orgId, acceptedAt: null },
    });
    if (!invite) {
      throw new NotFoundException('Pending invitation not found.');
    }
    await this.prisma.organizationInvitation.delete({
      where: { id: inviteId },
    });
    return { revoked: true };
  }

  async resendInvitation(orgId: string, inviteId: string) {
    const invite = await this.prisma.organizationInvitation.findFirst({
      where: { id: inviteId, organizationId: orgId, acceptedAt: null },
      include: { organization: true },
    });
    if (!invite) {
      throw new NotFoundException('Pending invitation not found.');
    }

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const updated = await this.prisma.organizationInvitation.update({
      where: { id: inviteId },
      data: { expiresAt },
    });

    await this.emailService
      .sendOrganizationInviteEmail(
        invite.email,
        invite.organization.name,
        invite.role,
        invite.token,
      )
      .catch((err: any) => {
        this.logger.warn(
          `Failed to resend invite email to ${invite.email}: ${err.message}`,
        );
      });

    return updated;
  }

  async updateOrganization(
    orgId: string,
    userId: string,
    dto: {
      name?: string;
      slug?: string;
      require2fa?: boolean;
      webhookUrl?: string | null;
      webhookEvents?: string[];
    },
  ) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (!org) throw new NotFoundException('Workspace not found.');

    const data: Record<string, any> = {};
    if (dto.name !== undefined) {
      const clean = dto.name.trim();
      if (!clean)
        throw new BadRequestException('Workspace name cannot be empty.');
      data.name = clean;
    }
    if (dto.slug !== undefined) {
      const cleanSlug = dto.slug
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-|-$/g, '');
      if (!cleanSlug)
        throw new BadRequestException('Valid workspace slug is required.');
      const existing = await this.prisma.organization.findFirst({
        where: { slug: cleanSlug, NOT: { id: orgId } },
      });
      if (existing) {
        throw new BadRequestException('Workspace slug is already taken.');
      }
      data.slug = cleanSlug;
    }
    if (dto.require2fa !== undefined) {
      const nextRequire2fa = Boolean(dto.require2fa);
      if (nextRequire2fa) {
        const actor = await this.prisma.user.findUnique({
          where: { id: userId },
          select: { twoFactorEnabled: true },
        });
        if (!actor?.twoFactorEnabled) {
          throw new BadRequestException(
            'Enable Two-Factor Authentication on your own account before enforcing 2FA for this workspace.',
          );
        }
      }
      data.require2fa = nextRequire2fa;
    }
    if (dto.webhookUrl !== undefined) {
      data.webhookUrl = dto.webhookUrl ? dto.webhookUrl.trim() : null;
    }
    if (dto.webhookEvents !== undefined) {
      data.webhookEvents = Array.isArray(dto.webhookEvents)
        ? dto.webhookEvents
        : [];
    }

    const updated = await this.prisma.organization.update({
      where: { id: orgId },
      data,
    });

    void this.activity?.recordAudit({
      organizationId: orgId,
      actorUserId: userId,
      category: 'team',
      action: 'WORKSPACE_UPDATED',
      title: 'Updated workspace settings',
      subtitle: `${updated.name} (${updated.slug})`,
    });

    return updated;
  }

  async leaveOrganization(orgId: string, userId: string) {
    const membership = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: orgId, userId } },
    });
    if (!membership) {
      throw new NotFoundException('Membership not found.');
    }

    if (membership.role === 'OWNER') {
      const ownerCount = await this.prisma.organizationMember.count({
        where: { organizationId: orgId, role: 'OWNER' },
      });
      if (ownerCount <= 1) {
        throw new ForbiddenException(
          'You are the sole Owner of this workspace. Transfer ownership or delete the workspace instead.',
        );
      }
    }

    await this.prisma.organizationMember.delete({
      where: { id: membership.id },
    });

    void this.activity?.recordAudit({
      organizationId: orgId,
      actorUserId: userId,
      category: 'team',
      action: 'WORKSPACE_LEFT',
      title: 'Member left workspace',
      subtitle: `User ${userId} left workspace`,
    });

    return { left: true };
  }

  async deleteOrganization(orgId: string, userId: string, confirmName: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
    });
    if (!org) throw new NotFoundException('Workspace not found.');

    if ((confirmName || '').trim() !== org.name) {
      throw new BadRequestException(
        `Please type "${org.name}" to confirm workspace deletion.`,
      );
    }

    const [
      projectCount,
      dbCount,
      domainCount,
      bucketCount,
      podCount,
      volumeCount,
      workerCount,
    ] = await Promise.all([
      this.prisma.project.count({ where: { organizationId: orgId } }),
      this.prisma.databaseInstance.count({ where: { organizationId: orgId } }),
      this.prisma.customDomain.count({
        where: { project: { organizationId: orgId } },
      }),
      (this.prisma as any).storageBucket?.count?.({
        where: { organizationId: orgId },
      }) ?? 0,
      (this.prisma as any).cloudPod?.count?.({
        where: { organizationId: orgId },
      }) ?? 0,
      (this.prisma as any).persistentVolume?.count?.({
        where: { organizationId: orgId },
      }) ?? 0,
      (this.prisma as any).backgroundWorker?.count?.({
        where: { organizationId: orgId },
      }) ?? 0,
    ]);

    if (
      projectCount > 0 ||
      dbCount > 0 ||
      domainCount > 0 ||
      bucketCount > 0 ||
      podCount > 0 ||
      volumeCount > 0 ||
      workerCount > 0
    ) {
      throw new BadRequestException(
        `Delete or transfer all resources first (${projectCount} project(s), ${dbCount} database(s), ${domainCount} domain(s), ${bucketCount} bucket(s), ${podCount} pod(s), ${volumeCount} volume(s), ${workerCount} worker(s) remaining).`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await (tx as any).apiKey?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).subscription?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).paymentTransaction?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).supportTicket?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).durablePipeline?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).mediaDomainRule?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await (tx as any).privateLinkConfig?.deleteMany?.({
        where: { organizationId: orgId },
      });
      await tx.organization.delete({ where: { id: orgId } });
    });

    void this.activity?.recordAudit({
      actorUserId: userId,
      category: 'team',
      action: 'WORKSPACE_DELETED',
      title: `Deleted workspace ${org.name}`,
      subtitle: org.slug,
    });

    return { deleted: true };
  }
}
