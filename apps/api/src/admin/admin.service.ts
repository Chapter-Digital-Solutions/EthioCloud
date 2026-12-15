import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  async getOverview() {
    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      totalProjects,
      activeProjects,
      totalDeployments,
      readyDeployments,
      failedDeployments,
      totalDatabases,
      totalBuckets,
      revenueAgg,
    ] = await Promise.all([
      this.prisma.user.count(),
      this.prisma.user.count({ where: { status: 'ACTIVE' } }),
      this.prisma.user.count({ where: { status: 'SUSPENDED' } }),
      this.prisma.project.count(),
      this.prisma.project.count({ where: { status: 'ACTIVE' } }),
      this.prisma.deployment.count(),
      this.prisma.deployment.count({ where: { status: 'READY' } }),
      this.prisma.deployment.count({ where: { status: 'FAILED' } }),
      this.prisma.databaseInstance.count(),
      this.prisma.storageBucket.count(),
      this.prisma.paymentTransaction.aggregate({
        where: { status: 'SUCCESS' },
        _sum: { amountEtb: true },
      }),
    ]);

    return {
      users: {
        total: totalUsers,
        active: activeUsers,
        suspended: suspendedUsers,
      },
      projects: {
        total: totalProjects,
        active: activeProjects,
      },
      deployments: {
        total: totalDeployments,
        ready: readyDeployments,
        failed: failedDeployments,
      },
      databases: totalDatabases,
      buckets: totalBuckets,
      revenueEtb: revenueAgg._sum.amountEtb || 0,
    };
  }

  async listUsers() {
    return this.prisma.user.findMany({
      select: {
        id: true,
        firstName: true,
        lastName: true,
        email: true,
        role: true,
        status: true,
        emailVerified: true,
        createdAt: true,
        _count: {
          select: {
            projects: true,
            databases: true,
            buckets: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateUserStatus(
    adminId: string,
    targetUserId: string,
    status: 'ACTIVE' | 'SUSPENDED',
  ) {
    if (adminId === targetUserId && status === 'SUSPENDED') {
      throw new BadRequestException(
        'You cannot suspend your own admin account.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const updated = await this.prisma.user.update({
      where: { id: targetUserId },
      data: { status },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
      },
    });
    void this.activity?.recordAudit({
      actorUserId: adminId,
      category: 'admin',
      action: status === 'SUSPENDED' ? 'USER_SUSPENDED' : 'USER_ACTIVATED',
      title:
        status === 'SUSPENDED'
          ? 'User suspended by admin'
          : 'User activated by admin',
      subtitle: `${updated.email} -> ${status}`,
    });
    return updated;
  }
}
