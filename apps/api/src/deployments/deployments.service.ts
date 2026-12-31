import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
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
export class DeploymentsService implements OnModuleInit {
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
  ) {
    this.archive = archiveService || new ArchiveService();
  }

  async onModuleInit() {
    try {
      await this.recoverStaleBuilds();
    } catch (err: any) {
      this.logger.warn(`Stale build recovery sweep failed: ${err.message}`);
    }
  }

  async recoverStaleBuilds() {
    const cutoff = new Date(Date.now() - 10 * 60 * 1000);
    const stale = await this.prisma.deployment.findMany({
      where: {
        status: { in: ['BUILDING', 'QUEUED'] },
        updatedAt: { lt: cutoff },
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
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Project is archived. Unarchive it before triggering a deployment.',
      );
    }

    const branch = dto?.branch || project.branch || 'main';
    // Never invent a commit hash: a random value would be used to pin the
    // checkout and the build would fail. Null means "use the branch head".
    const commitHash = dto?.commitHash?.trim() || null;
    const commitMessage = dto?.commitMessage || 'Manual deployment triggered';
    const archiveKey = dto?.archiveKey?.trim() || project.archiveKey || null;
    const sourceType = archiveKey ? 'ARCHIVE' : project.sourceType || 'GIT';
    const replicas = Math.max(1, Math.min(10, Number(project.replicas || 1)));
    const environment =
      dto?.environment ||
      (dto?.branch && project.branch && dto.branch !== project.branch
        ? 'PREVIEW'
        : 'PRODUCTION');
    const prNumber = dto?.prNumber || null;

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

    const githubAccount = (project.owner as any)?.accounts?.find(
      (a: any) => a.provider?.toUpperCase() === 'GITHUB',
    );
    const gitToken = githubAccount?.accessToken
      ? this.encryption.decrypt(githubAccount.accessToken)
      : null;

    await this.buildsQueue.add(
      'build',
      {
        projectId: project.id,
        deploymentId: deployment.id,
        branch,
        gitToken,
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
    );

    this.gateway.emitStatus(deployment.id, 'QUEUED');
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: project.ownerId,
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

    if (['READY', 'ERROR', 'CANCELLED'].includes(deployment.status)) {
      return {
        success: false,
        message: `Deployment is already ${deployment.status.toLowerCase()}`,
      };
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

    const { archiveKey } = this.archive.saveValidatedArchive(projectId, file);
    await this.prisma.project.update({
      where: { id: projectId },
      data: {
        sourceType: 'ARCHIVE',
        archiveKey,
        status: 'ACTIVE',
      },
    });

    return this.triggerDeployment(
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
    );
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
    );
  }

  private resolveProjectWithDecryptedEnv(project: any, targetEnv: string) {
    const normalizedEnv = (targetEnv || 'PRODUCTION').toUpperCase();
    const mergedByKey = new Map<string, string>();
    const orderedVars = [...(project.envVars || [])].sort((a: any, b: any) => {
      const aAll = (a.environment || 'ALL').toUpperCase() === 'ALL' ? 0 : 1;
      const bAll = (b.environment || 'ALL').toUpperCase() === 'ALL' ? 0 : 1;
      return aAll - bAll;
    });
    for (const v of orderedVars) {
      const vEnv = (v.environment || 'ALL').toUpperCase();
      if (vEnv === 'ALL' || vEnv === normalizedEnv) {
        mergedByKey.set(v.key, this.encryption.decrypt(v.value));
      }
    }
    return {
      ...project,
      envVars: Array.from(mergedByKey.entries()).map(([key, value]) => ({
        key,
        value,
      })),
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

    if (targetDeployment.imageName) {
      const targetEnv = (
        targetDeployment.environment || 'PRODUCTION'
      ).toUpperCase();
      const decryptedProject = this.resolveProjectWithDecryptedEnv(
        targetDeployment.project,
        targetEnv,
      );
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

      try {
        await this.databasesService?.ensureAttachedDatabasesReadyAndConnected(
          targetDeployment.projectId,
          decryptedProject.envVars,
          (msg) => {
            logs += `${msg}\n`;
            this.gateway.emitLog(rbDeployment.id, msg);
          },
        );

        const result = await this.appRunner.rollbackToImage(
          decryptedProject,
          targetDeployment.imageName,
          (msg) => {
            logs += `${msg}\n`;
            this.gateway.emitLog(rbDeployment.id, msg);
          },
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
        logs += `[ERROR] Rollback failed: ${err.message}\n`;
        const failureReason = this.extractFailureReason(logs, err.message);
        await this.prisma.deployment.update({
          where: { id: rbDeployment.id },
          data: { status: 'ERROR', buildLogs: logs, failureReason },
        });
        this.gateway.emitStatus(rbDeployment.id, 'ERROR');
        throw err;
      }
    }

    return this.triggerDeployment(targetDeployment.projectId, {
      branch: targetDeployment.branch || 'main',
      commitHash: targetDeployment.commitHash || undefined,
      commitMessage: `Rollback to deployment ${targetDeployment.commitHash || targetDeployment.id.substring(0, 8)}`,
      environment: (targetDeployment.environment as any) || 'PRODUCTION',
    });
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
    const tag = (imageTag || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{1,199}$/.test(tag)) {
      throw new BadRequestException(
        'Enter a valid image tag, for example semay/my-app:latest.',
      );
    }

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
      logs += `${msg}\n`;
      this.gateway.emitLog(deployment.id, msg);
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

    return this.triggerDeployment(deployment.projectId, {
      branch: deployment.branch || 'main',
      commitHash: deployment.commitHash || undefined,
      commitMessage: `Restart deployment (${deployment.commitHash || deployment.id.substring(0, 8)})`,
      environment: (deployment.environment as any) || 'PRODUCTION',
    });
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
  ) {
    const initialCheck = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
    });

    if (!initialCheck || initialCheck.status === 'CANCELLED') {
      this.logger.log(
        `Deployment ${deploymentId} was cancelled or deleted before execution.`,
      );
      return;
    }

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

    if (!project) {
      this.logger.warn(
        `Project ${projectId} deleted before build ${deploymentId} ran`,
      );
      return;
    }

    // Filter environment variables by deployment environment (PRODUCTION or PREVIEW)
    // and decrypt stored values for build/container injection
    const targetEnv = (initialCheck.environment || 'PRODUCTION').toUpperCase();
    const decryptedProject = this.resolveProjectWithDecryptedEnv(
      project,
      targetEnv,
    );

    const startTime = Date.now();
    let accumulatedLogs =
      `[INFO] BullMQ build worker picked up '${project.name}'.\n` +
      `[INFO] Target environment: ${targetEnv} | Branch: ${branch} | Service type: ${project.appType}\n` +
      `[INFO] Resource limits: ${project.cpuLimit} vCPU / ${project.memoryLimitMb} MB RAM\n` +
      `[INFO] Environment variables loaded: ${decryptedProject.envVars.length} (scoped for ${targetEnv})\n`;

    const appendLog = (msg: string) => {
      const timestamp = new Date().toISOString().substring(11, 19);
      const formatted = `[${timestamp}] ${redactSecrets(msg)}`;
      accumulatedLogs += formatted + '\n';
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
        externalSignal?.removeEventListener('abort', onExternalAbort);
      }

      // Check if cancelled during deployment
      const finalCheck = await this.prisma.deployment.findUnique({
        where: { id: deploymentId },
        select: { status: true },
      });
      if (finalCheck?.status === 'CANCELLED') {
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

      if (err.message === 'DEPLOYMENT_CANCELLED') {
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

      appendLog(`[ERROR] Deployment failed: ${err.message || err}`);
      const failureReason = this.extractFailureReason(
        accumulatedLogs,
        err.message || String(err),
      );

      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'ERROR',
          duration,
          buildLogs: accumulatedLogs,
          failureReason,
        },
      });

      this.gateway.emitStatus(deploymentId, 'ERROR');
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
    } finally {
      clearInterval(flushInterval);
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
