import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { IsInt, IsOptional, IsString } from 'class-validator';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { AppRunnerService } from './app-runner.service';
import { ArchiveService } from './archive.service';
import { DeploymentsGateway } from './deployments.gateway';
import { BuildJobData } from './deployments.processor';
import { DatabasesService } from '../databases/databases.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';
import { redactSecrets } from '../common/util/redact.util';
import {
  validateBranchName,
  validateCommitHash,
  validateUserImageReference,
} from './deploy-input.validation';
import { DeploymentProtectionService } from './deployment-protection.service';
import { scanDeployAbuse } from '../common/abuse/abuse.util';
import { EmailService } from '../common/email/email.service';
import {
  consoleDeploymentUrl,
  parseRepoFullNameFromUrl,
  reportDeploymentToGithub,
} from './github-linkback';

const MAX_BUILD_LOG_CHARS = 2 * 1024 * 1024;
const ALLOWED_ENVIRONMENTS = new Set(['PRODUCTION', 'PREVIEW']);

export class TriggerDeployDto {
  @IsOptional()
  @IsString()
  branch?: string;

  @IsOptional()
  @IsString()
  commitHash?: string;

  @IsOptional()
  @IsString()
  commitMessage?: string;

  @IsOptional()
  @IsString()
  environment?: string; // 'PRODUCTION' | 'PREVIEW'

  @IsOptional()
  @IsInt()
  prNumber?: number;

  @IsOptional()
  @IsString()
  archiveKey?: string;
}

