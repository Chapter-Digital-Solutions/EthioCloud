import { Injectable, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { AppRunnerService } from './app-runner.service';
import { DeploymentsGateway } from './deployments.gateway';
import { BuildJobData } from './deployments.processor';

export class TriggerDeployDto {
  branch?: string;
  commitHash?: string;
  commitMessage?: string;
}

@Injectable()
export class DeploymentsService {
  private readonly logger = new Logger(DeploymentsService.name);

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private appRunner: AppRunnerService,
    private gateway: DeploymentsGateway,
    @InjectQueue('builds') private readonly buildsQueue: Queue<BuildJobData>,
  ) {}

  async triggerDeployment(projectId: string, dto?: TriggerDeployDto) {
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

    const branch = dto?.branch || 'main';
    const commitHash = dto?.commitHash || Math.random().toString(16).substring(2, 10);
    const commitMessage = dto?.commitMessage || 'Manual deployment triggered';

    const initialLog = `[INFO] Enqueued build job for '${project.name}' (${branch} @ ${commitHash})...\n`;

    const deployment = await this.prisma.deployment.create({
      data: {
        projectId: project.id,
        status: 'QUEUED',
        branch,
        commitHash,
        commitMessage,
        buildLogs: initialLog,
      },
    });

    const githubAccount = (project.owner as any)?.accounts?.find(
      (a: any) => a.provider?.toUpperCase() === 'GITHUB',
    );
    const gitToken = githubAccount?.accessToken || null;

    await this.buildsQueue.add(
      'build',
      {
        projectId: project.id,
        deploymentId: deployment.id,
        branch,
        gitToken,
      },
      {
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    );

    this.gateway.emitStatus(deployment.id, 'QUEUED');
    return deployment;
  }

  async rollback(userId: string, deploymentId: string) {
    const targetDeployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!targetDeployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (targetDeployment.project.ownerId !== userId) {
      throw new ForbiddenException('Not authorized to rollback this project');
    }

    return this.triggerDeployment(targetDeployment.projectId, {
      branch: targetDeployment.branch || 'main',
      commitHash: targetDeployment.commitHash || undefined,
      commitMessage: `Rollback to deployment ${targetDeployment.commitHash || targetDeployment.id.substring(0, 8)}`,
    });
  }

  async restart(userId: string, deploymentId: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (deployment.project.ownerId !== userId) {
      throw new ForbiddenException('Not authorized to restart this deployment');
    }

    return this.triggerDeployment(deployment.projectId, {
      branch: deployment.branch || 'main',
      commitHash: deployment.commitHash || undefined,
      commitMessage: `Restart deployment (${deployment.commitHash || deployment.id.substring(0, 8)})`,
    });
  }

  async getLogs(userId: string, deploymentId: string) {
    const deployment = await this.prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: { project: true },
    });

    if (!deployment) {
      throw new NotFoundException('Deployment not found');
    }

    if (deployment.project.ownerId !== userId) {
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
  ) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: { envVars: true },
    });

    if (!project) {
      this.logger.warn(`Project ${projectId} deleted before build ${deploymentId} ran`);
      return;
    }

    // Decrypt stored environment variables for build/container injection
    const decryptedProject = {
      ...project,
      envVars: (project.envVars || []).map((v) => ({
        key: v.key,
        value: this.encryption.decrypt(v.value),
      })),
    };

    const startTime = Date.now();
    let accumulatedLogs =
      `[INFO] BullMQ build worker picked up '${project.name}'.\n` +
      `[INFO] Target branch: ${branch} | Service type: ${project.appType}\n` +
      `[INFO] Resource limits: ${project.cpuLimit} vCPU / ${project.memoryLimitMb} MB RAM\n` +
      `[INFO] Environment variables loaded: ${decryptedProject.envVars.length}\n`;

    const appendLog = (msg: string) => {
      const timestamp = new Date().toISOString().substring(11, 19);
      const formatted = `[${timestamp}] ${msg}`;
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
      this.logger.error(`Failed to mark deployment ${deploymentId} as BUILDING`, err);
    }

    const flushInterval = setInterval(async () => {
      try {
        await this.prisma.deployment.update({
          where: { id: deploymentId },
          data: { buildLogs: accumulatedLogs },
        });
      } catch {}
    }, 1500);

    try {
      const result = await this.appRunner.deployApp(
        decryptedProject,
        branch,
        gitToken,
        (msg) => appendLog(msg),
      );

      const duration = Math.max(1, Math.round((Date.now() - startTime) / 1000));
      appendLog(`[SUCCESS] Container running and healthy at: ${result.url}`);

      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'READY',
          duration,
          url: result.url,
          containerId: result.containerId,
          imageName: result.imageName,
          buildLogs: accumulatedLogs,
        },
      });

      await this.prisma.project.update({
        where: { id: project.id },
        data: { containerId: result.containerId },
      });

      this.gateway.emitStatus(deploymentId, 'READY', result.url);
    } catch (err: any) {
      const duration = Math.max(1, Math.round((Date.now() - startTime) / 1000));
      appendLog(`[ERROR] Deployment failed: ${err.message || err}`);

      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'ERROR',
          duration,
          buildLogs: accumulatedLogs,
        },
      });

      this.gateway.emitStatus(deploymentId, 'ERROR');
      this.logger.error(
        `Deployment ${deploymentId} failed for project '${project.name}': ${err.message}`,
        err.stack,
      );
    } finally {
      clearInterval(flushInterval);
    }
  }
}
