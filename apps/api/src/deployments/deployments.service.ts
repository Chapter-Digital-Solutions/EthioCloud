import { Injectable, NotFoundException, ForbiddenException, Logger } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { AppRunnerService } from './app-runner.service';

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
    private appRunner: AppRunnerService,
  ) {}

  async triggerDeployment(projectId: string, dto?: TriggerDeployDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      include: {
        envVars: true,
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

    const deployment = await this.prisma.deployment.create({
      data: {
        projectId: project.id,
        status: 'QUEUED',
        branch,
        commitHash,
        commitMessage,
        buildLogs: `[INFO] Initializing deployment worker for project '${project.name}'...\n[INFO] Target branch: ${branch} (${commitHash})\n[INFO] Enqueued in build worker...\n`,
      },
    });

    // Extract gitToken if available from user's linked GitHub account
    const githubAccount = (project.owner as any)?.accounts?.find(
      (a: any) => a.provider?.toUpperCase() === 'GITHUB',
    );
    const gitToken = githubAccount?.accessToken || null;

    this.runBuildPipeline(project, deployment.id, branch, gitToken).catch((err) => {
      this.logger.error(`Unhandled build error for deployment ${deployment.id}: ${err.message}`, err.stack);
    });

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

  private async runBuildPipeline(
    project: any,
    deploymentId: string,
    branch: string,
    gitToken?: string | null,
  ) {
    const startTime = Date.now();
    let accumulatedLogs =
      `[INFO] Build worker allocated for project '${project.name}'.\n` +
      `[INFO] Target branch: ${branch}\n` +
      `[INFO] Detected framework: ${project.framework || 'Custom'}\n` +
      `[INFO] Environment variables loaded: ${project.envVars?.length || 0}\n`;

    const appendLog = (msg: string) => {
      const timestamp = new Date().toISOString().substring(11, 19);
      accumulatedLogs += `[${timestamp}] ${msg}\n`;
    };

    try {
      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'BUILDING',
          buildLogs: accumulatedLogs,
        },
      });
    } catch (err) {
      this.logger.error(`Failed to mark deployment ${deploymentId} as BUILDING`, err);
    }

    // Periodic flush to keep live logs in sync with DB every 1.5s
    const flushInterval = setInterval(async () => {
      try {
        await this.prisma.deployment.update({
          where: { id: deploymentId },
          data: { buildLogs: accumulatedLogs },
        });
      } catch {}
    }, 1500);

    try {
      const liveUrl = await this.appRunner.deployApp(
        project,
        branch,
        gitToken,
        (msg) => appendLog(msg),
      );

      const duration = Math.max(1, Math.round((Date.now() - startTime) / 1000));
      appendLog(`[SUCCESS] Application is live and serving traffic at: ${liveUrl} 🚀`);

      await this.prisma.deployment.update({
        where: { id: deploymentId },
        data: {
          status: 'READY',
          duration,
          url: liveUrl,
          buildLogs: accumulatedLogs,
        },
      });

      this.logger.log(
        `Deployment ${deploymentId} completed successfully for project '${project.name}' at ${liveUrl}`,
      );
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

      this.logger.error(
        `Deployment ${deploymentId} failed for project '${project.name}': ${err.message}`,
        err.stack,
      );
    } finally {
      clearInterval(flushInterval);
    }
  }
}