@Injectable()
export class DeploymentsService implements OnModuleInit, OnModuleDestroy {
  private reaperTimer: NodeJS.Timeout | null = null;
  private previewExpiryTimer: NodeJS.Timeout | null = null;
  private readonly logger = new Logger(DeploymentsService.name);
  private readonly archive: ArchiveService;

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private appRunner: AppRunnerService,
    private gateway: DeploymentsGateway,
    @InjectQueue('builds') private readonly buildsQueue: Queue<BuildJobData>,
    @Optional() private readonly databasesService?: DatabasesService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() archiveService?: ArchiveService,
    @Optional() protectionService?: DeploymentProtectionService,
    @Optional() private readonly email?: EmailService,
  ) {
    this.archive = archiveService || new ArchiveService();
    this.protection =
      protectionService || new DeploymentProtectionService(prisma);
  }

  private readonly protection: DeploymentProtectionService;

  getDeploymentProtection(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    return this.protection.getStatus(userId, projectId, organizationId);
  }

  setDeploymentProtection(
    userId: string,
    projectId: string,
    input: {
      enabled: boolean;
      username?: string;
      password?: string;
      includeProduction?: boolean;
    },
    organizationId?: string,
  ) {
    return this.protection.setProtection(
      userId,
      projectId,
      input,
      organizationId,
    );
  }

  async onModuleInit() {
    try {
      await this.recoverStaleBuilds();
    } catch (err: any) {
      this.logger.warn(`Stale build recovery sweep failed: ${err.message}`);
    }
    // Periodic reaper: a build whose worker died mid-flight must not sit
    // in BUILDING forever just because the API process stayed up.
    if (process.env.NODE_ENV !== 'test' && !process.env.JEST_WORKER_ID) {
      this.reaperTimer = setInterval(() => {
        this.recoverStaleBuilds().catch((err) =>
          this.logger.warn(`Stale build reaper failed: ${err?.message || err}`),
        );
      }, 60_000);
      this.reaperTimer.unref?.();
      // Preview TTL reaper: hourly sweep; first run shortly after boot so
      // previews that expired while the API was down are still collected.
      const sweep = () =>
        this.expireStalePreviews().catch((err) =>
          this.logger.warn(
            `Preview expiry sweep failed: ${err?.message || err}`,
          ),
        );
      this.previewExpiryTimer = setInterval(sweep, 60 * 60_000);
      this.previewExpiryTimer.unref?.();
      const bootSweep = setTimeout(sweep, 30_000);
      bootSweep.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.reaperTimer) clearInterval(this.reaperTimer);
    this.reaperTimer = null;
    if (this.previewExpiryTimer) clearInterval(this.previewExpiryTimer);
    this.previewExpiryTimer = null;
  }

  /**
   * Tear down READY previews older than the TTL (default 7 days,
   * SEMAY_PREVIEW_TTL_DAYS; 0 disables). PR previews normally die on PR
   * close, but branch-push previews and abandoned PRs would otherwise run
   * (and bill) forever. Expiry is based on the deployment's last update,
   * so an actively redeployed preview stays alive.
   */
  async expireStalePreviews(now = new Date()): Promise<number> {
    const ttlDays = Number(process.env.SEMAY_PREVIEW_TTL_DAYS ?? 7);
    if (!Number.isFinite(ttlDays) || ttlDays <= 0) return 0;
    const cutoff = new Date(now.getTime() - ttlDays * 24 * 60 * 60_000);
    const stale = await this.prisma.deployment.findMany({
      where: {
        environment: 'PREVIEW',
        status: 'READY',
        updatedAt: { lt: cutoff },
      },
      select: {
        id: true,
        projectId: true,
        prNumber: true,
        branch: true,
        containerId: true,
        url: true,
        buildLogs: true,
        project: { select: { name: true } },
      },
      take: 100,
    });
    let expired = 0;
    for (const dep of stale as any[]) {
      const tag = dep.prNumber
        ? `pr-${dep.prNumber}`
        : (dep.branch || 'preview').replace(/[^a-z0-9-]/gi, '-');
      try {
        await this.appRunner.teardownPreview(
          dep.project.name,
          tag,
          [dep.containerId],
          [dep.url],
        );
        await this.prisma.deployment.update({
          where: { id: dep.id },
          data: {
            status: 'STOPPED',
            containerId: null,
            url: null,
            buildLogs: `${dep.buildLogs || ''}\n[EXPIRY] Preview expired after ${ttlDays} day(s) without a redeploy; container and proxy route removed at ${now.toISOString()}. Push again or redeploy to recreate it.\n`,
          },
        });
        this.gateway.emitStatus(dep.id, 'STOPPED');
        expired++;
      } catch (err: any) {
        this.logger.warn(
          `Could not expire preview deployment ${dep.id}: ${err?.message || err}`,
        );
      }
    }
    if (expired > 0) {
      this.logger.log(`Expired ${expired} stale preview deployment(s).`);
    }
    return expired;
  }

  async recoverStaleBuilds() {
    // BUILDING has a 10-minute hard timeout; QUEUED may legitimately wait
    // behind other builds, so it gets a longer grace period. Log flushing
    // touches updatedAt during a live build, so a stale BUILDING row means
    // the worker is gone.
    const buildingCutoff = new Date(Date.now() - 12 * 60 * 1000);
    const queuedCutoff = new Date(Date.now() - 30 * 60 * 1000);
    const stale = await this.prisma.deployment.findMany({
      where: {
        OR: [
          { status: 'BUILDING', updatedAt: { lt: buildingCutoff } },
          { status: 'QUEUED', updatedAt: { lt: queuedCutoff } },
        ],
      },
      select: { id: true, buildLogs: true },
    });

    for (const dep of stale) {
      const reason = 'Build interrupted or timed out after 10 minutes';
      await this.prisma.deployment.update({
        where: { id: dep.id },
        data: {
          status: 'FAILED',
          failureReason: reason,
          buildLogs: `${dep.buildLogs || ''}\n[ERROR] ${reason}\n`,
        },
      });
      this.gateway.emitStatus(dep.id, 'FAILED');
    }

    if (stale.length > 0) {
      this.logger.warn(
        `Recovered ${stale.length} stale BUILDING/QUEUED deployment(s).`,
      );
    }
  }

  async markBuildTimedOut(deploymentId: string) {
    const reason = 'Build interrupted or timed out after 10 minutes';
    const dep = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      select: { status: true, buildLogs: true },
    });
    if (!dep || !['BUILDING', 'QUEUED'].includes(dep.status)) return;

    await this.prisma.deployment.update({
      where: { id: deploymentId },
      data: {
        status: 'FAILED',
        failureReason: reason,
        buildLogs: `${dep.buildLogs || ''}\n[ERROR] ${reason}\n`,
      },
    });
    this.gateway.emitStatus(deploymentId, 'FAILED');
  }

  private hasProjectAccess(
    project: { ownerId: string; organizationId?: string | null },
    userId: string,
    organizationId?: string,
  ): boolean {
    if (organizationId) {
      return project.organizationId === organizationId;
    }
    return project.ownerId === userId;
  }

  async triggerDeployment(
    projectId: string,
    dto?: TriggerDeployDto,
    organizationId?: string,
    userId?: string,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        owner: {
          include: {
            accounts: true,
          },
        },
      },
    });

    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (organizationId && project.organizationId !== organizationId) {
      throw new ForbiddenException('Project does not belong to this workspace');
    }
    // When a user identity is supplied (HTTP path) enforce ownership/org
    // access here too, not only in the guard. Internal callers (webhooks,
    // pipelines) omit userId and are trusted system paths.
    if (userId && !this.hasProjectAccess(project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized to deploy this project');
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Project is archived. Unarchive it before triggering a deployment.',
      );
    }
    // A stopped project must stay stopped until Start is pressed: a push
    // webhook, redeploy, or rollback must not silently revive it (the
    // container would run while the console still says STOPPED). The
    // Start flow flips status to ACTIVE before calling this.
    if (project.status === 'STOPPED') {
      throw new BadRequestException(
        'Project is stopped. Start it before triggering a deployment.',
      );
    }

    const branch = validateBranchName(dto?.branch || project.branch || 'main');
    // Never invent a commit hash: a random value would be used to pin the
    // checkout and the build would fail. Null means "use the branch head".
    const commitHash = validateCommitHash(dto?.commitHash);
    const commitMessage = String(
      dto?.commitMessage || 'Manual deployment triggered',
    )
      .replace(/[\r\n]+/g, ' ')
      .slice(0, 500);
    // Only fall back to the stored archive when the project's source IS
    // the archive. Otherwise a project that once deployed a ZIP and later
    // switched back to Git would keep redeploying the stale ZIP.
    const archiveKey =
      dto?.archiveKey?.trim() ||
      (project.sourceType === 'ARCHIVE' ? project.archiveKey : null) ||
      null;
    if (archiveKey) {
      // Archive keys are "<projectId>/<uuid>.zip". Accepting an arbitrary
      // key would let one tenant deploy (and read) another's uploaded source.
      const keyProject = archiveKey.split('/')[0];
      if (
        keyProject !== String(project.id).replace(/[^a-zA-Z0-9_-]/g, '') ||
        archiveKey.includes('..')
      ) {
        throw new BadRequestException(
          'Archive does not belong to this project. Upload the ZIP to this project first.',
        );
      }
    }
    const sourceType = archiveKey ? 'ARCHIVE' : project.sourceType || 'GIT';
    const replicas = Math.max(1, Math.min(10, Number(project.replicas || 1)));
    const requestedEnv = dto?.environment
      ? String(dto.environment).toUpperCase()
      : null;
    if (requestedEnv && !ALLOWED_ENVIRONMENTS.has(requestedEnv)) {
      throw new BadRequestException(
        'Environment must be PRODUCTION or PREVIEW.',
      );
    }
    const environment =
      requestedEnv ||
      (dto?.branch && project.branch && dto.branch !== project.branch
        ? 'PREVIEW'
        : 'PRODUCTION');
    const prNumber =
      dto?.prNumber === undefined || dto?.prNumber === null
        ? null
        : Number(dto.prNumber);
    if (
      prNumber !== null &&
      (!Number.isInteger(prNumber) || prNumber < 1 || prNumber > 1_000_000)
    ) {
      throw new BadRequestException('prNumber must be a positive integer.');
    }

    // Abuse / race quota: one active build per project+environment (two
    // concurrent production deploys race on route and container swap),
    // and a bounded number of concurrent builds per workspace.
    const deploymentCount = (this.prisma.deployment as any)?.count;
    if (typeof deploymentCount === 'function') {
      const activeForProject = await deploymentCount.call(
        this.prisma.deployment,
        {
          where: {
            projectId: project.id,
            environment,
            status: { in: ['QUEUED', 'BUILDING'] },
          },
        },
      );
      if (activeForProject >= 1) {
        throw new ConflictException(
          `A ${environment.toLowerCase()} deployment for '${project.name}' is already queued or building. Wait for it to finish or cancel it before deploying again.`,
        );
      }
      const orgId = organizationId || project.organizationId;
      if (orgId) {
        const maxConcurrent = Number(
          process.env.SEMAY_MAX_CONCURRENT_BUILDS_PER_ORG || 5,
        );
        const activeForOrg = await deploymentCount.call(
          this.prisma.deployment,
          {
            where: {
              status: { in: ['QUEUED', 'BUILDING'] },
              project: { organizationId: orgId },
            },
          },
        );
        if (
          Number.isFinite(maxConcurrent) &&
          maxConcurrent > 0 &&
          activeForOrg >= maxConcurrent
        ) {
          throw new ConflictException(
            `Workspace build quota reached (${maxConcurrent} concurrent builds). Wait for a running build to finish, then deploy again.`,
          );
        }
      }
    }

    // Workspace suspension + abuse heuristics + hourly deploy rate limit.
    if (project.organizationId) {
      const org = await (this.prisma.organization as any)
        ?.findUnique?.({
          where: { id: project.organizationId },
          select: { suspendedAt: true, suspendReason: true },
        })
        ?.catch?.(() => null);
      if (org?.suspendedAt) {
        throw new ForbiddenException(
          `This workspace is suspended${org.suspendReason ? `: ${org.suspendReason}` : ''}. Contact support to appeal.`,
        );
      }
      const hourlyLimit = Number(
        process.env.SEMAY_MAX_DEPLOYS_PER_ORG_HOUR || 60,
      );
      if (
        hourlyLimit > 0 &&
        typeof (this.prisma.deployment as any)?.count === 'function'
      ) {
        const recent = await this.prisma.deployment
          .count({
            where: {
              createdAt: { gte: new Date(Date.now() - 3600000) },
              project: { organizationId: project.organizationId },
            },
          })
          .catch(() => 0);
        if (recent >= hourlyLimit) {
          throw new ForbiddenException(
            `Deploy rate limit reached (${hourlyLimit}/hour for this workspace). Try again later.`,
          );
        }
      }
    }
    const abuseSignals = scanDeployAbuse({
      projectName: project.name,
      displayName: (project as any).displayName,
      repoUrl: (project as any).repoUrl || (project as any).repositoryUrl,
      image: (project as any).dockerImage || (project as any).imageName,
      startCommand: (project as any).startCommand,
      buildCommand: (project as any).buildCommand,
    });
    for (const signal of abuseSignals) {
      await (this.prisma as any).abuseFlag
        ?.create?.({
          data: {
            organizationId: project.organizationId || null,
            projectId: project.id,
            userId: userId || project.ownerId || null,
            kind: signal.kind,
            severity: signal.severity,
            detail: signal.detail,
          },
        })
        .catch(() => undefined);
      if (signal.block) {
        throw new ForbiddenException(
          'This deployment was blocked by abuse protection (crypto-mining pattern). Contact support if this is a mistake.',
        );
      }
    }

    // Preview compute guard: previews are real containers. Without a cap,
    // pushing to N branches (or opening N PRs) runs N always-on containers
    // forever — branch previews previously never expired at all. Cap the
    // number of distinct live preview tags per project; redeploying an
    // existing preview is always allowed. Stale previews are reaped by
    // expireStalePreviews (SEMAY_PREVIEW_TTL_DAYS, default 7).
    if (
      environment === 'PREVIEW' &&
      typeof (this.prisma.deployment as any)?.findMany === 'function'
    ) {
      const maxLive = Number(
        process.env.SEMAY_MAX_LIVE_PREVIEWS_PER_PROJECT || 5,
      );
      if (Number.isFinite(maxLive) && maxLive > 0) {
        const live = await this.prisma.deployment.findMany({
          where: {
            projectId: project.id,
            environment: 'PREVIEW',
            status: { in: ['QUEUED', 'BUILDING', 'READY'] },
          },
          select: { prNumber: true, branch: true },
          take: 200,
        });
        const tags = new Set(
          live.map((d: any) =>
            d.prNumber ? `pr-${d.prNumber}` : `branch-${d.branch || ''}`,
          ),
        );
        const newTag = prNumber ? `pr-${prNumber}` : `branch-${branch}`;
        if (!tags.has(newTag) && tags.size >= maxLive) {
          throw new ConflictException(
            `Preview limit reached for '${project.name}' (${maxLive} live previews). Close a pull request, stop an old preview, or wait for previews to expire before creating another.`,
          );
        }
      }
    }

    const initialLog = `[INFO] Enqueued ${environment} build job for '${project.name}' (source: ${sourceType}${archiveKey ? '' : `, branch: ${branch}`}${commitHash ? ` @ ${commitHash}` : ''})...\n`;

    const deployment = await this.prisma.deployment.create({
      data: {
        projectId: project.id,
        status: 'QUEUED',
        branch,
        commitHash,
        commitMessage,
        environment,
        prNumber,
        sourceType,
        archiveKey,
        replicas: environment === 'PREVIEW' ? 1 : replicas,
        buildLogs: initialLog,
      },
    });

    // The Git token is deliberately NOT placed in the BullMQ job payload:
    // job data sits in Redis in plaintext. The worker re-reads the
    // encrypted token from the database at build time.
    try {
      // ioredis queues commands while disconnected, so a dead Redis would
      // hang this request (and project creation) indefinitely instead of
      // failing. Bound the enqueue; the catch below records the failure.
      await Promise.race([
        this.buildsQueue.add(
          'build',
          {
            projectId: project.id,
            deploymentId: deployment.id,
            branch,
            gitToken: null,
            environment,
            prNumber: prNumber || undefined,
            archiveKey,
          },
          {
            jobId: deployment.id,
            attempts: 3,
            backoff: {
              type: 'exponential',
              delay: 5000,
            },
            removeOnComplete: 50,
            removeOnFail: 50,
          },
        ),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('Build queue enqueue timed out')),
            5000,
          ).unref?.(),
        ),
      ]);
    } catch (err: any) {
      await this.prisma.deployment
        .update({
          where: { id: deployment.id },
          data: {
            status: 'FAILED',
            failureReason: 'Could not enqueue the build job.',
            buildLogs: `${initialLog}[ERROR] Could not enqueue build job: ${redactSecrets(err?.message || err)}\n`,
          },
        })
        .catch(() => {});
      throw new Error(
        'Could not enqueue the deployment. The build queue is unavailable; try again shortly.',
      );
    }

    this.gateway.emitStatus(deployment.id, 'QUEUED');
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      // The actor is whoever triggered it; ownerId is only the fallback
      // for system paths (webhooks) that carry no user identity.
      actorUserId: userId || project.ownerId,
      category: 'deploy',
      action: 'DEPLOYMENT_TRIGGERED',
      title: `Triggered deployment for ${project.name}`,
      subtitle: `${dto?.environment || 'PRODUCTION'} · ${dto?.branch || project.branch || 'main'}`,
    });
    return deployment;
  }

  async cancel(userId: string, deploymentId: string, organizationId?: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (!this.hasProjectAccess(deployment.project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized to cancel this deployment');
    }

    if (
      ['READY', 'ERROR', 'FAILED', 'CANCELLED', 'STOPPED'].includes(
        deployment.status,
      )
    ) {
      // Not a 200 with success:false — clients that only check the HTTP
      // status would report "cancellation requested" for a deployment
      // that already finished.
      throw new ConflictException(
        `Deployment is already ${deployment.status.toLowerCase()} and cannot be cancelled.`,
      );
    }

    // Try to remove from BullMQ queue if pending
    try {
      const job = await this.buildsQueue.getJob(deploymentId);
      if (job) {
        await job.remove();
        this.logger.log(
          `Cancelled queued BullMQ job for deployment ${deploymentId}`,
        );
      }
    } catch (err: any) {
      this.logger.warn(`Could not remove BullMQ job: ${err.message}`);
    }

    const cancelLog = `\n[CANCELLED] Deployment was cancelled by user at ${new Date().toISOString()}.\n`;
    const updated = await this.prisma.deployment.update({
      where: { id: deploymentId },
      data: {
        status: 'CANCELLED',
        buildLogs: (deployment.buildLogs || '') + cancelLog,
      },
    });

    this.gateway.emitLog(
      deploymentId,
      '[CANCELLED] Deployment was cancelled by user.',
    );
    this.gateway.emitStatus(deploymentId, 'CANCELLED');
    void this.activity?.recordAudit({
      organizationId: deployment.project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'DEPLOYMENT_CANCELLED',
      title: `Cancelled deployment on ${deployment.project.name}`,
      subtitle: `Deployment ${deploymentId.slice(0, 8)}`,
    });

    return {
      success: true,
      message: 'Deployment cancelled successfully',
      deployment: updated,
    };
  }

  /**
   * Cancel every QUEUED/BUILDING deployment of a project. Stop/archive
   * must call this: otherwise a queued build picked up afterwards (or a
   * running build finishing) revives a project the user just stopped.
   * The build worker polls deployment status and aborts on CANCELLED.
   */
  async cancelActiveDeployments(
    projectId: string,
    reason: string,
  ): Promise<number> {
    const active = await this.prisma.deployment.findMany({
      where: { projectId, status: { in: ['QUEUED', 'BUILDING'] } },
      select: { id: true, buildLogs: true },
    });
    for (const dep of active) {
      try {
        const job = await this.buildsQueue.getJob(dep.id);
        if (job) await job.remove();
      } catch (err: any) {
        this.logger.warn(
          `Could not remove queued job for deployment ${dep.id}: ${err.message}`,
        );
      }
      await this.prisma.deployment
        .update({
          where: { id: dep.id },
          data: {
            status: 'CANCELLED',
            buildLogs: `${dep.buildLogs || ''}\n[CANCELLED] ${reason}\n`,
          },
        })
        .catch(() => {});
      this.gateway.emitStatus(dep.id, 'CANCELLED');
    }
    return active.length;
  }

  /**
   * Stops/removes all running preview containers, cancels queued builds,
   * and deletes Caddy preview routes for a closed or merged GitHub PR.
   */
  async cleanupPrPreviewDeployments(
    projectId: string,
    prNumber: number,
    branch?: string,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true, branch: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const previewScope =
      branch && branch !== project.branch
        ? { OR: [{ prNumber }, { prNumber: null, branch }] }
        : { prNumber };

    const activePreviews = await this.prisma.deployment.findMany({
      where: {
        projectId,
        environment: 'PREVIEW',
        ...previewScope,
        OR: [
          { status: { in: ['QUEUED', 'BUILDING', 'READY'] } },
          { containerId: { not: null } },
          { url: { not: null } },
        ],
      },
    });

    const stoppedDeploymentIds: string[] = [];
    const cancelledDeploymentIds: string[] = [];
    const containerIds: Array<string | null> = [];
    const extraUrls: Array<string | null> = [];

    for (const dep of activePreviews) {
      if (dep.containerId) containerIds.push(dep.containerId);
      if (dep.url) extraUrls.push(dep.url);

      if (dep.status === 'QUEUED' || dep.status === 'BUILDING') {
        try {
          const job = await this.buildsQueue.getJob(dep.id);
          if (job) {
            await job.remove();
          }
        } catch (err: any) {
          this.logger.warn(
            `Could not remove queued preview job ${dep.id}: ${err.message}`,
          );
        }
      }
    }

    const safeBranchTag =
      branch && branch !== project.branch
        ? branch.replace(/[^a-z0-9-]/gi, '-')
        : null;

    await this.appRunner.teardownPreview(
      project.name,
      `pr-${prNumber}`,
      containerIds,
      extraUrls,
    );
    if (safeBranchTag) {
      await this.appRunner.teardownPreview(project.name, safeBranchTag, [], []);
    }

    const cleanupNote = `\n[CLEANUP] PR #${prNumber} closed; preview container and proxy route removed at ${new Date().toISOString()}.\n`;

    for (const dep of activePreviews) {
      const wasPending = dep.status === 'QUEUED' || dep.status === 'BUILDING';
      const nextStatus = wasPending ? 'CANCELLED' : 'STOPPED';

      await this.prisma.deployment.update({
        where: { id: dep.id },
        data: {
          status: nextStatus,
          containerId: null,
          url: null,
          buildLogs: `${dep.buildLogs || ''}${cleanupNote}`,
        },
      });

      this.gateway.emitLog(
        dep.id,
        `[CLEANUP] PR #${prNumber} closed; preview environment torn down.`,
      );
      this.gateway.emitStatus(dep.id, nextStatus);

      if (wasPending) {
        cancelledDeploymentIds.push(dep.id);
      } else {
        stoppedDeploymentIds.push(dep.id);
      }
    }

    return {
      cleanedCount: activePreviews.length,
      stoppedDeploymentIds,
      cancelledDeploymentIds,
    };
  }

  /**
   * Tears down all active preview containers and routes belonging to a project
   * (used when the project itself is deleted).
   */
  async cleanupAllProjectPreviews(projectId: string, projectName: string) {
    const activePreviews = await this.prisma.deployment.findMany({
      where: {
        projectId,
        environment: 'PREVIEW',
        OR: [
          { status: { in: ['QUEUED', 'BUILDING', 'READY'] } },
          { containerId: { not: null } },
          { url: { not: null } },
        ],
      },
      select: {
        id: true,
        status: true,
        containerId: true,
        url: true,
        prNumber: true,
        branch: true,
      },
    });

    const containerIds: Array<string | null> = [];
    const extraUrls: Array<string | null> = [];
    const previewTags = new Set<string>();

    for (const dep of activePreviews) {
      if (dep.containerId) containerIds.push(dep.containerId);
      if (dep.url) extraUrls.push(dep.url);
      if (dep.prNumber) previewTags.add(`pr-${dep.prNumber}`);
      else if (dep.branch)
        previewTags.add(dep.branch.replace(/[^a-z0-9-]/gi, '-'));

      if (dep.status === 'QUEUED' || dep.status === 'BUILDING') {
        try {
          const job = await this.buildsQueue.getJob(dep.id);
          if (job) await job.remove();
        } catch {}
      }
    }

    const firstTag = Array.from(previewTags)[0] || null;
    await this.appRunner.teardownPreview(
      projectName,
      firstTag,
      containerIds,
      extraUrls,
    );
    for (const tag of Array.from(previewTags).slice(1)) {
      await this.appRunner.teardownPreview(projectName, tag, [], []);
    }
    // Rows must stop claiming READY + a live URL once their containers
    // and routes are gone (stop/archive/delete all funnel through here).
    for (const dep of activePreviews) {
      if (['QUEUED', 'BUILDING', 'READY'].includes(dep.status)) {
        await this.prisma.deployment
          .update({
            where: { id: dep.id },
            data: {
              status: dep.status === 'READY' ? 'STOPPED' : 'CANCELLED',
              containerId: null,
              containerIds: [],
              url: null,
            },
          })
          .catch(() => {});
        this.gateway.emitStatus(
          dep.id,
          dep.status === 'READY' ? 'STOPPED' : 'CANCELLED',
        );
      }
    }
    return activePreviews.length;
  }

  async deployFromArchive(
    userId: string,
    projectId: string,
    file: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
    commitMessage?: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (!this.hasProjectAccess(project, userId, organizationId)) {
      throw new ForbiddenException(
        'Not authorized to deploy an archive to this project',
      );
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Project is archived. Unarchive it before deploying an archive.',
      );
    }
    if (project.status === 'STOPPED') {
      throw new BadRequestException(
        'Project is stopped. Start it before deploying an archive.',
      );
    }

    const { archiveKey } = this.archive.saveValidatedArchive(projectId, file);
    // Trigger first: mutating the project (source/status) before the
    // deployment is accepted left a stopped/failed project marked ACTIVE
    // with a new source when the trigger was rejected (quota/conflict).
    const deployment = await this.triggerDeployment(
      projectId,
      {
        branch: project.branch || 'archive',
        archiveKey,
        commitMessage:
          commitMessage?.trim() ||
          `Archive deploy: ${file?.originalname || 'bundle.zip'}`,
        environment: 'PRODUCTION',
      },
      organizationId,
      userId,
    );
    await this.prisma.project
      .update({
        where: { id: projectId },
        data: { sourceType: 'ARCHIVE', archiveKey },
      })
      .catch((err: any) =>
        this.logger.warn(
          `Archive deployment ${deployment.id} queued but project source update failed: ${err?.message || err}`,
        ),
      );
    return deployment;
  }

  async redeploy(
    userId: string,
    deploymentId: string,
    organizationId?: string,
  ) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (!this.hasProjectAccess(deployment.project, userId, organizationId)) {
      throw new ForbiddenException(
        'Not authorized to redeploy this deployment',
      );
    }

    return this.triggerDeployment(
      deployment.projectId,
      {
        branch: deployment.branch || 'main',
        commitHash: deployment.commitHash || undefined,
        archiveKey: deployment.archiveKey || undefined,
        commitMessage: `Redeploy: ${deployment.commitMessage || deployment.commitHash || deployment.id.substring(0, 8)}`,
        environment: (deployment.environment as any) || 'PRODUCTION',
        prNumber: deployment.prNumber || undefined,
      },
      organizationId,
      userId,
    );
  }

  private resolveProjectWithDecryptedEnv(project: any, targetEnv: string) {
    const normalizedEnv = (targetEnv || 'PRODUCTION').toUpperCase();
    const mergedByKey = new Map<string, string>();
    const secretValues = new Set<string>();
    const orderedVars = [...(project.envVars || [])].sort((a: any, b: any) => {
      const aAll = (a.environment || 'ALL').toUpperCase() === 'ALL' ? 0 : 1;
      const bAll = (b.environment || 'ALL').toUpperCase() === 'ALL' ? 0 : 1;
      return aAll - bAll;
    });
    for (const v of orderedVars) {
      const vEnv = (v.environment || 'ALL').toUpperCase();
      if (vEnv === 'ALL' || vEnv === normalizedEnv) {
        const plain = this.encryption.decrypt(v.value);
        mergedByKey.set(v.key, plain);
        if (
          plain &&
          (v.isSecret ||
            /secret|password|token|private_key|api_key|access_key/i.test(v.key))
        ) {
          secretValues.add(plain);
        }
      }
    }
    return {
      ...project,
      envVars: Array.from(mergedByKey.entries()).map(([key, value]) => ({
        key,
        value,
      })),
      secretValues: Array.from(secretValues),
    };
  }

  async rollback(
    userId: string,
    deploymentId: string,
    organizationId?: string,
  ) {
    const targetDeployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: {
        project: {
          include: {
            envVars: true,
            domains: { where: { verified: true } },
          },
        },
      },
    });

    if (!targetDeployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (
      !this.hasProjectAccess(targetDeployment.project, userId, organizationId)
    ) {
      throw new ForbiddenException('Not authorized to rollback this project');
    }

    if (
      targetDeployment.project.archivedAt ||
      targetDeployment.project.status === 'ARCHIVED'
    ) {
      throw new BadRequestException(
        'This project is archived and cannot receive deployments or rollbacks. Unarchive it first.',
      );
    }
    if (targetDeployment.project.status === 'STOPPED') {
      throw new BadRequestException(
        'This project is stopped. Start it before rolling back.',
      );
    }
    // Rollback is a production operation on a version that actually ran.
    // The console only offers it for older READY production deployments;
    // enforce the same here so the API cannot "roll back" to a preview
    // or a failed build.
    if (
      (targetDeployment.environment || 'PRODUCTION').toUpperCase() !==
      'PRODUCTION'
    ) {
      throw new BadRequestException(
        'Only production deployments can be rolled back to. Redeploy the preview instead.',
      );
    }
    if (targetDeployment.status !== 'READY') {
      throw new BadRequestException(
        `Cannot roll back to a deployment that is ${String(targetDeployment.status).toLowerCase()}; only a deployment that reached READY can be restored.`,
      );
    }

    if (targetDeployment.imageName) {
      const targetEnv = (
        targetDeployment.environment || 'PRODUCTION'
      ).toUpperCase();
      const decryptedProject = this.resolveProjectWithDecryptedEnv(
        targetDeployment.project,
        targetEnv,
      );
      const projectSecrets: string[] = Array.isArray(
        decryptedProject.secretValues,
      )
        ? decryptedProject.secretValues
        : [];
      // The image-swap path bypasses triggerDeployment's one-active-build
      // guard; a rollback racing a production build would fight over the
      // same route/containers.
      const activeBuilds = await this.prisma.deployment.count({
        where: {
          projectId: targetDeployment.projectId,
          environment: 'PRODUCTION',
          status: { in: ['QUEUED', 'BUILDING'] },
        },
      });
      if (activeBuilds >= 1) {
        throw new ConflictException(
          'A production deployment is already queued or building. Wait for it to finish or cancel it before rolling back.',
        );
      }
      const rollbackStartedAt = Date.now();
      let logs = `[ROLLBACK] Rolling back '${targetDeployment.project.name}' to immutable image '${targetDeployment.imageName}'...\n`;
      const rbDeployment = await this.prisma.deployment.create({
        data: {
          projectId: targetDeployment.projectId,
          status: 'BUILDING',
          branch: targetDeployment.branch || 'main',
          commitHash: targetDeployment.commitHash,
          commitMessage: `Rollback to ${targetDeployment.commitHash || targetDeployment.id.substring(0, 8)}`,
          environment: targetDeployment.environment || 'PRODUCTION',
          imageName: targetDeployment.imageName,
          buildLogs: logs,
        },
      });

      const appendRollbackLog = (msg: string) => {
        const clean = redactSecrets(msg, projectSecrets);
        logs += `${clean}\n`;
        this.gateway.emitLog(rbDeployment.id, clean);
      };

      try {
        await this.databasesService?.ensureAttachedDatabasesReadyAndConnected(
          targetDeployment.projectId,
          decryptedProject.envVars,
          (msg) => appendRollbackLog(msg),
        );

        const result = await this.appRunner.rollbackToImage(
          decryptedProject,
          targetDeployment.imageName,
          (msg) => appendRollbackLog(msg),
        );

        const finalContainerIds =
          Array.isArray(result.containerIds) && result.containerIds.length > 0
            ? result.containerIds
            : result.containerId
              ? [result.containerId]
              : [];

        const updated = await this.prisma.deployment.update({
          where: { id: rbDeployment.id },
          data: {
            status: 'READY',
            duration: Math.max(
              1,
              Math.round((Date.now() - rollbackStartedAt) / 1000),
            ),
            url: result.url,
            containerId: result.containerId,
            containerIds: finalContainerIds,
            replicas: Math.max(1, finalContainerIds.length),
            buildLogs: logs,
          },
        });

        await this.prisma.project.update({
          where: { id: targetDeployment.projectId },
          data: {
            containerId: result.containerId,
            containerIds: finalContainerIds,
          },
        });

        this.gateway.emitStatus(rbDeployment.id, 'READY', result.url);
        void this.activity?.recordAudit({
          organizationId: targetDeployment.project.organizationId,
          actorUserId: userId,
          category: 'deploy',
          action: 'DEPLOYMENT_ROLLBACK',
          title: `Triggered rollback on ${targetDeployment.project.name}`,
          subtitle: `Rolled back to ${targetDeployment.commitHash?.slice(0, 7) || targetDeployment.id.slice(0, 8)}`,
        });
        return updated;
      } catch (err: any) {
        const safeErr = redactSecrets(
          err?.message || String(err),
          projectSecrets,
        );
        logs += `[ERROR] Rollback failed: ${safeErr}\n`;
        const failureReason = this.extractFailureReason(logs, safeErr);
        await this.prisma.deployment.update({
          where: { id: rbDeployment.id },
          data: { status: 'ERROR', buildLogs: logs, failureReason },
        });
        this.gateway.emitStatus(rbDeployment.id, 'ERROR');
        throw err;
      }
    }

    return this.triggerDeployment(
      targetDeployment.projectId,
      {
        branch: targetDeployment.branch || 'main',
        commitHash: targetDeployment.commitHash || undefined,
        archiveKey: targetDeployment.archiveKey || undefined,
        commitMessage: `Rollback to deployment ${targetDeployment.commitHash || targetDeployment.id.substring(0, 8)}`,
        environment: (targetDeployment.environment as any) || 'PRODUCTION',
      },
      organizationId,
      userId,
    );
  }

  async deployImageTag(
    userId: string,
    projectId: string,
    imageTag: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        envVars: true,
        domains: { where: { verified: true } },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (!this.hasProjectAccess(project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized to deploy this project');
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'This project is archived and cannot receive deployments. Unarchive it first.',
      );
    }
    if (project.status === 'STOPPED') {
      throw new BadRequestException(
        'This project is stopped. Start it before deploying an image.',
      );
    }
    const tag = validateUserImageReference(imageTag).reference;

    let logs = `[IMAGE] Deploying prebuilt image '${tag}'...\n`;
    const deployment = await this.prisma.deployment.create({
      data: {
        projectId: project.id,
        status: 'BUILDING',
        branch: project.branch || 'main',
        commitMessage: `Deploy image ${tag}`,
        environment: 'PRODUCTION',
        imageName: tag,
        buildLogs: logs,
      },
    });
    const append = (msg: string) => {
      const clean = redactSecrets(msg);
      logs += `${clean}\n`;
      if (logs.length > MAX_BUILD_LOG_CHARS) {
        logs = logs.slice(-MAX_BUILD_LOG_CHARS);
      }
      this.gateway.emitLog(deployment.id, clean);
    };

    try {
      await this.appRunner.pullImage(tag, append);
      const decryptedProject = this.resolveProjectWithDecryptedEnv(
        project,
        'PRODUCTION',
      );
      await this.databasesService?.ensureAttachedDatabasesReadyAndConnected(
        project.id,
        decryptedProject.envVars,
        append,
      );
      const result = await this.appRunner.rollbackToImage(
        decryptedProject,
        tag,
        append,
      );
      const finalContainerIds =
        Array.isArray(result.containerIds) && result.containerIds.length > 0
          ? result.containerIds
          : result.containerId
            ? [result.containerId]
            : [];
      const updated = await this.prisma.deployment.update({
        where: { id: deployment.id },
        data: {
          status: 'READY',
          url: result.url,
          containerId: result.containerId,
          containerIds: finalContainerIds,
          replicas: Math.max(1, finalContainerIds.length),
          imageName: tag,
          buildLogs: logs,
        },
      });
      await this.prisma.project.update({
        where: { id: project.id },
        data: {
          containerId: result.containerId,
          containerIds: finalContainerIds,
        },
      });
      this.gateway.emitStatus(deployment.id, 'READY', result.url);
      void this.activity?.recordAudit({
        organizationId: project.organizationId,
        actorUserId: userId,
        category: 'deploy',
        action: 'DEPLOYMENT_IMAGE_READY',
        title: `Deployed image ${tag} to ${project.name}`,
        subtitle: `Image ${tag} is live`,
      });
      return updated;
    } catch (err: any) {
      const errMessage = err?.message || String(err);
      logs += `[ERROR] Image deploy failed: ${errMessage}\n`;
      const failureReason = this.extractFailureReason(logs, errMessage);
      await this.prisma.deployment.update({
        where: { id: deployment.id },
        data: { status: 'ERROR', buildLogs: logs, failureReason },
      });
      this.gateway.emitStatus(deployment.id, 'ERROR');
      throw new Error(failureReason);
    }
  }

  async restart(userId: string, deploymentId: string, organizationId?: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (!this.hasProjectAccess(deployment.project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized to restart this deployment');
    }

    return this.triggerDeployment(
      deployment.projectId,
      {
        branch: deployment.branch || 'main',
        commitHash: deployment.commitHash || undefined,
        archiveKey: deployment.archiveKey || undefined,
        commitMessage: `Restart deployment (${deployment.commitHash || deployment.id.substring(0, 8)})`,
        environment: (deployment.environment as any) || 'PRODUCTION',
        prNumber: deployment.prNumber || undefined,
      },
      organizationId,
      userId,
    );
  }

  async listAll(
    userId: string,
    organizationId?: string,
    filters?: {
      status?: string;
      environment?: string;
      projectId?: string;
      search?: string;
    },
  ) {
    const projectScope = workspaceWhere(userId, organizationId);
    const where: any = {
      project: projectScope,
    };

    if (filters?.projectId && filters.projectId !== 'ALL') {
      where.projectId = filters.projectId;
    }

    if (filters?.environment && filters.environment !== 'ALL') {
      where.environment = filters.environment.toUpperCase();
    }

    if (filters?.status && filters.status !== 'ALL') {
      const normalized = filters.status.toUpperCase();
      if (normalized === 'BUILDING') {
        where.status = { in: ['BUILDING', 'QUEUED'] };
      } else if (normalized === 'FAILED' || normalized === 'ERROR') {
        where.status = { in: ['FAILED', 'ERROR'] };
      } else {
        where.status = normalized;
      }
    }

    if (filters?.search?.trim()) {
      const q = filters.search.trim();
      where.OR = [
        { commitMessage: { contains: q, mode: 'insensitive' } },
        { commitHash: { contains: q, mode: 'insensitive' } },
        { branch: { contains: q, mode: 'insensitive' } },
        { project: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const [deployments, projects] = await Promise.all([
      this.prisma.deployment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          projectId: true,
          status: true,
          commitHash: true,
          commitMessage: true,
          branch: true,
          environment: true,
          prNumber: true,
          failureReason: true,
          duration: true,
          url: true,
          createdAt: true,
          updatedAt: true,
          project: {
            select: {
              id: true,
              name: true,
              framework: true,
              appType: true,
              branch: true,
              owner: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.project.findMany({
        where: projectScope,
        orderBy: { name: 'asc' },
        select: {
          id: true,
          name: true,
          framework: true,
        },
      }),
    ]);

    return {
      deployments,
      projects,
    };
  }

  async getOne(userId: string, deploymentId: string, organizationId?: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            ownerId: true,
            organizationId: true,
            framework: true,
            appType: true,
            branch: true,
          },
        },
      },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (!this.hasProjectAccess(deployment.project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized');
    }

    return deployment;
  }

  async getLogs(userId: string, deploymentId: string, organizationId?: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (!this.hasProjectAccess(deployment.project, userId, organizationId)) {
      throw new ForbiddenException('Not authorized');
    }

    return {
      deploymentId: deployment.id,
      status: deployment.status,
      logs: deployment.buildLogs || '',
    };
  }

  async executeBuildJob(
    projectId: string,
    deploymentId: string,
    branch: string,
    gitToken?: string | null,
    externalSignal?: AbortSignal,
    attemptInfo?: { attempt: number; maxAttempts: number },
  ) {
    const initialCheck = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
    });

    if (
      !initialCheck ||
      ['CANCELLED', 'FAILED', 'READY', 'STOPPED'].includes(initialCheck.status)
    ) {
      // FAILED = reaper/timeout terminal state; a queued job that fires
      // late must not resurrect it. ERROR is retryable (BullMQ attempts).
      this.logger.log(
        `Deployment ${deploymentId} is ${initialCheck?.status || 'deleted'}; not executing.`,
      );
      return;
    }
    const attempt = attemptInfo?.attempt ?? 1;
    const maxAttempts = attemptInfo?.maxAttempts ?? 1;

    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        envVars: true,
        domains: {
          where: { verified: true, redirectTo: null },
          select: { domain: true },
        },
      },
    });

    if (!project || initialCheck.projectId !== projectId) {
      this.logger.warn(
        `Project ${projectId} deleted before build ${deploymentId} ran`,
      );
      await this.prisma.deployment
        .update({
          where: { id: deploymentId },
          data: {
            status: 'FAILED',
            failureReason: 'Project was deleted before the build ran.',
          },
        })
        .catch(() => {});
      return;
    }
    // Stop/archive cancel active deployments, but a job can still be
    // picked up in the gap (or queued by a path that raced the stop).
    // Never revive a stopped/archived project from the queue.
    if (
      project.archivedAt ||
      project.status === 'ARCHIVED' ||
      project.status === 'STOPPED'
    ) {
      const reason =
        project.status === 'STOPPED'
          ? 'Project was stopped before the build ran.'
          : 'Project was archived before the build ran.';
      await this.prisma.deployment
        .update({
          where: { id: deploymentId },
          data: {
            status: 'CANCELLED',
            failureReason: reason,
            buildLogs: `${initialCheck.buildLogs || ''}[CANCELLED] ${reason}\n`,
          },
        })
        .catch(() => {});
      this.gateway.emitStatus(deploymentId, 'CANCELLED');
      return;
    }
    if (!gitToken) {
      const owner = await this.prisma.project
        .findUnique({
          where: { id: projectId },
          select: {
            owner: {
              select: {
                accounts: {
                  select: { provider: true, accessToken: true },
                },
              },
            },
          },
        })
        .catch(() => null);
      const githubAccount = (owner as any)?.owner?.accounts?.find(
        (a: any) => a.provider?.toUpperCase() === 'GITHUB',
      );
      if (githubAccount?.accessToken) {
        gitToken = this.encryption.decrypt(githubAccount.accessToken);
      }
    }

    // Filter environment variables by deployment environment (PRODUCTION or PREVIEW)
    // and decrypt stored values for build/container injection
    const targetEnv = (initialCheck.environment || 'PRODUCTION').toUpperCase();
    const decryptedProject = this.resolveProjectWithDecryptedEnv(
      project,
      targetEnv,
    );

    const projectSecrets: string[] = [
      ...(Array.isArray(decryptedProject.secretValues)
        ? decryptedProject.secretValues
        : []),
      ...(gitToken ? [gitToken] : []),
    ];

    const startTime = Date.now();
    let accumulatedLogs =
      `[INFO] BullMQ build worker picked up '${project.name}'.\n` +
      `[INFO] Target environment: ${targetEnv} | Branch: ${branch} | Service type: ${project.appType}\n` +
      `[INFO] Resource limits: ${project.cpuLimit} vCPU / ${project.memoryLimitMb} MB RAM\n` +
      `[INFO] Environment variables loaded: ${decryptedProject.envVars.length} (scoped for ${targetEnv})\n`;

    // Exact-value redaction: a build step echoing one of the project's own
    // secrets (printenv, a failing migration printing DATABASE_URL, ...)
    // must not persist it in build logs. Pattern redaction alone misses
    // arbitrary secret formats.
    const secretValues = (decryptedProject.envVars || [])
      .map((v: any) => String(v.value || ''))
      .filter((v: string) => v.length >= 8);
    if (gitToken && gitToken.length >= 8) secretValues.push(gitToken);
    const scrub = (text: string) => {
      let out = redactSecrets(text);
      for (const secret of secretValues) {
        if (out.includes(secret)) out = out.split(secret).join('***');
      }
      return out;
    };
    const appendLog = (msg: string) => {
      const timestamp = new Date().toISOString().substring(11, 19);
      const formatted = `[${timestamp}] ${redactSecrets(scrub(msg), projectSecrets)}`;
      accumulatedLogs += formatted + '\n';
      if (accumulatedLogs.length > MAX_BUILD_LOG_CHARS) {
        accumulatedLogs =
          '[... earlier build output truncated ...]\n' +
          accumulatedLogs.slice(-MAX_BUILD_LOG_CHARS);
      }
      this.gateway.emitLog(deploymentId, formatted);
    };

    try {
      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'BUILDING',
          buildLogs: accumulatedLogs,
        },
      });
      this.gateway.emitStatus(deploymentId, 'BUILDING');
    } catch (err) {
      this.logger.error(
        `Failed to mark deployment ${deploymentId} as BUILDING`,
        err,
      );
    }

    let flushingLogs = false;
    const flushInterval = setInterval(async () => {
      if (flushingLogs) return;
      flushingLogs = true;
      try {
        await this.prisma.deployment.update({
          where: { id: deploymentId },
          data: { buildLogs: accumulatedLogs },
        });
      } catch {
      } finally {
        flushingLogs = false;
      }
    }, 1500);
    flushInterval.unref?.();

    try {
      // Check cancellation right before triggering container build
      const checkStatus = await this.prisma.deployment.findUnique({
        where: { id: deploymentId },
        select: { status: true },
      });
      if (checkStatus?.status === 'CANCELLED') {
        throw new Error('DEPLOYMENT_CANCELLED');
      }

      const buildAbortController = new AbortController();
      const onExternalAbort = () => buildAbortController.abort();
      if (externalSignal) {
        if (externalSignal.aborted) buildAbortController.abort();
        else
          externalSignal.addEventListener('abort', onExternalAbort, {
            once: true,
          });
      }
      const buildTimeout = setTimeout(
        () => {
          buildAbortController.abort();
        },
        10 * 60 * 1000,
      );
      // Cancellation must interrupt a running build, not just be noticed
      // after it finishes and has already swapped traffic.
      const cancelPoll = setInterval(async () => {
        try {
          const row = await this.prisma.deployment.findUnique({
            where: { id: deploymentId },
            select: { status: true },
          });
          if (row?.status === 'CANCELLED') buildAbortController.abort();
        } catch {}
      }, 2000);
      cancelPoll.unref?.();

      let result;
      try {
        await this.databasesService?.ensureAttachedDatabasesReadyAndConnected(
          project.id,
          decryptedProject.envVars,
          (msg) => appendLog(msg),
          buildAbortController.signal,
        );

        result = await this.appRunner.deployApp(
          decryptedProject,
          branch,
          gitToken,
          (msg) => {
            appendLog(msg);
          },
          {
            environment: targetEnv,
            prNumber: initialCheck.prNumber || undefined,
            commitHash: initialCheck.commitHash || undefined,
            archiveKey:
              initialCheck.archiveKey || project.archiveKey || undefined,
            deploymentId,
            signal: buildAbortController.signal,
          },
        );
      } finally {
        clearTimeout(buildTimeout);
        clearInterval(cancelPoll);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }

      // Check if cancelled during deployment
      const finalCheck = await this.prisma.deployment.findUnique({
        where: { id: deploymentId },
        select: { status: true },
      });
      if (finalCheck?.status === 'CANCELLED') {
        // The new containers are up but the user cancelled: remove them
        // instead of leaving unrecorded containers serving traffic.
        for (const cid of result.containerIds || [result.containerId]) {
          if (cid) await this.appRunner.stopContainer(cid).catch(() => {});
        }
        throw new Error('DEPLOYMENT_CANCELLED');
      }

      const duration = Math.max(1, Math.round((Date.now() - startTime) / 1000));
      appendLog(
        `[SUCCESS] ${targetEnv} container running and healthy at: ${result.url}`,
      );

      const finalContainerIds =
        Array.isArray(result.containerIds) && result.containerIds.length > 0
          ? result.containerIds
          : result.containerId
            ? [result.containerId]
            : [];

      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'READY',
          duration,
          url: result.url,
          containerId: result.containerId,
          containerIds: finalContainerIds,
          replicas: Math.max(1, finalContainerIds.length),
          imageName: result.imageName,
          buildLogs: accumulatedLogs,
        },
      });

      if (targetEnv !== 'PREVIEW') {
        await this.prisma.project.update({
          where: { id: project.id },
          data: {
            containerId: result.containerId,
            containerIds: finalContainerIds,
          },
        });
      } else if (typeof this.prisma.deployment.findMany === 'function') {
        // Retire previous live preview containers for the same PR or preview branch
        const supersedeWhere = initialCheck.prNumber
          ? { prNumber: initialCheck.prNumber }
          : { prNumber: null, branch };
        const previousPreviews = await this.prisma.deployment.findMany({
          where: {
            projectId: project.id,
            environment: 'PREVIEW',
            id: { not: deploymentId },
            status: 'READY',
            ...supersedeWhere,
          },
          select: { id: true, containerId: true },
        });

        for (const prev of previousPreviews) {
          if (prev.containerId && prev.containerId !== result.containerId) {
            await this.appRunner.stopContainer(prev.containerId);
          }
          await this.prisma.deployment.update({
            where: { id: prev.id },
            data: { status: 'STOPPED', containerId: null, url: null },
          });
          this.gateway.emitStatus(prev.id, 'STOPPED');
        }
      }

      this.gateway.emitStatus(deploymentId, 'READY', result.url);
      void this.reportToGithub({
        project,
        deploymentId,
        commitHash: initialCheck.commitHash,
        prNumber: initialCheck.prNumber,
        environment: targetEnv,
        token: gitToken,
        state: 'success',
        description: `${targetEnv === 'PREVIEW' ? 'Preview' : 'Production'} deployment ready`,
        previewUrl: result.url,
      });
      void this.activity?.notifyWebhook(
        project.organizationId,
        'deployment.ready',
        {
          projectId: project.id,
          projectName: project.name,
          deploymentId,
          url: result.url,
          message: `Deployment for ${project.name} is READY (${result.url || 'live'})`,
        },
      );
    } catch (err: any) {
      const duration = Math.max(1, Math.round((Date.now() - startTime) / 1000));

      const statusRow = await this.prisma.deployment
        .findUnique({ where: { id: deploymentId }, select: { status: true } })
        .catch(() => null);
      if (
        err.message === 'DEPLOYMENT_CANCELLED' ||
        statusRow?.status === 'CANCELLED'
      ) {
        appendLog(`[CANCELLED] Deployment aborted by user request.`);
        await this.prisma.deployment.update({
          where: { id: deploymentId },
          data: {
            status: 'CANCELLED',
            duration,
            buildLogs: accumulatedLogs,
          },
        });
        this.gateway.emitStatus(deploymentId, 'CANCELLED');
        return;
      }

      const safeErr = redactSecrets(err?.message || err, projectSecrets);
      appendLog(`[ERROR] Deployment failed: ${safeErr}`);
      const failureReason = this.extractFailureReason(accumulatedLogs, safeErr);

      const willRetry = attempt < maxAttempts;
      if (willRetry) {
        appendLog(
          `[RETRY] Attempt ${attempt}/${maxAttempts} failed; BullMQ will retry with backoff.`,
        );
      }
      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: willRetry ? 'QUEUED' : 'ERROR',
          duration,
          buildLogs: accumulatedLogs,
          failureReason,
        },
      });

      this.gateway.emitStatus(deploymentId, willRetry ? 'QUEUED' : 'ERROR');
      if (!willRetry) {
        void this.reportToGithub({
          project,
          deploymentId,
          commitHash: initialCheck.commitHash,
          prNumber: initialCheck.prNumber,
          environment: targetEnv,
          token: gitToken,
          state: 'failure',
          description: `${targetEnv === 'PREVIEW' ? 'Preview' : 'Production'} deployment failed`,
        });
      }
      if (!willRetry && this.email) {
        // Deploy-failed email to the project owner; delivery failure is
        // logged in email_deliveries and never masks the deploy error.
        void (async () => {
          const owner = await (this.prisma.user as any)
            ?.findUnique?.({
              where: { id: (project as any).ownerId },
              select: { email: true },
            })
            ?.catch?.(() => null);
          if (owner?.email) {
            await this.email!.sendDeployFailedEmail(
              owner.email,
              project.name,
              failureReason,
            );
          }
        })().catch(() => undefined);
      }
      void this.activity?.notifyWebhook(
        project.organizationId,
        'deployment.failed',
        {
          projectId: project.id,
          projectName: project.name,
          deploymentId,
          failureReason,
          message: `Deployment for ${project.name} FAILED: ${failureReason}`,
        },
      );
      this.logger.error(
        `Deployment ${deploymentId} failed for project '${project.name}': ${err.message}`,
        err.stack,
      );
      if (attempt < maxAttempts) {
        // Rethrow so BullMQ's retry policy actually engages; swallowing
        // the error here made `attempts: 3` dead configuration.
        throw err;
      }
    } finally {
      clearInterval(flushInterval);
    }
  }

  /**
   * Best-effort GitHub commit-status / PR-comment link-back using the
   * project owner's OAuth token. Never throws and never blocks a deploy:
   * no linked GitHub, a revoked token, or a GitHub outage simply means no
   * link-back (the console remains the source of truth).
   */
  private async reportToGithub(input: {
    project: { id: string; name: string; repositoryUrl?: string | null };
    deploymentId: string;
    commitHash?: string | null;
    prNumber?: number | null;
    environment: string;
    token?: string | null;
    state: 'pending' | 'success' | 'failure';
    description: string;
    previewUrl?: string | null;
  }): Promise<void> {
    try {
      const repoFullName = parseRepoFullNameFromUrl(
        input.project.repositoryUrl,
      );
      if (!repoFullName || !input.commitHash || !input.token) return;
      const protection =
        input.environment === 'PREVIEW'
          ? await this.protection.getConfig(input.project.id).catch(() => null)
          : null;
      const result = await reportDeploymentToGithub({
        token: input.token,
        target: {
          repoFullName,
          commitSha: input.commitHash,
          environment:
            input.environment === 'PREVIEW' ? 'PREVIEW' : 'PRODUCTION',
          prNumber: input.prNumber,
          projectId: input.project.id,
          projectName: input.project.name,
        },
        state: input.state,
        description: input.description,
        targetUrl: consoleDeploymentUrl(input.project.id, input.deploymentId),
        previewUrl: input.previewUrl,
        protectedPreview: Boolean(protection?.enabled),
      });
      if (!result.statusPosted && !result.commentPosted) {
        this.logger.warn(
          `GitHub link-back not posted for deployment ${input.deploymentId} (token missing/revoked or GitHub unreachable).`,
        );
      }
    } catch (err: any) {
      this.logger.warn(
        `GitHub link-back failed for deployment ${input.deploymentId}: ${err?.message || err}`,
      );
    }
  }

  private extractFailureReason(logs: string, errMessage: string): string {
    const tailLines = (logs || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(-15);
    const joined = `${tailLines.join('\n')}\n${errMessage || ''}`;

    if (/validation failed:|Unsupported runtimeVersion/i.test(joined)) {
      const match = joined.match(
        /((?:PHP\/Laravel|Java\/Spring Boot|Go|\.NET \/ ASP\.NET Core|Python|Node\.js) project validation failed:[^\n]+|Unsupported runtimeVersion[^\n]+)/i,
      );
      if (match) return match[1].trim().slice(0, 180);
    }
    if (
      /open '\/app\/package\.json'|Could not read package\.json/i.test(joined)
    ) {
      return 'Missing package.json in repository root (check Root Directory setting).';
    }
    if (/Missing script:\s*"?start"?/i.test(joined)) {
      return 'Missing "start" script in package.json.';
    }
    if (/failed health check|ECONNREFUSED|not healthy/i.test(joined)) {
      return 'Container failed health check (app did not listen on 0.0.0.0:$PORT).';
    }
    if (/timed out|Aborted|timeout/i.test(joined)) {
      return 'Build exceeded the 10-minute timeout limit.';
    }
    if (/exceeds the 500 MB/i.test(joined)) {
      return 'Repository exceeds the 500 MB workspace size limit.';
    }
    const errLine = [...tailLines]
      .reverse()
      .find(
        (l) =>
          /error|failed|enoent|cannot/i.test(l) &&
          !l.startsWith('[ERROR] Deployment failed:'),
      );
    return (
      errLine ||
      errMessage ||
      'Build failed. Inspect logs for details.'
    ).slice(0, 180);
  }
}
