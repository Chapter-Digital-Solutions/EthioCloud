import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateProjectDto } from './dto/create-project.dto';

@Injectable()
export class ProjectsService {
  constructor(private prisma: PrismaService) {}

  async create(userId: string, dto: CreateProjectDto) {
    // Check if name is taken
    const existing = await this.prisma.project.findUnique({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException('A project with this name already exists');
    }

    // Create project
    const project = await this.prisma.project.create({
      data: {
        name: dto.name,
        framework: dto.framework,
        repositoryUrl: dto.repositoryUrl,
        repositoryId: dto.repositoryId,
        buildCommand: dto.buildCommand,
        installCommand: dto.installCommand,
        outputDirectory: dto.outputDirectory,
        rootDirectory: dto.rootDirectory,
        status: 'ACTIVE',
        ownerId: userId,
        envVars: dto.envVars ? {
          create: dto.envVars.map(v => ({
            key: v.key,
            value: v.value,
            isSecret: true,
          })),
        } : undefined,
      },
      include: {
        envVars: true,
      },
    });

    // Trigger a mock deployment pipeline
    const deployment = await this.prisma.deployment.create({
      data: {
        projectId: project.id,
        status: 'QUEUED',
        branch: 'main',
        commitHash: Math.random().toString(16).substring(2, 10),
        commitMessage: 'Initial Deploy via EthioCloud',
      },
    });

    // Simulate build engine: Move deployment to BUILDING, then READY after brief delays
    setTimeout(async () => {
      try {
        await this.prisma.deployment.update({
          where: { id: deployment.id },
          data: {
            status: 'BUILDING',
            buildLogs: 'Installing dependencies...\nInstalling with npm install...\nBuild started...\nRunning npm run build...\nCompiling sources...\n',
          },
        });

        setTimeout(async () => {
          try {
            await this.prisma.deployment.update({
              where: { id: deployment.id },
              data: {
                status: 'READY',
                duration: 12,
                url: `https://${project.name}.ethiocloud.app`,
                buildLogs: 'Installing dependencies...\nInstalling with npm install...\nBuild started...\nRunning npm run build...\nCompiling sources...\nCompiled successfully!\nDeploying to edge locations...\nDeploy completed. Application is live! 🚀',
              },
            });
          } catch (e) {
            console.error('Failed to update deployment to READY', e);
          }
        }, 8000);

      } catch (e) {
        console.error('Failed to update deployment to BUILDING', e);
      }
    }, 3000);

    return project;
  }

  async findAll(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const whereClause = user?.role === 'ADMIN' ? {} : { ownerId: userId };

    return this.prisma.project.findMany({
      where: whereClause,
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(userId: string, id: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const whereClause = user?.role === 'ADMIN' ? { id } : { id, ownerId: userId };

    const project = await this.prisma.project.findFirst({
      where: whereClause,
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
        },
        envVars: true,
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return project;
  }

  async remove(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    await this.prisma.project.delete({
      where: { id },
    });
    return { success: true, message: 'Project deleted successfully' };
  }

  async addOrUpdateEnvVar(userId: string, projectId: string, key: string, value: string, isSecret = true) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const trimmedKey = key.trim();
    if (!trimmedKey) {
      throw new BadRequestException('Environment variable key is required');
    }

    return this.prisma.environmentVariable.upsert({
      where: {
        projectId_key: {
          projectId,
          key: trimmedKey,
        },
      },
      create: {
        projectId,
        key: trimmedKey,
        value,
        isSecret,
      },
      update: {
        value,
        isSecret,
      },
    });
  }

  async removeEnvVar(userId: string, projectId: string, key: string) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const envVar = await this.prisma.environmentVariable.findUnique({
      where: {
        projectId_key: {
          projectId,
          key,
        },
      },
    });
    if (!envVar) {
      throw new NotFoundException('Environment variable not found');
    }

    await this.prisma.environmentVariable.delete({
      where: {
        projectId_key: {
          projectId,
          key,
        },
      },
    });

    return { success: true, message: `Environment variable '${key}' removed successfully.` };
  }
}
