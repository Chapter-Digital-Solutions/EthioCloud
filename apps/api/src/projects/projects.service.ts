import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { AppRunnerService } from '../deployments/app-runner.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';

@Injectable()
export class ProjectsService {
  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private deploymentsService: DeploymentsService,
    private appRunner: AppRunnerService,
  ) {}

  async create(userId: string, dto: CreateProjectDto) {
    // Check if name is taken
    const existing = await this.prisma.project.findUnique({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException('A project with this name already exists');
    }

    // Create project
    const webhookSecret = crypto.randomBytes(24).toString('hex');
    const branch = dto.branch || 'main';
    const project = await this.prisma.project.create({
      data: {
        name: dto.name,
        framework: dto.framework,
        appType: dto.appType || 'BACKEND',
        webhookSecret,
        repositoryUrl: dto.repositoryUrl,
        repositoryId: dto.repositoryId,
        branch,
        buildCommand: dto.buildCommand,
        installCommand: dto.installCommand,
        startCommand: dto.startCommand,
        outputDirectory: dto.outputDirectory,
        rootDirectory: dto.rootDirectory,
        runtimeVersion: dto.runtimeVersion || 'node:20',
        cpuLimit: dto.cpuLimit || 0.5,
        memoryLimitMb: dto.memoryLimitMb || 512,
        port: dto.port ? Number(dto.port) : 3000,
        healthCheckPath: dto.healthCheckPath || '/',
        restartPolicy: dto.restartPolicy || 'unless-stopped',
        status: 'ACTIVE',
        ownerId: userId,
        envVars: dto.envVars ? {
          create: dto.envVars.map(v => ({
            key: v.key,
            value: this.encryption.encrypt(v.value),
            isSecret: true,
          })),
        } : undefined,
      },
      include: {
        envVars: true,
      },
    });

    // Trigger initial deployment via real AppRunner pipeline
    await this.deploymentsService.triggerDeployment(project.id, {
      branch,
      commitMessage: 'Initial Deploy via Semay',
    });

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
        domains: {
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    return {
      ...project,
      envVars: project.envVars.map((v) => ({
        ...v,
        value: this.encryption.decrypt(v.value),
      })),
    };
  }

  async update(userId: string, id: string, dto: UpdateProjectDto) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    if (dto.name && dto.name !== project.name) {
      const existing = await this.prisma.project.findUnique({
        where: { name: dto.name },
      });
      if (existing) {
        throw new ConflictException('A project with this name already exists');
      }
    }

    return this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.framework ? { framework: dto.framework } : {}),
        ...(dto.appType ? { appType: dto.appType } : {}),
        ...(dto.branch ? { branch: dto.branch } : {}),
        ...(dto.buildCommand !== undefined ? { buildCommand: dto.buildCommand } : {}),
        ...(dto.installCommand !== undefined ? { installCommand: dto.installCommand } : {}),
        ...(dto.startCommand !== undefined ? { startCommand: dto.startCommand } : {}),
        ...(dto.outputDirectory !== undefined ? { outputDirectory: dto.outputDirectory } : {}),
        ...(dto.rootDirectory !== undefined ? { rootDirectory: dto.rootDirectory } : {}),
        ...(dto.runtimeVersion ? { runtimeVersion: dto.runtimeVersion } : {}),
        ...(dto.cpuLimit ? { cpuLimit: dto.cpuLimit } : {}),
        ...(dto.memoryLimitMb ? { memoryLimitMb: dto.memoryLimitMb } : {}),
        ...(dto.port !== undefined ? { port: Number(dto.port) } : {}),
        ...(dto.healthCheckPath !== undefined ? { healthCheckPath: dto.healthCheckPath } : {}),
        ...(dto.restartPolicy ? { restartPolicy: dto.restartPolicy } : {}),
      },
      include: {
        envVars: true,
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
  }

  async stop(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    await this.appRunner.stopApp(id, project.containerId);
    await this.prisma.project.update({
      where: { id },
      data: {
        status: 'STOPPED',
        containerId: null,
      },
    });

    return { success: true, message: `Application '${project.name}' has been stopped.` };
  }

  async start(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    await this.prisma.project.update({
      where: { id },
      data: { status: 'ACTIVE' },
    });

    return this.deploymentsService.triggerDeployment(id, {
      branch: project.branch || 'main',
      commitMessage: 'Application Started',
    });
  }

  async restart(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    return this.deploymentsService.triggerDeployment(id, {
      branch: project.branch || 'main',
      commitMessage: 'Application Restarted',
    });
  }

  async remove(userId: string, id: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ownerId: userId },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    await this.appRunner.stopApp(id, project.containerId);
    await this.prisma.project.delete({
      where: { id },
    });
    return { success: true, message: 'Project deleted successfully' };
  }

  async addOrUpdateEnvVar(
    userId: string,
    projectId: string,
    key: string,
    value: string,
    isSecret = true,
    environment = 'ALL',
  ) {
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

    const validEnv = ['ALL', 'PRODUCTION', 'PREVIEW'].includes(environment?.toUpperCase())
      ? environment.toUpperCase()
      : 'ALL';

    const encryptedValue = isSecret ? this.encryption.encrypt(value) : value;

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
        value: encryptedValue,
        environment: validEnv,
        isSecret,
      },
      update: {
        value: encryptedValue,
        environment: validEnv,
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

  async linkBackendService(userId: string, frontendProjectId: string, backendProjectId: string) {
    const frontend = await this.prisma.project.findFirst({
      where: { id: frontendProjectId, ownerId: userId },
    });
    if (!frontend) throw new NotFoundException('Frontend project not found');

    const backend = await this.prisma.project.findFirst({
      where: { id: backendProjectId, ownerId: userId },
      include: {
        deployments: {
          where: { status: 'READY' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!backend) throw new NotFoundException('Backend project not found');

    const backendUrl =
      backend.deployments?.[0]?.url ||
      `http://${backend.name.toLowerCase().replace(/[^a-z0-9-]/g, '-')}.localhost:8080`;

    for (const key of ['NEXT_PUBLIC_API_URL', 'VITE_API_URL']) {
      await this.addOrUpdateEnvVar(userId, frontendProjectId, key, backendUrl, false);
    }

    return {
      success: true,
      backendUrl,
      message: `Linked '${backend.name}' (${backendUrl}) to '${frontend.name}' as NEXT_PUBLIC_API_URL & VITE_API_URL.`,
    };
  }
}
