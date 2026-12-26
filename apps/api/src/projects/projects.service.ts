import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
  Logger,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { AppRunnerService } from '../deployments/app-runner.service';
import { ArchiveService } from '../deployments/archive.service';
import {
  inspectWorkspaceRuntime,
  validateRuntimeVersion,
} from '../deployments/runtime-builder';
import { BillingService } from '../billing/billing.service';
import { ActivityService } from '../activity/activity.service';
import { DatabasesService } from '../databases/databases.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';

@Injectable()
export class ProjectsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectsService.name);
  private metricsTimer: NodeJS.Timeout | null = null;
  private isCollectingMetrics = false;
  private lastMetricsPruneAt = 0;
  private readonly archiveService: ArchiveService;

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private deploymentsService: DeploymentsService,
    private appRunner: AppRunnerService,
    private billingService: BillingService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly databasesService?: DatabasesService,
    @Optional() archiveService?: ArchiveService,
  ) {
    this.archiveService = archiveService || new ArchiveService();
  }

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined ||
      process.env.METRICS_COLLECTION_ENABLED === 'false'
    ) {
      return;
    }
    this.metricsTimer = setInterval(() => {
      this.collectAllContainerMetrics().catch((err) =>
        this.logger.warn(`Metrics collection tick failed: ${err.message}`),
      );
    }, 30_000);
    this.metricsTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.metricsTimer) {
      clearInterval(this.metricsTimer);
      this.metricsTimer = null;
    }
  }

  async collectAllContainerMetrics() {
    if (this.isCollectingMetrics) {
      return;
    }
    this.isCollectingMetrics = true;
    try {
      const activeProjects = await this.prisma.project.findMany({
        where: {
          status: 'ACTIVE',
          archivedAt: null,
          containerId: { not: null },
        },
        select: {
          id: true,
          containerId: true,
          containerIds: true,
          memoryLimitMb: true,
        },
      });

      for (const proj of activeProjects) {
        const ids = Array.from(
          new Set(
            [
              ...(Array.isArray(proj.containerIds) ? proj.containerIds : []),
              proj.containerId,
            ].filter((id): id is string => Boolean(id && id.trim())),
          ),
        );
        if (ids.length === 0) continue;

        let worstHealth: 'HEALTHY' | 'RESTARTED' | 'FAILED' = 'HEALTHY';
        const replicaStats: Array<{
          cpuPercent: number;
          memoryMb: number;
          netRxMb: number;
          netTxMb: number;
        }> = [];

        for (const cid of ids) {
          const health = await this.appRunner.ensureContainerRunning(cid);
          if (health === 'FAILED') worstHealth = 'FAILED';
          else if (health === 'RESTARTED' && worstHealth === 'HEALTHY') {
            worstHealth = 'RESTARTED';
          }
          const stats = await this.appRunner.getContainerStats(cid);
          if (stats) replicaStats.push(stats);
        }

        if (replicaStats.length > 0) {
          const avgCpu =
            replicaStats.reduce((s, r) => s + r.cpuPercent, 0) /
            replicaStats.length;
          const totalMem = replicaStats.reduce((s, r) => s + r.memoryMb, 0);
          const totalRx = replicaStats.reduce(
            (s, r) => s + (r.netRxMb ?? 0),
            0,
          );
          const totalTx = replicaStats.reduce(
            (s, r) => s + (r.netTxMb ?? 0),
            0,
          );
          await this.prisma.containerMetric.create({
            data: {
              projectId: proj.id,
              cpuPercent: Math.round(avgCpu * 100) / 100,
              memoryMb: Math.round(totalMem * 100) / 100,
              memoryLimitMb:
                (proj.memoryLimitMb || 512) * Math.max(1, ids.length),
              netRxMb: Math.round(totalRx * 100) / 100,
              netTxMb: Math.round(totalTx * 100) / 100,
              status: worstHealth,
            },
          });
        }
      }

      const nowMs = Date.now();
      if (nowMs - this.lastMetricsPruneAt >= 60 * 60_000) {
        this.lastMetricsPruneAt = nowMs;
        const retentionDays = Math.max(
          1,
          Number(process.env.METRICS_RETENTION_DAYS || 30),
        );
        const cutoff = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000);
        await this.prisma.containerMetric
          ?.deleteMany?.({
            where: { createdAt: { lt: cutoff } },
          })
          ?.catch(() => {});
      }
    } finally {
      this.isCollectingMetrics = false;
    }
  }

  private normalizeTags(rawTags?: string[] | null): string[] {
    if (!Array.isArray(rawTags)) return [];
    const cleaned = rawTags
      .map((t) =>
        String(t || '')
          .trim()
          .toLowerCase()
          .replace(/\s+/g, '-')
          .replace(/[^a-z0-9_-]/g, '')
          .slice(0, 32),
      )
      .filter(Boolean);
    return Array.from(new Set(cleaned)).slice(0, 20);
  }

  private resolveScalingBounds(
    appType: string,
    requestedReplicas?: number,
    requestedMin?: number,
    requestedMax?: number,
  ): { replicas: number; minReplicas: number; maxReplicas: number } {
    const minReplicas = Math.max(1, Math.min(10, Number(requestedMin ?? 1)));
    const maxReplicas = Math.max(
      minReplicas,
      Math.min(10, Number(requestedMax ?? 5)),
    );
    const replicas = Math.max(1, Number(requestedReplicas ?? minReplicas));

    if (replicas < minReplicas || replicas > maxReplicas) {
      throw new BadRequestException(
        `Replicas (${replicas}) must be between minReplicas (${minReplicas}) and maxReplicas (${maxReplicas}).`,
      );
    }
    if (appType === 'CRON_JOB' && replicas > 1) {
      throw new BadRequestException(
        'CRON_JOB services cannot be scaled above 1 replica without distributed leader election.',
      );
    }
    return { replicas, minReplicas, maxReplicas };
  }

  async create(userId: string, dto: CreateProjectDto, organizationId?: string) {
    const appType = dto.appType || 'BACKEND';
    const scaling = this.resolveScalingBounds(
      appType,
      dto.replicas,
      dto.minReplicas,
      dto.maxReplicas,
    );
    let defaultMemory = 512;
    let defaultCpu = 0.5;
    if (dto.memoryLimitMb === undefined || dto.cpuLimit === undefined) {
      const defaults = await (this.prisma as any).systemSetting
        ?.findMany?.({
          where: { key: { in: ['defaultCpuLimit', 'defaultMemoryLimitMb'] } },
        })
        ?.catch(() => []);
      if (Array.isArray(defaults)) {
        for (const row of defaults) {
          if (row.key === 'defaultCpuLimit' && typeof row.value === 'number') {
            defaultCpu = row.value;
          }
          if (
            row.key === 'defaultMemoryLimitMb' &&
            typeof row.value === 'number'
          ) {
            defaultMemory = row.value;
          }
        }
      }
    }
    const perReplicaMemory = dto.memoryLimitMb ?? defaultMemory;
    const perReplicaCpu = dto.cpuLimit ?? defaultCpu;
    if (dto.runtimeVersion) {
      try {
        validateRuntimeVersion(dto.runtimeVersion);
      } catch (err: any) {
        throw new BadRequestException(err.message);
      }
    }

    // Enforce plan limits (projects count, total replica memory, total replica CPU)
    await this.billingService.assertCanCreateProject(
      userId,
      perReplicaMemory * scaling.replicas,
      perReplicaCpu * scaling.replicas,
      organizationId,
    );

    // Check if name is taken
    const existing = await this.prisma.project.findUnique({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException('A project with this name already exists');
    }

    const requestedDatabaseId = dto.databaseId?.trim() || undefined;
    if (requestedDatabaseId) {
      const db = await this.prisma.databaseInstance.findFirst({
        where: {
          id: requestedDatabaseId,
          ...workspaceWhere(userId, organizationId),
        },
        select: { id: true },
      });
      if (!db) {
        throw new NotFoundException('Database instance not found');
      }
    }

    // Create project
    const webhookSecret = crypto.randomBytes(24).toString('hex');
    const branch = dto.branch || 'main';
    const tags = this.normalizeTags(dto.tags);
    const project = await this.prisma.project.create({
      data: {
        name: dto.name,
        framework: dto.framework,
        appType,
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
        sourceType: dto.repositoryUrl ? 'GIT' : 'TEMPLATE',
        tags,
        replicas: scaling.replicas,
        minReplicas: scaling.minReplicas,
        maxReplicas: scaling.maxReplicas,
        cpuLimit: perReplicaCpu,
        memoryLimitMb: perReplicaMemory,
        port: dto.port ? Number(dto.port) : 3000,
        healthCheckPath: dto.healthCheckPath || '/',
        restartPolicy: dto.restartPolicy || 'unless-stopped',
        status: 'ACTIVE',
        ownerId: userId,
        ...(organizationId ? { organizationId } : {}),
        envVars: dto.envVars
          ? {
              create: dto.envVars.map((v) => ({
                key: v.key,
                value: this.encryption.encrypt(v.value),
                environment: this.normalizeEnvScope(v.environment),
                isSecret: true,
              })),
            }
          : undefined,
      },
      include: {
        envVars: true,
      },
    });

    // Attach requested database BEFORE triggering the initial deployment so DATABASE_URL /
    // REDIS_URL and Docker bridge networking are configured prior to build/start.
    if (requestedDatabaseId && this.databasesService) {
      await this.databasesService.attachToProject(
        userId,
        requestedDatabaseId,
        project.id,
        organizationId,
      );
    }

    // Trigger initial deployment via real AppRunner pipeline
    await this.deploymentsService.triggerDeployment(project.id, {
      branch,
      commitMessage: 'Initial Deploy via Semay',
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_CREATED',
      title: 'Application created',
      subtitle: `${project.name} (${project.framework})`,
    });
    if (project.organizationId) {
      void this.activity?.notifyWorkspace({
        organizationId: project.organizationId,
        category: 'deploy',
        title: `New application: ${project.name}`,
        subtitle: `Initial deployment triggered (${branch})`,
      });
    }

    return project;
  }

  inspectArchiveUpload(file: {
    originalname?: string;
    mimetype?: string;
    size?: number;
    buffer?: Buffer;
  }) {
    const buf = this.archiveService.validateUploadedZipMetadata(file);
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-inspect-'));
    try {
      const stats = this.archiveService.validateAndExtractBuffer(buf, tempDir);
      const detected = inspectWorkspaceRuntime(tempDir);
      return {
        ...detected,
        fileCount: stats.fileCount,
        totalBytes: stats.totalBytes,
      };
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    }
  }

  async createFromArchive(
    userId: string,
    file: {
      originalname?: string;
      mimetype?: string;
      size?: number;
      buffer?: Buffer;
    },
    body: Record<string, any>,
    organizationId?: string,
  ) {
    const name = String(body?.name || '').trim();
    if (!name) {
      throw new BadRequestException('Project name is required.');
    }

    const buf = this.archiveService.validateUploadedZipMetadata(file);

    // Inspect archive contents securely for auto-detection
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-zip-detect-'));
    let detected: ReturnType<typeof inspectWorkspaceRuntime>;
    try {
      this.archiveService.validateAndExtractBuffer(buf, tempDir);
      detected = inspectWorkspaceRuntime(tempDir);
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    }

    const rawFramework = String(body?.framework || '').trim();
    const framework =
      rawFramework && rawFramework !== 'auto'
        ? rawFramework
        : detected.framework;
    const appType = String(body?.appType || detected.appType || 'BACKEND');
    const runtimeVersion = String(
      body?.runtimeVersion || detected.runtimeVersion || 'node:20',
    );
    try {
      validateRuntimeVersion(runtimeVersion);
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }

    const parseJsonField = <T>(val: any, fallback: T): T => {
      if (val === undefined || val === null || val === '') return fallback;
      if (typeof val !== 'string') return val as T;
      try {
        return JSON.parse(val) as T;
      } catch {
        return fallback;
      }
    };

    const parsedTags = Array.isArray(body?.tags)
      ? body.tags
      : typeof body?.tags === 'string' && body.tags.trim().startsWith('[')
        ? parseJsonField<string[]>(body.tags, [])
        : typeof body?.tags === 'string'
          ? body.tags.split(',').map((s: string) => s.trim())
          : [];
    const tags = this.normalizeTags(parsedTags);

    const parsedEnvVars = parseJsonField<
      Array<{ key: string; value: string; environment?: string }>
    >(body?.envVars, []);

    const perReplicaMemory = Number(body?.memoryLimitMb || 512);
    const perReplicaCpu = Number(body?.cpuLimit || 0.5);
    const scaling = this.resolveScalingBounds(
      appType,
      body?.replicas ? Number(body.replicas) : 1,
      body?.minReplicas ? Number(body.minReplicas) : 1,
      body?.maxReplicas ? Number(body.maxReplicas) : 5,
    );

    await this.billingService.assertCanCreateProject(
      userId,
      perReplicaMemory * scaling.replicas,
      perReplicaCpu * scaling.replicas,
      organizationId,
    );

    const existing = await this.prisma.project.findUnique({ where: { name } });
    if (existing) {
      throw new ConflictException('A project with this name already exists');
    }

    const requestedDatabaseId =
      String(body?.databaseId || '').trim() || undefined;
    if (requestedDatabaseId) {
      const db = await this.prisma.databaseInstance.findFirst({
        where: {
          id: requestedDatabaseId,
          ...workspaceWhere(userId, organizationId),
        },
        select: { id: true },
      });
      if (!db) {
        throw new NotFoundException('Database instance not found');
      }
    }

    const projectId = crypto.randomUUID();
    const { archiveKey } = this.archiveService.saveValidatedArchive(
      projectId,
      file,
    );
    const webhookSecret = crypto.randomBytes(24).toString('hex');

    const project = await this.prisma.project.create({
      data: {
        id: projectId,
        name,
        framework,
        appType,
        webhookSecret,
        branch: 'archive',
        buildCommand:
          body?.buildCommand !== undefined
            ? String(body.buildCommand)
            : detected.buildCommand,
        installCommand:
          body?.installCommand !== undefined
            ? String(body.installCommand)
            : detected.installCommand,
        startCommand:
          body?.startCommand !== undefined
            ? String(body.startCommand)
            : detected.startCommand,
        outputDirectory:
          body?.outputDirectory !== undefined
            ? String(body.outputDirectory)
            : detected.outputDirectory,
        rootDirectory: body?.rootDirectory ? String(body.rootDirectory) : '',
        runtimeVersion,
        sourceType: 'ARCHIVE',
        archiveKey,
        tags,
        replicas: scaling.replicas,
        minReplicas: scaling.minReplicas,
        maxReplicas: scaling.maxReplicas,
        cpuLimit: perReplicaCpu,
        memoryLimitMb: perReplicaMemory,
        port: body?.port ? Number(body.port) : detected.port || 3000,
        healthCheckPath: body?.healthCheckPath
          ? String(body.healthCheckPath)
          : '/',
        restartPolicy: body?.restartPolicy
          ? String(body.restartPolicy)
          : 'unless-stopped',
        status: 'ACTIVE',
        ownerId: userId,
        ...(organizationId ? { organizationId } : {}),
        envVars:
          Array.isArray(parsedEnvVars) && parsedEnvVars.length > 0
            ? {
                create: parsedEnvVars
                  .filter((v) => v?.key && v?.value !== undefined)
                  .map((v) => ({
                    key: String(v.key).trim(),
                    value: this.encryption.encrypt(String(v.value)),
                    environment: this.normalizeEnvScope(v?.environment),
                    isSecret: true,
                  })),
              }
            : undefined,
      },
      include: { envVars: true },
    });

    if (requestedDatabaseId && this.databasesService) {
      await this.databasesService.attachToProject(
        userId,
        requestedDatabaseId,
        project.id,
        organizationId,
      );
    }

    await this.deploymentsService.triggerDeployment(project.id, {
      branch: 'archive',
      archiveKey,
      commitMessage: `Initial Archive Deploy (${file?.originalname || 'bundle.zip'})`,
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_CREATED_ARCHIVE',
      title: 'Application created from ZIP archive',
      subtitle: `${project.name} (${framework})`,
    });

    return project;
  }

  async findAll(
    userId: string,
    organizationId?: string,
    filters?: {
      archived?: string;
      tag?: string;
      tags?: string;
    },
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const baseScope =
      user?.role === 'SUPER_ADMIN' && !organizationId
        ? {}
        : workspaceWhere(userId, organizationId);

    const archivedMode = (filters?.archived || 'false').toLowerCase();
    const archiveWhere =
      archivedMode === 'all'
        ? {}
        : archivedMode === 'true'
          ? { archivedAt: { not: null } }
          : { archivedAt: null };

    const rawTagList = [
      ...(filters?.tag ? [filters.tag] : []),
      ...(filters?.tags ? filters.tags.split(',') : []),
    ];
    const normalizedFilterTags = this.normalizeTags(rawTagList);
    const tagWhere =
      normalizedFilterTags.length > 0
        ? { tags: { hasEvery: normalizedFilterTags } }
        : {};

    return this.prisma.project.findMany({
      where: {
        ...baseScope,
        ...archiveWhere,
        ...tagWhere,
      },
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findArchived(userId: string, organizationId?: string) {
    return this.findAll(userId, organizationId, { archived: 'true' });
  }

  async getWorkspaceTags(userId: string, organizationId?: string) {
    const projects = await this.prisma.project.findMany({
      where: workspaceWhere(userId, organizationId),
      select: { tags: true },
    });
    const unique = new Set<string>();
    for (const p of projects) {
      for (const t of p.tags || []) {
        unique.add(t);
      }
    }
    return { tags: Array.from(unique).sort() };
  }

  async findOne(userId: string, id: string, organizationId?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const whereClause =
      user?.role === 'SUPER_ADMIN' && !organizationId
        ? { id }
        : { id, ...workspaceWhere(userId, organizationId) };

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
        value: v.isSecret ? '••••••••' : this.encryption.decrypt(v.value),
        masked: Boolean(v.isSecret),
      })),
    };
  }

  private normalizeEnvScope(
    environment?: string,
  ): 'ALL' | 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION' {
    const upper = (environment || 'ALL').trim().toUpperCase();
    return ['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'].includes(upper)
      ? (upper as 'ALL' | 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION')
      : 'ALL';
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateProjectDto,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const effectiveReplicas = dto.replicas ?? project.replicas ?? 1;
    const effectiveMin = dto.minReplicas ?? project.minReplicas ?? 1;
    const effectiveMax = dto.maxReplicas ?? project.maxReplicas ?? 5;
    const effectiveAppType = dto.appType ?? project.appType ?? 'BACKEND';
    if (
      dto.replicas !== undefined ||
      dto.minReplicas !== undefined ||
      dto.maxReplicas !== undefined ||
      dto.appType !== undefined
    ) {
      this.resolveScalingBounds(
        effectiveAppType,
        effectiveReplicas,
        effectiveMin,
        effectiveMax,
      );
    }
    if (dto.runtimeVersion) {
      try {
        validateRuntimeVersion(dto.runtimeVersion);
      } catch (err: any) {
        throw new BadRequestException(err.message);
      }
    }

    if (
      dto.memoryLimitMb !== undefined ||
      dto.cpuLimit !== undefined ||
      dto.replicas !== undefined
    ) {
      const targetMem = dto.memoryLimitMb ?? project.memoryLimitMb ?? 512;
      const targetCpu = dto.cpuLimit ?? project.cpuLimit ?? 0.5;
      await this.billingService.assertProjectResourceLimits(
        userId,
        targetMem * effectiveReplicas,
        targetCpu * effectiveReplicas,
        organizationId,
      );
    }

    if (dto.name && dto.name !== project.name) {
      const existing = await this.prisma.project.findUnique({
        where: { name: dto.name },
      });
      if (existing) {
        throw new ConflictException('A project with this name already exists');
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.framework ? { framework: dto.framework } : {}),
        ...(dto.appType ? { appType: dto.appType } : {}),
        ...(dto.branch ? { branch: dto.branch } : {}),
        ...(dto.buildCommand !== undefined
          ? { buildCommand: dto.buildCommand }
          : {}),
        ...(dto.installCommand !== undefined
          ? { installCommand: dto.installCommand }
          : {}),
        ...(dto.startCommand !== undefined
          ? { startCommand: dto.startCommand }
          : {}),
        ...(dto.outputDirectory !== undefined
          ? { outputDirectory: dto.outputDirectory }
          : {}),
        ...(dto.rootDirectory !== undefined
          ? { rootDirectory: dto.rootDirectory }
          : {}),
        ...(dto.runtimeVersion ? { runtimeVersion: dto.runtimeVersion } : {}),
        ...(dto.cpuLimit ? { cpuLimit: dto.cpuLimit } : {}),
        ...(dto.memoryLimitMb ? { memoryLimitMb: dto.memoryLimitMb } : {}),
        ...(dto.port !== undefined ? { port: Number(dto.port) } : {}),
        ...(dto.healthCheckPath !== undefined
          ? { healthCheckPath: dto.healthCheckPath }
          : {}),
        ...(dto.restartPolicy ? { restartPolicy: dto.restartPolicy } : {}),
        ...(dto.tags !== undefined
          ? { tags: this.normalizeTags(dto.tags) }
          : {}),
        ...(dto.replicas !== undefined ? { replicas: dto.replicas } : {}),
        ...(dto.minReplicas !== undefined
          ? { minReplicas: dto.minReplicas }
          : {}),
        ...(dto.maxReplicas !== undefined
          ? { maxReplicas: dto.maxReplicas }
          : {}),
      },
      include: {
        envVars: true,
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });

    if (
      dto.name &&
      dto.name !== project.name &&
      (updated.containerId || (updated.containerIds?.length || 0) > 0)
    ) {
      await this.appRunner.renameProjectProxyRoute(
        id,
        project.name,
        updated.name,
        updated.containerIds?.length
          ? updated.containerIds
          : updated.containerId,
        updated.healthCheckPath,
      );
    }

    return updated;
  }

  async stop(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    await this.appRunner.stopApp(id, project.containerId, project.containerIds);
    await this.appRunner.removeProjectProxyRoute(project.name);
    await this.prisma.project.update({
      where: { id },
      data: {
        status: project.archivedAt ? 'ARCHIVED' : 'STOPPED',
        containerId: null,
        containerIds: [],
      },
    });

    return {
      success: true,
      message: `Application '${project.name}' has been stopped.`,
    };
  }

  async start(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Project is archived. Unarchive it before starting.',
      );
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

  async restart(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Project is archived. Unarchive it before restarting.',
      );
    }

    return this.deploymentsService.triggerDeployment(id, {
      branch: project.branch || 'main',
      commitMessage: 'Application Restarted',
    });
  }

  async archive(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.archivedAt) {
      return {
        success: true,
        project,
        message: `Application '${project.name}' is already archived.`,
      };
    }

    // Stop active containers & remove subdomain routing WITHOUT deleting database records,
    // env vars, deployments, storage buckets, or customer data.
    await this.appRunner.stopApp(id, project.containerId, project.containerIds);
    await this.appRunner.removeProjectProxyRoute(project.name);

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        archivedAt: new Date(),
        status: 'ARCHIVED',
        containerId: null,
        containerIds: [],
      },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_ARCHIVED',
      title: 'Application archived',
      subtitle: `${project.name} (resources & customer data preserved)`,
    });

    return {
      success: true,
      project: updated,
      message: `Application '${project.name}' archived safely; deployments, databases, and customer data remain preserved.`,
    };
  }

  async unarchive(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        archivedAt: null,
        status: 'STOPPED',
      },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_UNARCHIVED',
      title: 'Application unarchived',
      subtitle: `${project.name}`,
    });

    return {
      success: true,
      project: updated,
      message: `Application '${project.name}' restored from archive.`,
    };
  }

  async setTags(
    userId: string,
    id: string,
    rawTags: string[],
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const tags = this.normalizeTags(rawTags);
    const updated = await this.prisma.project.update({
      where: { id },
      data: { tags },
      select: { id: true, name: true, tags: true },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_TAGS_UPDATED',
      title: 'Updated project tags',
      subtitle: `${project.name} · [${tags.join(', ')}]`,
    });

    return updated;
  }

  async addTags(
    userId: string,
    id: string,
    rawTags: string[],
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    const merged = this.normalizeTags([...(project.tags || []), ...rawTags]);
    return this.setTags(userId, id, merged, organizationId);
  }

  async removeTag(
    userId: string,
    id: string,
    rawTag: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    const target = this.normalizeTags([rawTag])[0];
    const remaining = (project.tags || []).filter((t) => t !== target);
    return this.setTags(userId, id, remaining, organizationId);
  }

  async getScalingStatus(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
      include: {
        deployments: {
          where: { status: 'READY', environment: 'PRODUCTION' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const trackedIds = Array.from(
      new Set(
        [
          ...(Array.isArray(project.containerIds) ? project.containerIds : []),
          project.containerId,
        ].filter((cid): cid is string => Boolean(cid && cid.trim())),
      ),
    );

    const activeReplicas = await Promise.all(
      trackedIds.map((cid) => this.appRunner.inspectReplicaRuntime(cid)),
    );
    const healthyCount = activeReplicas.filter((r) => r.running).length;
    const isHttpService =
      project.appType !== 'WORKER' && project.appType !== 'CRON_JOB';

    return {
      projectId: project.id,
      appType: project.appType,
      status: project.status,
      replicas: project.replicas,
      minReplicas: project.minReplicas,
      maxReplicas: project.maxReplicas,
      cpuLimitPerReplica: project.cpuLimit,
      memoryLimitMbPerReplica: project.memoryLimitMb,
      totalCpuAllocated:
        Math.round(project.cpuLimit * project.replicas * 100) / 100,
      totalMemoryAllocatedMb: project.memoryLimitMb * project.replicas,
      healthCheckPath: project.healthCheckPath || '/',
      loadBalancer: {
        provider: isHttpService ? 'Caddy' : 'None (Background Process)',
        policy:
          isHttpService && healthyCount > 1 ? 'round_robin' : 'single-upstream',
        activeHealthChecks: isHttpService && healthyCount > 1,
      },
      architectureNotes: [
        'Replicas run as isolated Docker containers on the single control-plane Docker host with per-replica CPU/RAM/PID limits.',
        'Caddy distributes HTTP traffic via round_robin with active/passive HTTP health checks across all healthy replica ports.',
        'Horizontal scaling is manual within [minReplicas, maxReplicas]; automatic metric-driven autoscaling requires a background autoscaler daemon.',
      ],
      hasImmutableImage: Boolean(project.deployments?.[0]?.imageName),
      healthyReplicas: healthyCount,
      instances: activeReplicas,
    };
  }

  async scale(
    userId: string,
    id: string,
    dto: { replicas: number; minReplicas?: number; maxReplicas?: number },
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
      include: {
        envVars: true,
        domains: { where: { verified: true } },
        deployments: {
          where: { status: 'READY', environment: 'PRODUCTION' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    if (project.archivedAt || project.status === 'ARCHIVED') {
      throw new BadRequestException(
        'Cannot scale an archived project. Unarchive it first.',
      );
    }

    const bounds = this.resolveScalingBounds(
      project.appType,
      dto.replicas,
      dto.minReplicas ?? project.minReplicas,
      dto.maxReplicas ?? project.maxReplicas,
    );

    const perReplicaMemory = project.memoryLimitMb || 512;
    const perReplicaCpu = project.cpuLimit || 0.5;
    await this.billingService.assertProjectResourceLimits(
      userId,
      perReplicaMemory * bounds.replicas,
      perReplicaCpu * bounds.replicas,
      organizationId,
    );

    const latestReady = project.deployments?.[0];
    const hasRunningContainer = Boolean(
      project.containerId ||
      (project.containerIds && project.containerIds.length > 0),
    );

    if (
      project.status === 'ACTIVE' &&
      hasRunningContainer &&
      latestReady?.imageName
    ) {
      const targetEnv = 'PRODUCTION';
      const decryptedEnv = (project.envVars || [])
        .filter((v: any) => {
          const vEnv = (v.environment || 'ALL').toUpperCase();
          return vEnv === 'ALL' || vEnv === targetEnv;
        })
        .map((v: any) => ({
          key: v.key,
          value: this.encryption.decrypt(v.value),
        }));

      const scaleLogs: string[] = [];
      const result = await this.appRunner.scaleRunningReplicas(
        {
          ...project,
          envVars: decryptedEnv,
          replicas: bounds.replicas,
        },
        latestReady.imageName,
        bounds.replicas,
        (msg) => scaleLogs.push(msg),
      );

      await this.prisma.project.update({
        where: { id },
        data: {
          replicas: bounds.replicas,
          minReplicas: bounds.minReplicas,
          maxReplicas: bounds.maxReplicas,
          containerId: result.containerId,
          containerIds: result.containerIds,
        },
      });

      await this.prisma.deployment.update({
        where: { id: latestReady.id },
        data: {
          url: result.url,
          containerId: result.containerId,
          containerIds: result.containerIds,
          replicas: result.containerIds.length,
        },
      });

      void this.activity?.recordAudit({
        organizationId: project.organizationId,
        actorUserId: userId,
        category: 'deploy',
        action: 'PROJECT_SCALED',
        title: `Scaled ${project.name} to ${result.containerIds.length} replica(s)`,
        subtitle: `Ports: ${result.ports.join(', ') || 'worker'}`,
      });

      return {
        success: true,
        scaledLive: true,
        replicas: result.containerIds.length,
        minReplicas: bounds.minReplicas,
        maxReplicas: bounds.maxReplicas,
        containerIds: result.containerIds,
        ports: result.ports,
        url: result.url,
        logs: scaleLogs,
      };
    }

    // Project is currently STOPPED or has no READY immutable image yet:
    // Save desired bounds accurately without faking container IDs.
    await this.prisma.project.update({
      where: { id },
      data: {
        replicas: bounds.replicas,
        minReplicas: bounds.minReplicas,
        maxReplicas: bounds.maxReplicas,
      },
    });

    return {
      success: true,
      scaledLive: false,
      replicas: bounds.replicas,
      minReplicas: bounds.minReplicas,
      maxReplicas: bounds.maxReplicas,
      containerIds: [],
      ports: [],
      message:
        'Saved replica configuration. Deploy or start the project to launch the configured replicas.',
    };
  }

  async remove(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    await this.deploymentsService.cleanupAllProjectPreviews(id, project.name);
    await this.appRunner.stopApp(id, project.containerId, project.containerIds);
    await this.appRunner.removeProjectProxyRoute(project.name);
    await this.appRunner.removeProjectNetwork(id);
    this.archiveService.deleteProjectArchives(id);
    await this.prisma.project.delete({
      where: { id },
    });
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_DELETED',
      title: 'Application deleted',
      subtitle: `${project.name}`,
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
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const trimmedKey = key.trim();
    if (!trimmedKey) {
      throw new BadRequestException('Environment variable key is required');
    }

    const validEnv = this.normalizeEnvScope(environment);

    const encryptedValue = isSecret ? this.encryption.encrypt(value) : value;

    const saved = await this.prisma.environmentVariable.upsert({
      where: {
        projectId_key_environment: {
          projectId,
          key: trimmedKey,
          environment: validEnv,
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

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'ENV_VAR_UPDATED',
      title: `Updated environment variable ${trimmedKey}`,
      subtitle: `Project ${project.name} (${validEnv})`,
    });

    return {
      ...saved,
      value: saved.isSecret ? '••••••••' : saved.value,
      masked: Boolean(saved.isSecret),
    };
  }

  async removeEnvVar(
    userId: string,
    projectId: string,
    key: string,
    environment?: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    let targetEnv: string;
    if (environment) {
      targetEnv = this.normalizeEnvScope(environment);
      const envVar = await this.prisma.environmentVariable.findUnique({
        where: {
          projectId_key_environment: {
            projectId,
            key,
            environment: targetEnv,
          },
        },
      });
      if (!envVar) {
        throw new NotFoundException('Environment variable not found');
      }
    } else {
      const matches = await this.prisma.environmentVariable.findMany({
        where: { projectId, key },
        select: { environment: true },
      });
      if (matches.length === 0) {
        throw new NotFoundException('Environment variable not found');
      }
      if (matches.length > 1) {
        throw new BadRequestException(
          `Multiple entries exist for '${key}' across environments. Specify the ?environment= query parameter.`,
        );
      }
      targetEnv = matches[0].environment;
    }

    await this.prisma.environmentVariable.delete({
      where: {
        projectId_key_environment: {
          projectId,
          key,
          environment: targetEnv,
        },
      },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'ENV_VAR_REMOVED',
      title: `Removed environment variable ${key}`,
      subtitle: `Project ${project.name} (${targetEnv})`,
    });

    return {
      success: true,
      message: `Environment variable '${key}' (${targetEnv}) removed successfully.`,
    };
  }

  async linkBackendService(
    userId: string,
    frontendProjectId: string,
    backendProjectId: string,
    organizationId?: string,
  ) {
    const frontend = await this.prisma.project.findFirst({
      where: {
        id: frontendProjectId,
        ...workspaceWhere(userId, organizationId),
      },
    });
    if (!frontend) throw new NotFoundException('Frontend project not found');

    const backend = await this.prisma.project.findFirst({
      where: {
        id: backendProjectId,
        ...workspaceWhere(userId, organizationId),
      },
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
      await this.addOrUpdateEnvVar(
        userId,
        frontendProjectId,
        key,
        backendUrl,
        false,
        'ALL',
        organizationId,
      );
    }

    return {
      success: true,
      backendUrl,
      message: `Linked '${backend.name}' (${backendUrl}) to '${frontend.name}' as NEXT_PUBLIC_API_URL & VITE_API_URL.`,
    };
  }

  private overviewCache = new Map<string, { expiresAt: number; data: any }>();

  async getOverviewMetrics(
    userId: string,
    range = '7d',
    organizationId?: string,
  ) {
    // Build cache key that includes workspace scope and range
    const scopeKey = organizationId || userId;
    const cacheKey = `${scopeKey}__${range}`;
    const cached = this.overviewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    // Compute the "since" date for recentActivity / deploymentActivity filtering
    const now = new Date();
    let since: Date;
    if (range === '1h') {
      since = new Date(Date.now() - 60 * 60 * 1000);
    } else if (range === '24h') {
      since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    } else if (range === 'today') {
      since = new Date(now);
      since.setHours(0, 0, 0, 0);
    } else if (range === 'yesterday') {
      since = new Date(now);
      since.setDate(since.getDate() - 1);
      since.setHours(0, 0, 0, 0);
    } else if (range === '30d') {
      since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    } else {
      // default '7d'
      since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    }

    // 'until' is end-of-yesterday for 'yesterday', otherwise now
    const until: Date =
      range === 'yesterday'
        ? (() => {
            const d = new Date(now);
            d.setHours(0, 0, 0, 0);
            return d;
          })()
        : now;

    const scopeFilter = workspaceWhere(userId, organizationId);

    const [projects, databases, buckets, domains, deployments] =
      await Promise.all([
        this.prisma.project.findMany({
          where: { ...scopeFilter, archivedAt: null },
          select: {
            id: true,
            name: true,
            status: true,
            archivedAt: true,
            containerId: true,
            containerIds: true,
            cpuLimit: true,
            replicas: true,
            deployments: {
              select: { id: true, status: true, url: true, createdAt: true },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
            metrics: {
              where: {
                createdAt: { gte: since, lte: until },
              },
              select: { cpuPercent: true, memoryMb: true, memoryLimitMb: true },
              orderBy: { createdAt: 'desc' },
              take: 60,
            },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.databaseInstance.findMany({
          where: scopeFilter,
          select: {
            id: true,
            name: true,
            type: true,
            status: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.storageBucket.findMany({
          where: scopeFilter,
          select: { id: true, usedMb: true, sizeMb: true },
        }),
        this.prisma.customDomain.findMany({
          where: { project: scopeFilter },
          select: {
            id: true,
            domain: true,
            verified: true,
            sslStatus: true,
            redirectTo: true,
            redirectStatusCode: true,
            createdAt: true,
            project: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.deployment.findMany({
          where: { project: scopeFilter, createdAt: { gte: since } },
          select: {
            id: true,
            status: true,
            createdAt: true,
            project: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 250,
        }),
      ]);

    const runningProjects = projects.filter(
      (p) =>
        p.status === 'ACTIVE' &&
        Boolean(p.containerId) &&
        (p.deployments?.[0]?.status || '').toUpperCase() === 'READY',
    );
    const runningDeployments = runningProjects.length;

    // Real CPU & Memory from ContainerMetric rows within the selected range
    const projectMetrics = runningProjects
      .map((p) => {
        const samples = p.metrics || [];
        if (samples.length === 0) return null;
        const avgCpu =
          samples.reduce((acc, m) => acc + m.cpuPercent, 0) / samples.length;
        const avgMem =
          samples.reduce((acc, m) => acc + m.memoryMb, 0) / samples.length;
        const memLim = samples[0].memoryLimitMb || 512;
        const cpuLim = p.cpuLimit || 0.5;
        return {
          cpuPercent: avgCpu,
          memoryMb: avgMem,
          memoryLimitMb: memLim,
          cpuLimit: cpuLim,
          vcpuUsed: (avgCpu / 100) * cpuLim,
        };
      })
      .filter((m): m is NonNullable<typeof m> => Boolean(m));

    const cpuPercent =
      projectMetrics.length > 0
        ? Math.min(
            100,
            Math.round(
              projectMetrics.reduce((acc, m) => acc + m.cpuPercent, 0) /
                projectMetrics.length,
            ),
          )
        : 0;

    const totalMemUsed = projectMetrics.reduce((acc, m) => acc + m.memoryMb, 0);
    const totalMemLimit = projectMetrics.reduce(
      (acc, m) => acc + m.memoryLimitMb,
      0,
    );
    const totalVcpuUsed = projectMetrics.reduce(
      (acc, m) => acc + m.vcpuUsed,
      0,
    );
    const totalVcpuLimit = runningProjects.reduce(
      (acc, p) =>
        acc +
        (p.cpuLimit || 0.5) * Math.max(1, Number((p as any).replicas) || 1),
      0,
    );
    const latestMetrics = projectMetrics;
    const memoryPercent =
      totalMemLimit > 0
        ? Math.min(100, Math.round((totalMemUsed / totalMemLimit) * 100))
        : 0;

    // Real Storage % from MinIO StorageBuckets
    const totalStorageUsedMb = buckets.reduce(
      (acc, b) => acc + (b.usedMb || 0),
      0,
    );
    const totalStorageLimitMb = buckets.reduce(
      (acc, b) => acc + (b.sizeMb || 0),
      0,
    );
    const storagePercent =
      totalStorageLimitMb > 0
        ? Math.min(
            100,
            Math.round((totalStorageUsedMb / totalStorageLimitMb) * 100),
          )
        : 0;

    // Build deployment activity buckets based on range
    const deploymentActivity: Array<{ day: string; count: number }> = [];
    const daysBack =
      range === 'today' || range === 'yesterday' ? 1 : range === '30d' ? 30 : 7;
    for (let i = daysBack - 1; i >= 0; i--) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      if (range === 'yesterday') {
        // shift the whole window back one day
        d.setDate(d.getDate() - 1);
      }
      const next = new Date(d);
      next.setDate(next.getDate() + 1);
      const count = deployments.filter((dep) => {
        const dt = new Date(dep.createdAt);
        return dt >= d && dt < next;
      }).length;
      deploymentActivity.push({
        day: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        count,
      });
    }

    // Real recent activity feed — filtered to `since..until`
    const recentActivity: Array<{
      id: string;
      type: 'deploy' | 'database' | 'domain';
      title: string;
      subtitle: string;
      createdAt: string;
    }> = [];

    for (const dep of deployments) {
      const dt = new Date(dep.createdAt);
      if (dt < since || dt > until) continue;
      recentActivity.push({
        id: `dep-${dep.id}`,
        type: 'deploy',
        title:
          dep.status === 'READY'
            ? 'Application deployed'
            : dep.status === 'ERROR'
              ? 'Deployment failed'
              : `Deployment ${dep.status.toLowerCase()}`,
        subtitle: `${dep.project?.name || 'project'} · ${new Date(dep.createdAt).toLocaleString()}`,
        createdAt: dep.createdAt.toISOString(),
      });
    }

    for (const db of databases) {
      const dt = new Date(db.createdAt);
      if (dt < since || dt > until) continue;
      recentActivity.push({
        id: `db-${db.id}`,
        type: 'database',
        title: `Database ${db.type.toLowerCase()} provisioned`,
        subtitle: `${db.name} · ${new Date(db.createdAt).toLocaleString()}`,
        createdAt: db.createdAt.toISOString(),
      });
    }

    for (const dom of domains) {
      const dt = new Date(dom.createdAt);
      if (dt < since || dt > until) continue;
      recentActivity.push({
        id: `dom-${dom.id}`,
        type: 'domain',
        title: dom.verified ? 'Domain SSL active' : 'Domain added',
        subtitle: `${dom.domain} · ${new Date(dom.createdAt).toLocaleString()}`,
        createdAt: dom.createdAt.toISOString(),
      });
    }

    recentActivity.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

    // For monitoring stats, use all-time deployments so success rate is meaningful
    const totalDeployments = deployments.length;
    const readyDeployments = deployments.filter(
      (d) => d.status === 'READY',
    ).length;
    const failedDeployments = deployments.filter(
      (d) => d.status === 'ERROR',
    ).length;
    const successRate =
      totalDeployments > 0
        ? Math.round((readyDeployments / totalDeployments) * 10000) / 100
        : 0;

    const result = {
      counts: {
        totalApplications: projects.length,
        runningDeployments,
        databases: databases.length,
        domains: domains.length,
      },
      resources: {
        cpuPercent,
        memoryPercent,
        storagePercent,
        vcpuUsed: Math.round(totalVcpuUsed * 100) / 100,
        vcpuLimit: Math.round(totalVcpuLimit * 100) / 100,
        memoryUsedMb: Math.round(totalMemUsed * 10) / 10,
        memoryLimitMb: totalMemLimit,
        storageUsedMb: Math.round(totalStorageUsedMb * 10) / 10,
        storageLimitMb: totalStorageLimitMb,
      },
      deploymentActivity,
      recentActivity: recentActivity.slice(0, 5),
      domains: domains.map((d) => ({
        id: d.id,
        domain: d.domain,
        target: d.project?.name
          ? `${d.project.name}.semay.app`
          : 'edge.semay.et',
        status: d.verified ? 'ACTIVE' : 'PENDING_DNS',
        sslStatus: d.sslStatus || (d.verified ? 'SECURED' : 'PROVISIONING'),
        redirectTo: d.redirectTo ?? null,
        redirectStatusCode: d.redirectStatusCode ?? null,
      })),
      monitoring: {
        successRate,
        avgCpuPercent: cpuPercent,
        avgMemoryMb:
          latestMetrics.length > 0
            ? Math.round((totalMemUsed / latestMetrics.length) * 10) / 10
            : 0,
        activeContainers: runningDeployments,
        totalDeployments,
        failedDeployments,
      },
    };
    this.overviewCache.set(cacheKey, {
      expiresAt: Date.now() + 5000,
      data: result,
    });
    return result;
  }

  async getMetricsSummary(
    userId: string,
    range = '24h',
    projectId?: string,
    organizationId?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const isAdmin = user?.role === 'SUPER_ADMIN' && !organizationId;
    const projectWhere = isAdmin ? {} : workspaceWhere(userId, organizationId);

    const projects = await this.prisma.project.findMany({
      where: projectWhere,
      select: {
        id: true,
        name: true,
        containerId: true,
        status: true,
        memoryLimitMb: true,
      },
      orderBy: { name: 'asc' },
    });

    const targetIds =
      projectId && projectId !== 'all'
        ? projects.filter((p) => p.id === projectId).map((p) => p.id)
        : projects.map((p) => p.id);

    const hoursMap: Record<string, number> = {
      '1h': 1,
      '24h': 24,
      '7d': 24 * 7,
    };
    const hours = hoursMap[range] || 24;
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const [rawMetricsDesc, buckets, deployments] = await Promise.all([
      targetIds.length > 0
        ? this.prisma.containerMetric.findMany({
            where: { projectId: { in: targetIds }, createdAt: { gte: since } },
            orderBy: { createdAt: 'desc' },
            take: 240,
          })
        : Promise.resolve([]),
      this.prisma.storageBucket.findMany({
        where: isAdmin ? {} : workspaceWhere(userId, organizationId),
        select: { sizeMb: true, usedMb: true },
      }),
      targetIds.length > 0
        ? this.prisma.deployment.findMany({
            where: { projectId: { in: targetIds }, createdAt: { gte: since } },
            orderBy: { createdAt: 'asc' },
            select: { id: true, status: true, createdAt: true },
          })
        : Promise.resolve([]),
    ]);

    const metricsChrono = [...rawMetricsDesc].reverse();
    let series: Array<{
      cpuPercent: number;
      memoryMb: number;
      memoryLimitMb: number;
      createdAt: string;
    }>;

    if (targetIds.length > 1) {
      // Aggregate samples per 1-minute bucket by latest reading per project so
      // "All projects" charts show clean combined series rather than interleaved lines.
      const minuteBuckets = new Map<
        number,
        Map<
          string,
          { cpuPercent: number; memoryMb: number; memoryLimitMb: number }
        >
      >();
      for (const m of metricsChrono) {
        const bucketTs = Math.floor(m.createdAt.getTime() / 60_000) * 60_000;
        let perProj = minuteBuckets.get(bucketTs);
        if (!perProj) {
          perProj = new Map();
          minuteBuckets.set(bucketTs, perProj);
        }
        perProj.set(m.projectId, {
          cpuPercent: m.cpuPercent,
          memoryMb: m.memoryMb,
          memoryLimitMb: m.memoryLimitMb || 512,
        });
      }
      series = Array.from(minuteBuckets.entries())
        .sort(([a], [b]) => a - b)
        .map(([ts, perProj]) => {
          const vals = Array.from(perProj.values());
          const avgCpu =
            vals.reduce((s, v) => s + v.cpuPercent, 0) / vals.length;
          const sumMem = vals.reduce((s, v) => s + v.memoryMb, 0);
          const sumLimit = vals.reduce((s, v) => s + v.memoryLimitMb, 0);
          return {
            cpuPercent: Math.round(avgCpu * 10) / 10,
            memoryMb: Math.round(sumMem * 10) / 10,
            memoryLimitMb: sumLimit,
            createdAt: new Date(ts).toISOString(),
          };
        });
    } else {
      series = metricsChrono.map((m) => ({
        cpuPercent: Math.round(m.cpuPercent * 10) / 10,
        memoryMb: Math.round(m.memoryMb * 10) / 10,
        memoryLimitMb: m.memoryLimitMb,
        createdAt: m.createdAt.toISOString(),
      }));
    }

    const storageUsedMb =
      Math.round(buckets.reduce((s, b) => s + (b.usedMb || 0), 0) * 100) / 100;
    const bucketsAllocatedMb = buckets.reduce(
      (s, b) => s + (b.sizeMb || 0),
      0,
    );
    const activeContainers = projects.filter(
      (p) => targetIds.includes(p.id) && p.status === 'ACTIVE' && p.containerId,
    ).length;

    const bucketCounts: Record<string, number> = {};
    for (const d of deployments) {
      const label =
        hours <= 24
          ? `${new Date(d.createdAt).getHours().toString().padStart(2, '0')}:00`
          : new Date(d.createdAt).toLocaleDateString('en-US', {
              weekday: 'short',
            });
      bucketCounts[label] = (bucketCounts[label] || 0) + 1;
    }

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const allProjectIds = projects.map((p) => p.id);
    const [monthlyMetrics, monthlyDeployments, subscription] =
      await Promise.all([
        allProjectIds.length > 0
          ? this.prisma.containerMetric.findMany({
              where: {
                projectId: { in: allProjectIds },
                createdAt: { gte: startOfMonth },
              },
              select: {
                projectId: true,
                cpuPercent: true,
                memoryMb: true,
                netRxMb: true,
                netTxMb: true,
              },
            })
          : Promise.resolve(
              [] as Array<{
                projectId: string;
                cpuPercent: number;
                memoryMb: number;
                netRxMb: number;
                netTxMb: number;
              }>,
            ),
        allProjectIds.length > 0
          ? this.prisma.deployment.findMany({
              where: {
                projectId: { in: allProjectIds },
                createdAt: { gte: startOfMonth },
              },
              select: { duration: true },
            })
          : Promise.resolve([] as Array<{ duration: number | null }>),
        this.prisma.subscription.findFirst({
          where: organizationId
            ? { organizationId }
            : { userId, organizationId: null },
          include: { plan: true },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    const storageQuotaMb =
      subscription?.plan?.maxStorageMb && subscription.plan.maxStorageMb > 0
        ? subscription.plan.maxStorageMb
        : bucketsAllocatedMb;

    const avgCpuPercent =
      monthlyMetrics.length > 0
        ? Math.round(
            (monthlyMetrics.reduce((s, m) => s + m.cpuPercent, 0) /
              monthlyMetrics.length) *
              10,
          ) / 10
        : 0;
    const peakMemoryMb =
      monthlyMetrics.length > 0
        ? Math.round(Math.max(...monthlyMetrics.map((m) => m.memoryMb)) * 10) /
          10
        : 0;
    // Each metric tick represents ~30s = 1/120th of an hour
    const ramMbHours =
      Math.round(
        (monthlyMetrics.reduce((s, m) => s + m.memoryMb, 0) / 120) * 10,
      ) / 10;

    // Sum peak netRxMb + netTxMb observed per project this month
    const netByProject = new Map<string, { rx: number; tx: number }>();
    for (const m of monthlyMetrics) {
      const prev = netByProject.get(m.projectId) || { rx: 0, tx: 0 };
      netByProject.set(m.projectId, {
        rx: Math.max(prev.rx, m.netRxMb || 0),
        tx: Math.max(prev.tx, m.netTxMb || 0),
      });
    }
    let bandwidthMb = 0;
    for (const v of netByProject.values()) {
      bandwidthMb += v.rx + v.tx;
    }
    bandwidthMb = Math.round(bandwidthMb * 100) / 100;

    const totalBuildSeconds = monthlyDeployments.reduce(
      (s, d) => s + (d.duration || 0),
      0,
    );
    const buildMinutes = Math.round((totalBuildSeconds / 60) * 10) / 10;

    const planId = subscription?.plan?.id || 'free';
    const planName = subscription?.plan?.name || 'Free';
    const priceEtb = subscription?.plan?.priceEtb ?? 0;
    const maxMemoryMb = subscription?.plan?.maxMemoryMb ?? 512;
    const maxCpu = subscription?.plan?.maxCpu ?? 0.5;
    const maxStorageMb = subscription?.plan?.maxStorageMb ?? 1024;
    const buildMinutesLimit =
      planId === 'pro' ? 2000 : planId === 'starter' ? 500 : 100;
    const bandwidthGbLimit =
      planId === 'pro' ? 500 : planId === 'starter' ? 100 : 10;
    const bandwidthGb = Math.round((bandwidthMb / 1024) * 1000) / 1000;

    const buildRatio = buildMinutes / buildMinutesLimit;
    const bwRatio = bandwidthGb / bandwidthGbLimit;
    const storageRatio =
      storageQuotaMb > 0 ? storageUsedMb / storageQuotaMb : 0;
    const maxRatio = Math.max(buildRatio, bwRatio, storageRatio);

    return {
      range,
      activeContainers,
      storageUsedMb,
      storageQuotaMb,
      projects: projects.map((p) => ({ id: p.id, name: p.name })),
      series,
      deploymentActivity: Object.entries(bucketCounts).map(
        ([label, count]) => ({
          label,
          count,
        }),
      ),
      monthlyUsage: {
        avgCpuPercent,
        peakMemoryMb,
        ramMbHours,
        bandwidthMb,
        bandwidthGb,
        buildMinutes,
        deploymentsCount: monthlyDeployments.length,
        plan: {
          id: planId,
          name: planName,
          priceEtb,
          billingStatus: subscription?.status || 'FREE_TIER',
          maxMemoryMb,
          maxCpu,
          maxStorageMb,
          buildMinutesLimit,
          bandwidthGbLimit,
          nearLimit: maxRatio >= 0.8 && maxRatio < 1,
          atLimit: maxRatio >= 1,
        },
      },
    };
  }

  async getMetricsLogs(
    userId: string,
    range = '24h',
    projectId?: string,
    organizationId?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const isAdmin = user?.role === 'SUPER_ADMIN' && !organizationId;
    const projectWhere = isAdmin ? {} : workspaceWhere(userId, organizationId);

    const projects = await this.prisma.project.findMany({
      where: projectWhere,
      select: {
        id: true,
        name: true,
        containerId: true,
        containerIds: true,
        status: true,
      },
      orderBy: { name: 'asc' },
    });

    const targetProjects =
      projectId && projectId !== 'all'
        ? projects.filter((p) => p.id === projectId)
        : projects;
    const targetIds = targetProjects.map((p) => p.id);

    const hoursMap: Record<string, number> = {
      '1h': 1,
      '24h': 24,
      '7d': 24 * 7,
    };
    const hours = hoursMap[range] || 24;
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const activeContainers = targetProjects
      .filter(
        (p) =>
          p.status === 'ACTIVE' &&
          (Boolean(p.containerId) ||
            ((p as any).containerIds?.length || 0) > 0),
      )
      .slice(0, 5);

    const [deployments, containerLogs] = await Promise.all([
      targetIds.length > 0
        ? this.prisma.deployment.findMany({
            where: { projectId: { in: targetIds }, createdAt: { gte: since } },
            orderBy: { createdAt: 'desc' },
            take: 25,
            select: {
              id: true,
              status: true,
              branch: true,
              environment: true,
              buildLogs: true,
              createdAt: true,
              project: { select: { id: true, name: true } },
            },
          })
        : Promise.resolve([]),
      Promise.all(
        activeContainers.map(async (p) => {
          const cids = Array.from(
            new Set(
              [
                ...(((p as any).containerIds as string[]) || []),
                ...(p.containerId ? [p.containerId] : []),
              ].filter(Boolean),
            ),
          );
          const perReplica = await Promise.all(
            cids.map(async (cid, idx) => {
              const lines = await this.appRunner.getContainerLogs(cid, 60);
              return cids.length > 1
                ? lines.map((l) => `[r${idx + 1}] ${l}`)
                : lines;
            }),
          );
          return {
            projectId: p.id,
            projectName: p.name,
            containerId: p.containerId || cids[0],
            containerIds: cids,
            lines: perReplica.flat().slice(-80),
          };
        }),
      ),
    ]);

    return {
      range,
      projectId: projectId || 'all',
      containerLogs,
      deployments: deployments.map((d) => ({
        id: d.id,
        projectId: d.project.id,
        projectName: d.project.name,
        status: d.status,
        branch: d.branch,
        environment: d.environment,
        createdAt: d.createdAt.toISOString(),
        tailLines: (d.buildLogs || '')
          .split(/\r?\n/)
          .filter(Boolean)
          .slice(-15),
      })),
    };
  }
}
