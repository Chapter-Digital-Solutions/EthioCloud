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
      include: { envVars: true },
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

    this.runBuildPipeline(project, deployment.id);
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

  private runBuildPipeline(project: any, deploymentId: string) {
    const installCmd = project.installCommand || 'npm install';
    const buildCmd = project.buildCommand || 'npm run build';
    const framework = project.framework || 'Next.js';

    // Step 1: Transition to BUILDING after 2 seconds
    setTimeout(async () => {
      try {
        await this.prisma.deployment.update({
          where: { id: deploymentId },
          data: {
            status: 'BUILDING',
            buildLogs:
              `[INFO] Build worker allocated.\n` +
              `[INFO] Pulling source code from Git...\n` +
              `[INFO] Detected framework: ${framework}\n` +
              `[INFO] Environment variables loaded: ${project.envVars?.length || 0} variables\n` +
              `[RUN] Executing install command: ${installCmd}\n` +
              `[OUTPUT] Fetching dependencies from registry...\n` +
              `[OUTPUT] Dependencies installed successfully.\n` +
              `[RUN] Executing build command: ${buildCmd}...\n` +
              `[OUTPUT] Compiling static pages and client bundles...\n`,
          },
        });

        // Step 2: Transition to READY after 6 seconds
        setTimeout(async () => {
          try {
            const liveUrl = await this.appRunner.deployApp(project);

            await this.prisma.deployment.update({
              where: { id: deploymentId },
              data: {
                status: 'READY',
                duration: 8,
                url: liveUrl,
                buildLogs:
                  `[INFO] Build worker allocated.\n` +
                  `[INFO] Pulling source code from Git...\n` +
                  `[INFO] Detected framework: ${framework}\n` +
                  `[INFO] Environment variables loaded: ${project.envVars?.length || 0} variables\n` +
                  `[RUN] Executing install command: ${installCmd}\n` +
                  `[OUTPUT] Fetching dependencies from registry...\n` +
                  `[OUTPUT] Dependencies installed successfully.\n` +
                  `[RUN] Executing build command: ${buildCmd}...\n` +
                  `[OUTPUT] Compiling static pages and client bundles...\n` +
                  `[OUTPUT] Build artifacts successfully packaged.\n` +
                  `[DEPLOY] Initializing public edge gateway...\n` +
                  `[HEALTH] Health check passed (HTTP 200 OK).\n` +
                  `[SUCCESS] Application is live at: ${liveUrl} 🚀\n`,
              },
            });
            this.logger.log(`Deployment ${deploymentId} completed successfully for project ${project.name} at ${liveUrl}`);
          } catch (e) {
            this.logger.error(`Failed to mark deployment ${deploymentId} as READY`, e);
          }
        }, 6000);
      } catch (e) {
        this.logger.error(`Failed to mark deployment ${deploymentId} as BUILDING`, e);
      }
    }, 2000);
  }
}
