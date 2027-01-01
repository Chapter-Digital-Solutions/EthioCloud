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
import { execFile } from 'child_process';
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
import { assertPublicHttpUrl } from '../common/config/url-safety';
import { isApexDomain, parseEdgeIpv4 } from '../domains/proxy.service';

/** Keys Semay sets itself at deploy time; user values are dropped by the
 *  deploy engine (validateEnvVars), so reject them at save instead of
 *  silently storing a value that never reaches the container. */
export const RESERVED_PROJECT_ENV_KEYS = new Set(['PORT', 'NODE_ENV']);
export const PUBLIC_ENV_PREFIXES = [
  'NEXT_PUBLIC_',
  'VITE_',
  'PUBLIC_',
  'REACT_APP_',
];
/** Must match the deploy engine's per-value cap (validateEnvVars). */
export const MAX_ENV_VALUE_LENGTH = 32_768;
export const KNOWN_FRAMEWORKS = new Set([
  'nextjs', 'react', 'vue', 'angular', 'astro', 'vite', 'nodejs', 'node',
  'express', 'nestjs', 'fastapi', 'django', 'flask', 'python', 'laravel',
  'symfony', 'php', 'springboot', 'spring-boot', 'spring', 'java', 'go',
  'golang', 'gin', 'fiber', 'echo', 'dotnet', 'aspnet', 'aspnetcore',
  'csharp', 'static', 'docker',
]);
/** Display labels API clients send ('Next.js') map to preset ids ('nextjs').
 *  Without this, create stored the label and every Settings save then
 *  failed with "Unknown framework" (live-verified 2026-12-31). */
const FRAMEWORK_ALIASES: Record<string, string> = {
  'next.js': 'nextjs',
  'node.js': 'nodejs',
  'vue.js': 'vue',
  'express.js': 'express',
  'nest.js': 'nestjs',
  'react.js': 'react',
  'angular.js': 'angular',
};
export function normalizeFramework(raw: string): string {
  const fw = String(raw || '').trim().toLowerCase();
  return FRAMEWORK_ALIASES[fw] ?? fw;
}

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

  private assertValidProjectName(name: string) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(name || '')) {
      throw new BadRequestException(
        'Project name must be 2-63 chars of lowercase letters, numbers and hyphens (it becomes your subdomain).',
      );
    }
  }

  private assertValidBranch(branch?: string | null) {
    if (branch === undefined || branch === null || branch === '') return;
    if (
      branch.length > 100 ||
      !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) ||
      branch.includes('..') ||
      branch.endsWith('/') ||
      branch.endsWith('.lock')
    ) {
      throw new BadRequestException('Branch name contains invalid characters.');
    }
  }

  private assertValidRepositoryUrl(url?: string | null) {
    if (!url) return;
    if (url.length > 255 || /[\s"'`$\\]/.test(url)) {
      throw new BadRequestException('Repository URL is invalid.');
    }
    let parsed: URL;
    try {
      parsed = assertPublicHttpUrl(url, 'Repository URL');
    } catch (err: any) {
      throw new BadRequestException(err.message);
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException(
        'Repository URL must be an https:// URL (credentials are supplied via your linked GitHub account, never embedded in the URL).',
      );
    }
  }

  private assertValidEnvKey(key: string) {
    // 128 max: the deploy engine rejects longer keys, so fail at save time.
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key || '')) {
      throw new BadRequestException(
        'Environment variable key must be a valid identifier (letters, numbers, underscore; not starting with a number; at most 128 characters).',
      );
    }
    if (RESERVED_PROJECT_ENV_KEYS.has(key)) {
      throw new BadRequestException(
        key === 'PORT'
          ? 'PORT is set by Semay from the Container Port setting (Settings tab) and cannot be overridden as an env var.'
          : 'NODE_ENV is set by Semay per deployment environment and cannot be overridden as an env var.',
      );
    }
  }

  private assertValidEnvValue(key: string, value: unknown) {
    if (typeof value !== 'string' || value.length > MAX_ENV_VALUE_LENGTH) {
      throw new BadRequestException(
        `Environment variable '${key}' must be a string of at most ${MAX_ENV_VALUE_LENGTH} characters (the deploy engine limit).`,
      );
    }
    if (/[\r\n\0]/.test(value)) {
      throw new BadRequestException(
        `Environment variable '${key}' contains a line break, which cannot be injected safely. Remove line breaks (use a single-line encoded value, e.g. base64, for keys/certs).`,
      );
    }
  }

  /** Settings fields the deploy engine consumes: reject values it would
   *  throw on (or silently ignore) at deploy time, at save time instead. */
  private assertValidSettingsFields(dto: UpdateProjectDto) {
    if (dto.framework !== undefined && dto.framework !== null) {
      const fw = normalizeFramework(dto.framework);
      if (!KNOWN_FRAMEWORKS.has(fw)) {
        throw new BadRequestException(
          `Unknown framework '${String(dto.framework).slice(0, 50)}'. Pick a framework preset from the Settings list.`,
        );
      }
    }
    for (const [label, cmd] of [
      ['Install command', dto.installCommand],
      ['Build command', dto.buildCommand],
      ['Start command', dto.startCommand],
    ] as const) {
      if (cmd !== undefined && cmd !== null && /[\r\n\0]/.test(cmd)) {
        throw new BadRequestException(
          `${label} must be a single line (it is embedded in the generated Dockerfile).`,
        );
      }
    }
    for (const [label, dir] of [
      ['Root directory', dto.rootDirectory],
      ['Output directory', dto.outputDirectory],
    ] as const) {
      if (dir === undefined || dir === null || dir.trim() === '') continue;
      const cleaned = dir.trim().replace(/\\/g, '/');
      if (
        cleaned.startsWith('/') ||
        /^[A-Za-z]:/.test(cleaned) ||
        cleaned.split('/').includes('..')
      ) {
        throw new BadRequestException(
          `${label} must be a relative path inside the repository (no leading / and no .. segments).`,
        );
      }
    }
    if (
      dto.healthCheckPath !== undefined &&
      dto.healthCheckPath !== null &&
      dto.healthCheckPath.trim() !== '' &&
      (!dto.healthCheckPath.trim().startsWith('/') ||
        /[\s\0]/.test(dto.healthCheckPath.trim()))
    ) {
      throw new BadRequestException(
        'Health check path must start with / and contain no spaces (for example /health).',
      );
    }
    if (
      dto.displayName !== undefined &&
      dto.displayName !== null &&
      /[\r\n\0]/.test(dto.displayName)
    ) {
      throw new BadRequestException('Display name must be a single line.');
    }
  }

  /** Strip/mask secret material from a project row before it leaves the API. */
  private sanitizeProject<T extends Record<string, any>>(
    project: T,
    role?: string,
  ): T {
    if (!project) return project;
    const out: Record<string, any> = { ...project };
    const canSeeSecrets = role === 'OWNER' || role === 'DEVELOPER';
    if (!canSeeSecrets) {
      out.webhookSecret = null;
    }
    if (Array.isArray(out.envVars)) {
      out.envVars = out.envVars.map((v: any) => ({
        ...v,
        value:
          v.isSecret || !canSeeSecrets
            ? '••••••••'
            : this.encryption.decrypt(v.value),
        masked: Boolean(v.isSecret || !canSeeSecrets),
      }));
    }
    if (Array.isArray(out.domains) && !canSeeSecrets) {
      out.domains = out.domains.map((d: any) => ({
        ...d,
        verificationToken: undefined,
      }));
    }
    return out as T;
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
        // NOTE: CRON_JOB is a long-running job container (like WORKER), not
        // a cron-scheduled task. Real scheduling lives in Pipelines
        // (scheduleCron, Africa/Addis_Ababa).
        'CRON_JOB (long-running job) services cannot be scaled above 1 replica without distributed leader election.',
      );
    }
    return { replicas, minReplicas, maxReplicas };
  }

  async create(userId: string, dto: CreateProjectDto, organizationId?: string) {
    this.assertValidProjectName(dto.name);
    this.assertValidBranch(dto.branch);
    this.assertValidRepositoryUrl(dto.repositoryUrl);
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
      throw new ConflictException(
        'That project subdomain is already taken on Semay. Choose a different subdomain — your display name can stay the same.',
      );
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
        displayName: dto.displayName?.trim() || dto.name,
        framework: normalizeFramework(dto.framework),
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
              create: Array.from(
                new Map(
                  dto.envVars.map((v) => {
                    this.assertValidEnvKey(v.key.trim());
                    const env = this.normalizeEnvScope(v.environment);
                    return [
                      `${v.key.trim()}:${env}`,
                      {
                        key: v.key.trim(),
                        value: this.encryption.encrypt(v.value),
                        environment: env,
                        isSecret: true,
                      },
                    ] as const;
                  }),
                ).values(),
              ),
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

    // Trigger initial deployment via real AppRunner pipeline. If the
    // build queue is unavailable the project still exists — returning a
    // 500 here would leave a phantom project the user was told failed
    // (and a name conflict on retry). Report the enqueue failure on the
    // created project instead; the failed deployment row already records
    // the reason, and the user can redeploy once the queue is back.
    let initialDeploymentError: string | null = null;
    try {
      await this.deploymentsService.triggerDeployment(project.id, {
        branch,
        commitMessage: 'Initial Deploy via Semay',
      });
    } catch (err: any) {
      initialDeploymentError =
        err?.message ||
        'Initial deployment could not be queued. Redeploy from the project page.';
    }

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

    return {
      ...this.sanitizeProject(project, 'DEVELOPER'),
      ...(initialDeploymentError ? { initialDeploymentError } : {}),
    };
  }

  /**
   * Create every service of a monorepo as its own project sharing one
   * repository, each pinned to its rootDirectory. Sequential through the
   * normal create() path so plan limits, subdomain uniqueness, webhook
   * secrets and the initial deployment behave exactly as single creates.
   * If a later service fails, already-created ones are kept and reported
   * (deleting a project the user may already see deploying would be
   * worse); the response names what was created and what failed.
   */
  async createMonorepo(
    userId: string,
    input: {
      repositoryUrl: string;
      branch?: string;
      services: Array<{
        name: string;
        displayName?: string;
        framework: string;
        appType?: string;
        rootDirectory?: string;
        buildCommand?: string;
        installCommand?: string;
        startCommand?: string;
        outputDirectory?: string;
        runtimeVersion?: string;
      }>;
    },
    organizationId?: string,
  ) {
    const repositoryUrl = String(input?.repositoryUrl || '').trim();
    if (
      !/^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}(?:\.git)?\/?$/.test(
        repositoryUrl,
      )
    ) {
      throw new BadRequestException(
        'Monorepo import needs a https://github.com/owner/repo repository URL.',
      );
    }
    const services = Array.isArray(input?.services) ? input.services : [];
    if (services.length < 1 || services.length > 10) {
      throw new BadRequestException(
        'Choose between 1 and 10 services to create from this repository.',
      );
    }
    const names = services.map((s) => String(s.name || '').trim());
    if (new Set(names).size !== names.length) {
      throw new BadRequestException(
        'Each monorepo service needs a different project name (subdomain).',
      );
    }
    for (const svc of services) {
      const root = String(svc.rootDirectory || '').trim();
      if (
        root &&
        (root.startsWith('/') ||
          root.split('/').includes('..') ||
          !/^[A-Za-z0-9._/-]+$/.test(root))
      ) {
        throw new BadRequestException(
          `Invalid root directory '${root}' for service '${svc.name}'.`,
        );
      }
    }

    const created: any[] = [];
    const failures: Array<{
      name: string;
      rootDirectory: string;
      error: string;
    }> = [];
    for (const svc of services) {
      try {
        const project = await this.create(
          userId,
          {
            name: String(svc.name).trim(),
            displayName: svc.displayName?.trim() || String(svc.name).trim(),
            framework: String(svc.framework || 'nodejs').slice(0, 50),
            appType: svc.appType,
            repositoryUrl,
            branch: input.branch || 'main',
            rootDirectory: String(svc.rootDirectory || '').trim() || undefined,
            buildCommand: svc.buildCommand || undefined,
            installCommand: svc.installCommand || undefined,
            startCommand: svc.startCommand || undefined,
            outputDirectory: svc.outputDirectory || undefined,
            runtimeVersion: svc.runtimeVersion || undefined,
            tags: ['monorepo'],
          } as CreateProjectDto,
          organizationId,
        );
        created.push(project);
      } catch (err: any) {
        failures.push({
          name: String(svc.name),
          rootDirectory: String(svc.rootDirectory || ''),
          error: String(err?.message || err).slice(0, 300),
        });
      }
    }
    if (created.length === 0) {
      throw new BadRequestException(
        `No services were created. ${failures.map((f) => `${f.name}: ${f.error}`).join('; ')}`,
      );
    }
    return {
      created,
      failures,
      message:
        failures.length === 0
          ? `Created ${created.length} service(s) from the monorepo; initial deployments are queued.`
          : `Created ${created.length} service(s); ${failures.length} failed and can be retried individually.`,
    };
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
    this.assertValidProjectName(name);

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
    if (
      !Number.isFinite(perReplicaMemory) ||
      perReplicaMemory < 128 ||
      perReplicaMemory > 32768 ||
      !Number.isFinite(perReplicaCpu) ||
      perReplicaCpu < 0.1 ||
      perReplicaCpu > 16
    ) {
      throw new BadRequestException(
        'memoryLimitMb must be 128-32768 and cpuLimit 0.1-16.',
      );
    }
    const archivePort = body?.port ? Number(body.port) : undefined;
    if (
      archivePort !== undefined &&
      (!Number.isInteger(archivePort) || archivePort < 1 || archivePort > 65535)
    ) {
      throw new BadRequestException('port must be between 1 and 65535.');
    }
    if (
      ![
        'BACKEND',
        'FRONTEND_STATIC',
        'FULLSTACK_SSR',
        'DOCKER',
        'WORKER',
        'CRON_JOB',
      ].includes(appType)
    ) {
      throw new BadRequestException('Invalid appType.');
    }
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
      throw new ConflictException(
        'That project subdomain is already taken on Semay. Choose a different subdomain — your display name can stay the same.',
      );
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
        displayName: String(body?.displayName || '').trim() || name,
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
                create: Array.from(
                  new Map(
                    parsedEnvVars
                      .filter((v) => v?.key && v?.value !== undefined)
                      .slice(0, 200)
                      .map((v) => {
                        const key = String(v.key).trim();
                        this.assertValidEnvKey(key);
                        const env = this.normalizeEnvScope(v?.environment);
                        return [
                          `${key}:${env}`,
                          {
                            key,
                            value: this.encryption.encrypt(
                              String(v.value).slice(0, 65536),
                            ),
                            environment: env,
                            isSecret: true,
                          },
                        ] as const;
                      }),
                  ).values(),
                ),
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

    return this.sanitizeProject(project, 'DEVELOPER');
  }

  async findAll(
    userId: string,
    organizationId?: string,
    filters?: {
      archived?: string;
      tag?: string;
      tags?: string;
      search?: string;
      status?: string;
      limit?: string;
      offset?: string;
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

    const search = (filters?.search || '').trim();
    const searchWhere = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' as const } },
            { displayName: { contains: search, mode: 'insensitive' as const } },
            { framework: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};
    const status = (filters?.status || '').trim().toUpperCase();
    const statusWhere = status ? { status } : {};
    const limit = Math.min(
      200,
      Math.max(1, parseInt(filters?.limit || '200', 10) || 200),
    );
    const offset = Math.max(0, parseInt(filters?.offset || '0', 10) || 0);

    const projects = await this.prisma.project.findMany({
      where: {
        ...baseScope,
        ...archiveWhere,
        ...tagWhere,
        ...searchWhere,
        ...statusWhere,
      },
      take: limit,
      skip: offset,
      include: {
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    // List views never need the webhook secret, for any role.
    return projects.map((proj: any) => ({
      ...proj,
      webhookSecret: null,
    }));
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

  async findOne(
    userId: string,
    id: string,
    organizationId?: string,
    role?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const whereClause =
      user?.role === 'SUPER_ADMIN' && !organizationId
        ? { id }
        : { id, ...workspaceWhere(userId, organizationId) };

    const project = await this.prisma.project.findFirst({
      where: whereClause,
      include: {
        // Bounded + no buildLogs: the console polls this every few
        // seconds, and build logs (up to 2 MB per deployment) for the
        // whole history made every poll huge. Logs load on demand via
        // GET /deployments/:id/logs and stream over the socket.
        deployments: {
          orderBy: { createdAt: 'desc' },
          take: 50,
          select: {
            id: true,
            status: true,
            commitHash: true,
            commitMessage: true,
            branch: true,
            environment: true,
            prNumber: true,
            url: true,
            failureReason: true,
            duration: true,
            createdAt: true,
          },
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
    const deploymentsTotal =
      typeof this.prisma.deployment?.count === 'function'
        ? await this.prisma.deployment.count({ where: { projectId: id } })
        : project.deployments.length;
    return {
      ...this.sanitizeProject(project, role),
      deploymentsTotal,
    };
  }

  private normalizeEnvScope(
    environment?: string,
  ): 'ALL' | 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION' {
    const upper = (environment || 'ALL').trim().toUpperCase();
    if (
      !['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'].includes(upper)
    ) {
      // Never silently widen an unknown scope to ALL: a typo on delete
      // would remove the all-environments entry, and on save would leak a
      // production secret into previews.
      throw new BadRequestException(
        `Unknown environment scope '${String(environment).slice(0, 40)}'. Use ALL, DEVELOPMENT, PREVIEW, or PRODUCTION.`,
      );
    }
    return upper as 'ALL' | 'DEVELOPMENT' | 'PREVIEW' | 'PRODUCTION';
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
    if (dto.name) this.assertValidProjectName(dto.name);
    this.assertValidBranch(dto.branch);
    this.assertValidSettingsFields(dto);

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
        throw new ConflictException(
          'That project subdomain is already taken on Semay. Choose a different subdomain — your display name can stay the same.',
        );
      }
    }

    const updated = await this.prisma.project.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.displayName !== undefined
          ? { displayName: dto.displayName.trim() || null }
          : {}),
        ...(dto.framework
          ? { framework: normalizeFramework(dto.framework) }
          : {}),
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

    return this.sanitizeProject(updated, 'DEVELOPER');
  }

  async stop(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const wasRunning = Boolean(
      project.containerId || (project.containerIds?.length ?? 0) > 0,
    );
    // Cancel queued/building deployments first so a build finishing
    // after the stop cannot revive the app.
    const cancelledBuilds =
      await this.deploymentsService.cancelActiveDeployments?.(
        id,
        'Deployment cancelled because the project was stopped.',
      );
    // Preview containers are public too: stopping the project must not
    // leave preview URLs serving.
    await this.deploymentsService.cleanupAllProjectPreviews?.(id, project.name);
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

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'PROJECT_STOPPED',
      title: 'Application stopped',
      subtitle: project.name,
    });

    return {
      success: true,
      message:
        wasRunning || cancelledBuilds > 0
          ? `Application '${project.name}' has been stopped.`
          : `Application '${project.name}' was already stopped; no container was running.`,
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
    if (project.status !== 'STOPPED') {
      throw new BadRequestException(
        'Project is not stopped. Use Redeploy or Restart to deploy a new version.',
      );
    }

    // triggerDeployment rejects STOPPED projects, so flip to ACTIVE
    // first — but revert if the deployment is not accepted, instead of
    // leaving a stopped app marked ACTIVE with nothing running.
    await this.prisma.project.update({
      where: { id },
      data: { status: 'ACTIVE' },
    });
    try {
      const deployment = await this.deploymentsService.triggerDeployment(
        id,
        {
          branch: project.branch || 'main',
          commitMessage: 'Application Started',
          environment: 'PRODUCTION',
        },
        organizationId,
        userId,
      );
      void this.activity?.recordAudit({
        organizationId: project.organizationId,
        actorUserId: userId,
        category: 'deploy',
        action: 'PROJECT_STARTED',
        title: 'Application start requested',
        subtitle: project.name,
      });
      return deployment;
    } catch (err) {
      await this.prisma.project
        .update({ where: { id }, data: { status: 'STOPPED' } })
        .catch(() => {});
      throw err;
    }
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
    if (project.status === 'STOPPED') {
      throw new BadRequestException(
        'Project is stopped. Start it instead of restarting.',
      );
    }

    // Honest semantics: restart is a fresh production deployment (full
    // rebuild), not a container bounce. The console labels it that way.
    return this.deploymentsService.triggerDeployment(
      id,
      {
        branch: project.branch || 'main',
        commitMessage: 'Application Restarted (redeploy)',
        environment: 'PRODUCTION',
      },
      organizationId,
      userId,
    );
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
        project: this.sanitizeProject(project, 'DEVELOPER'),
        message: `Application '${project.name}' is already archived.`,
      };
    }

    // Cancel queued/building deployments so a build cannot revive the
    // project after it is archived.
    await this.deploymentsService.cancelActiveDeployments?.(
      id,
      'Deployment cancelled because the project was archived.',
    );
    await this.deploymentsService.cleanupAllProjectPreviews?.(id, project.name);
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
      project: this.sanitizeProject(updated, 'DEVELOPER'),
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
      project: this.sanitizeProject(updated, 'DEVELOPER'),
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

  /**
   * Stop/delete this project's background workers and detach their volumes
   * so deleting a project does not leak running containers. Best-effort:
   * container/dir cleanup failures are logged, never block deletion.
   */
  private async cleanupProjectWorkers(projectId: string) {
    try {
      const workers =
        (await (this.prisma as any).backgroundWorker?.findMany?.({
          where: { projectId },
          select: { id: true },
        })) || [];
      const dataDir = process.env.SEMAY_DATA_DIR?.trim()
        ? path.resolve(process.env.SEMAY_DATA_DIR.trim())
        : path.resolve(process.cwd(), 'data');
      for (const worker of workers) {
        await new Promise<void>((resolve) => {
          execFile(
            'docker',
            ['rm', '-f', `semay-worker-${worker.id}`],
            { timeout: 15000 },
            () => resolve(),
          );
        });
        await (this.prisma as any).persistentVolume
          ?.updateMany?.({
            where: { attachedTo: `worker:${worker.id}` },
            data: { attachedTo: null },
          })
          ?.catch?.(() => {});
        try {
          fs.rmSync(path.join(dataDir, 'compute', 'workers', worker.id), {
            recursive: true,
            force: true,
          });
        } catch {}
      }
      // Volumes attached directly to the project are detached, not deleted:
      // the tenant's data outlives the project until they delete it.
      await (this.prisma as any).persistentVolume
        ?.updateMany?.({
          where: { attachedTo: `project:${projectId}` },
          data: { attachedTo: null },
        })
        ?.catch?.(() => {});
      await (this.prisma as any).backgroundWorker
        ?.deleteMany?.({ where: { projectId } })
        ?.catch?.(() => {});
      await (this.prisma as any).privateLinkConfig
        ?.deleteMany?.({ where: { projectId } })
        ?.catch?.(() => {});
    } catch (err: any) {
      this.logger.warn(
        `Project worker cleanup for ${projectId} skipped: ${err?.message || err}`,
      );
    }
  }

  async remove(userId: string, id: string, organizationId?: string) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    await this.cleanupProjectWorkers(id);
    await this.deploymentsService.cleanupAllProjectPreviews?.(id, project.name);
    await this.appRunner.stopApp(id, project.containerId, project.containerIds);
    await this.appRunner.removeProjectProxyRoute(project.name);
    await this.appRunner.removeProjectNetwork(id);
    this.archiveService.deleteProjectArchives(id);
    // Deployment-protection config lives in a per-project SystemSetting
    // row (no FK cascade); remove it with the project.
    await (this.prisma as any).systemSetting
      ?.deleteMany?.({ where: { key: `preview-protection:${id}` } })
      ?.catch(() => {});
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

    const trimmedKey = (key || '').trim();
    this.assertValidEnvKey(trimmedKey);
    this.assertValidEnvValue(trimmedKey, value);

    const validEnv = this.normalizeEnvScope(environment);

    const existingCount = await (this.prisma.environmentVariable as any)
      ?.count?.({ where: { projectId } })
      ?.catch(() => 0);
    if (typeof existingCount === 'number' && existingCount >= 200) {
      const alreadyExists = await this.prisma.environmentVariable
        .findUnique({
          where: {
            projectId_key_environment: {
              projectId,
              key: trimmedKey,
              environment: validEnv,
            },
          },
          select: { id: true },
        })
        .catch(() => null);
      if (!alreadyExists) {
        throw new BadRequestException(
          'Environment variable limit reached for this project (200).',
        );
      }
    }

    // Encrypt every value at rest, secret or not; isSecret only controls masking.
    const encryptedValue = this.encryption.encrypt(value);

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

    // Public-prefixed vars are baked into static/SSR client bundles at
    // build time. Marking one "secret" only masks it in this console; it
    // is still shipped to every visitor. Say so at save time.
    const isPublicPrefixed = PUBLIC_ENV_PREFIXES.some((p) =>
      trimmedKey.startsWith(p),
    );
    const warnings: string[] = [];
    if (isPublicPrefixed) {
      warnings.push(
        `${trimmedKey} uses a public prefix: its value is embedded in the browser bundle at build time and visible to every visitor. Never put a real secret in it.`,
      );
    }
    if (validEnv === 'DEVELOPMENT') {
      warnings.push(
        'Development-scoped variables are stored for local/dev use; Semay deployments inject ALL + PRODUCTION or ALL + PREVIEW only, so this value will not reach a deployed container.',
      );
    }

    return {
      ...saved,
      value: saved.isSecret ? '••••••••' : this.encryption.decrypt(saved.value),
      masked: Boolean(saved.isSecret),
      // Running containers keep the old value until the next deployment.
      redeployRequired: validEnv !== 'DEVELOPMENT',
      ...(warnings.length > 0 ? { warnings } : {}),
    };
  }

  /**
   * Bulk .env import: validate EVERY entry before writing any, so a bad
   * line (reserved key, newline value, oversize) cannot leave a half-
   * imported set behind. Duplicate keys: last wins, reported. Existing
   * keys in the same scope are overwritten, reported by name.
   */
  async importEnvVars(
    userId: string,
    projectId: string,
    entries: Array<{ key: string; value: string }>,
    environment = 'ALL',
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');
    const validEnv = this.normalizeEnvScope(environment);
    if (!Array.isArray(entries) || entries.length === 0) {
      throw new BadRequestException('No env vars to import.');
    }
    if (entries.length > 200) {
      throw new BadRequestException(
        'Import is limited to 200 variables at a time.',
      );
    }
    const byKey = new Map<string, string>();
    const duplicateKeys: string[] = [];
    for (const entry of entries) {
      const key = String(entry?.key || '').trim();
      this.assertValidEnvKey(key);
      this.assertValidEnvValue(key, entry?.value);
      if (byKey.has(key) && !duplicateKeys.includes(key)) {
        duplicateKeys.push(key);
      }
      byKey.set(key, entry.value);
    }
    const existing = await this.prisma.environmentVariable.findMany({
      where: { projectId, environment: validEnv },
      select: { key: true },
    });
    const existingKeys = new Set(existing.map((e: any) => e.key));
    const overwrittenKeys = [...byKey.keys()].filter((k) =>
      existingKeys.has(k),
    );
    const totalAfter =
      (await this.prisma.environmentVariable
        .count({ where: { projectId } })
        .catch(() => existing.length)) +
      ([...byKey.keys()].length - overwrittenKeys.length);
    if (totalAfter > 200) {
      throw new BadRequestException(
        'Environment variable limit reached for this project (200). Nothing was imported.',
      );
    }
    for (const [key, value] of byKey) {
      await this.prisma.environmentVariable.upsert({
        where: {
          projectId_key_environment: {
            projectId,
            key,
            environment: validEnv,
          },
        },
        create: {
          projectId,
          key,
          value: this.encryption.encrypt(value),
          environment: validEnv,
          isSecret: true,
        },
        update: { value: this.encryption.encrypt(value), isSecret: true },
      });
    }
    const publicKeys = [...byKey.keys()].filter((k) =>
      PUBLIC_ENV_PREFIXES.some((p) => k.startsWith(p)),
    );
    const warnings: string[] = [];
    if (publicKeys.length > 0) {
      warnings.push(
        `Public-prefixed keys (${publicKeys.join(', ')}) are embedded in the browser bundle and visible to every visitor. Never put a real secret in them.`,
      );
    }
    if (validEnv === 'DEVELOPMENT') {
      warnings.push(
        'Development-scoped variables are not injected into deployments.',
      );
    }
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'ENV_VARS_IMPORTED',
      title: `Imported ${byKey.size} environment variables`,
      subtitle: `Project ${project.name} (${validEnv})`,
    });
    return {
      success: true,
      imported: byKey.size,
      environment: validEnv,
      overwrittenKeys,
      duplicateKeys,
      redeployRequired: validEnv !== 'DEVELOPMENT',
      ...(warnings.length > 0 ? { warnings } : {}),
      message: `Imported ${byKey.size} env var(s) into ${validEnv} scope. They apply on the next deployment — redeploy to apply.`,
    };
  }

  /**
   * Safe .env export: secret values are NEVER exported (write-only in this
   * console); they appear as empty assignments to fill in locally. Only
   * explicitly non-secret values are included, quoted. Scope is preserved
   * as comments because plain .env has no scope concept.
   */
  async exportEnvVars(
    userId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('Project not found');
    const vars = await this.prisma.environmentVariable.findMany({
      where: { projectId },
      orderBy: [{ environment: 'asc' }, { key: 'asc' }],
    });
    const lines: string[] = [
      `# Semay env export for ${project.name} — secret values are write-only and are NOT included.`,
      '# Fill in the empty values from your own records before using this file.',
    ];
    let maskedCount = 0;
    let currentScope = '';
    for (const v of vars as any[]) {
      if (v.environment !== currentScope) {
        currentScope = v.environment;
        lines.push('', `# scope: ${currentScope}`);
      }
      if (v.isSecret) {
        maskedCount += 1;
        lines.push(`${v.key}= # secret, set locally`);
      } else {
        const raw = this.encryption.decrypt(v.value);
        const quoted = `"${String(raw).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$')}"`;
        lines.push(`${v.key}=${quoted}`);
      }
    }
    return {
      filename: `${project.name}.env.example`,
      content: `${lines.join('\n')}\n`,
      total: vars.length,
      maskedCount,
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
      redeployRequired: targetEnv !== 'DEVELOPMENT',
      message: `Environment variable '${key}' (${targetEnv}) removed. The running container keeps the old value until the next deployment — redeploy to apply.`,
    };
  }

  async rotateWebhookSecret(
    userId: string,
    id: string,
    organizationId?: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
      select: { id: true, name: true, organizationId: true },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    const webhookSecret = crypto.randomBytes(24).toString('hex');
    await this.prisma.project.update({
      where: { id },
      data: { webhookSecret },
    });
    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'WEBHOOK_SECRET_ROTATED',
      title: 'GitHub webhook secret rotated',
      subtitle: project.name,
    });
    return {
      webhookSecret,
      message:
        'Webhook secret rotated. Update the secret in your GitHub webhook settings; the old secret no longer works.',
    };
  }

  async linkBackendService(
    userId: string,
    frontendProjectId: string,
    backendProjectId: string,
    organizationId?: string,
  ) {
    if (!backendProjectId || backendProjectId === frontendProjectId) {
      throw new BadRequestException(
        'Choose a different service to link — a project cannot be its own backend.',
      );
    }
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
          // Production only: a preview URL must never be baked into the
          // frontend's public bundle as its API endpoint.
          where: { status: 'READY', environment: 'PRODUCTION' },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!backend) throw new NotFoundException('Backend project not found');
    if (backend.archivedAt) {
      throw new BadRequestException(
        `'${backend.name}' is archived and its containers are stopped. Unarchive and redeploy it before linking.`,
      );
    }

    const rawUrl = backend.deployments?.[0]?.url;
    if (!rawUrl) {
      // No fake localhost fallback: that URL would be shipped to every
      // visitor's browser and fail there, not here.
      throw new BadRequestException(
        `'${backend.name}' has no live production deployment yet, so there is no URL to link. Deploy it to production first, then link again.`,
      );
    }
    const backendUrl = /^https?:\/\//i.test(rawUrl)
      ? rawUrl
      : `https://${rawUrl}`;

    const existing = await this.prisma.environmentVariable.findMany({
      where: {
        projectId: frontendProjectId,
        environment: 'ALL',
        key: { in: ['NEXT_PUBLIC_API_URL', 'VITE_API_URL'] },
      },
      select: { key: true, value: true },
    });
    const overwrittenKeys = (existing as any[])
      .filter((e) => {
        try {
          return this.encryption.decrypt(e.value) !== backendUrl;
        } catch {
          return true;
        }
      })
      .map((e) => e.key);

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

    const warning = overwrittenKeys.length
      ? ` This replaced the existing ${overwrittenKeys.join(' and ')} value(s).`
      : '';
    return {
      success: true,
      backendUrl,
      overwrittenKeys,
      redeployRequired: true,
      message:
        `Linked '${backend.name}' (${backendUrl}) to '${frontend.name}' as NEXT_PUBLIC_API_URL & VITE_API_URL (all environments). ` +
        `Redeploy '${frontend.name}' to bake the new URL into its bundle.${warning}`,
    };
  }

  private overviewCache = new Map<string, { expiresAt: number; data: any }>();

  async getOverviewMetrics(
    userId: string,
    range = '7d',
    organizationId?: string,
    from?: string,
    to?: string,
  ) {
    const validRanges = ['1h', '24h', '7d', '30d', 'today', 'yesterday'];
    const isCustom = Boolean(from || to);
    if (!isCustom && !validRanges.includes(range)) {
      throw new BadRequestException(
        `Invalid metrics range '${range}'. Use one of: ${validRanges.join(', ')}.`,
      );
    }

    // Compute the window for recentActivity / deploymentActivity filtering.
    // Custom ranges use explicit ISO from/to values; the span is clamped to 90 days.
    const now = new Date();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const MAX_CUSTOM_SPAN_MS = 90 * DAY_MS;
    let since: Date;
    let until: Date = now;

    if (isCustom) {
      const parsedFrom = from ? new Date(from) : null;
      const parsedTo = to ? new Date(to) : null;
      if (
        !parsedFrom ||
        !parsedTo ||
        Number.isNaN(parsedFrom.getTime()) ||
        Number.isNaN(parsedTo.getTime())
      ) {
        throw new BadRequestException(
          "Custom range needs valid 'from' and 'to' ISO dates.",
        );
      }
      if (parsedFrom >= parsedTo) {
        throw new BadRequestException("'from' must be earlier than 'to'.");
      }
      if (parsedTo.getTime() - parsedFrom.getTime() > MAX_CUSTOM_SPAN_MS) {
        throw new BadRequestException(
          'Custom range cannot be longer than 90 days. Pick a shorter span.',
        );
      }
      since = parsedFrom;
      // Do not query the future: clamp the end to now.
      until = parsedTo > now ? now : parsedTo;
    } else if (range === '1h') {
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
      until = new Date(now);
      until.setHours(0, 0, 0, 0);
    } else if (range === '30d') {
      since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    } else {
      // default '7d'
      since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    }

    // Build cache key that includes workspace scope and range window
    const scopeKey = organizationId || userId;
    const cacheKey = isCustom
      ? `${scopeKey}__${since.toISOString()}__${until.toISOString()}`
      : `${scopeKey}__${range}`;
    const cached = this.overviewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    const scopeFilter = workspaceWhere(userId, organizationId);

    // Each sub-metric degrades independently: one failing query (older DB
    // schema, a table not yet migrated, a transient error) must never 500
    // the whole Overview. Failed sections are named in `unavailable` and
    // their counts are null (unknown), never invented zeros.
    const settled = await Promise.allSettled([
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
          where: {
            project: scopeFilter,
            createdAt: { gte: since, lte: until },
          },
          select: {
            id: true,
            status: true,
            createdAt: true,
            project: { select: { name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 500,
        }),
      ]);
    const sectionNames = [
      'projects',
      'databases',
      'storage',
      'domains',
      'deployments',
    ] as const;
    const unavailable: string[] = [];
    const section = <T,>(idx: number): T[] => {
      const r = settled[idx];
      if (r.status === 'fulfilled') return r.value as T[];
      unavailable.push(sectionNames[idx]);
      this.logger.warn(
        `Overview metrics section '${sectionNames[idx]}' unavailable: ${
          r.reason instanceof Error ? r.reason.message : String(r.reason)
        }`,
      );
      return [];
    };
    const projects = section<any>(0);
    const databases = section<any>(1);
    const buckets = section<any>(2);
    const domains = section<any>(3);
    const deployments = section<any>(4);
    const failed = (name: string) => unavailable.includes(name);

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
          samples.reduce((acc: number, m: any) => acc + m.cpuPercent, 0) / samples.length;
        const avgMem =
          samples.reduce((acc: number, m: any) => acc + m.memoryMb, 0) / samples.length;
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

    // Build deployment activity buckets from the window span:
    // hourly for 2 days or less, daily for 3-30 days, weekly for longer spans.
    const deploymentActivity: Array<{ day: string; count: number | null }> = [];
    const spanMs = Math.max(1, until.getTime() - since.getTime());
    const granularity: 'hour' | 'day' | 'week' =
      spanMs <= 2 * DAY_MS ? 'hour' : spanMs <= 30 * DAY_MS ? 'day' : 'week';

    const cursor = new Date(since);
    cursor.setMinutes(0, 0, 0);
    if (granularity !== 'hour') cursor.setHours(0, 0, 0, 0);
    if (granularity === 'week') {
      // Weeks start on Monday.
      const dow = (cursor.getDay() + 6) % 7;
      cursor.setDate(cursor.getDate() - dow);
    }

    const bucketLabel = (d: Date): string => {
      if (granularity === 'hour' && d.getHours() !== 0) {
        return d.toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };

    // Safety cap: a 90-day hourly request can never produce more than ~2160 points,
    // and the span guard keeps real requests far below this.
    const MAX_BUCKETS = 400;
    while (cursor < until && deploymentActivity.length < MAX_BUCKETS) {
      const bucketStart = new Date(cursor);
      const bucketEnd = new Date(bucketStart);
      if (granularity === 'hour') bucketEnd.setHours(bucketEnd.getHours() + 1);
      else if (granularity === 'day') bucketEnd.setDate(bucketEnd.getDate() + 1);
      else bucketEnd.setDate(bucketEnd.getDate() + 7);
      const count = deployments.filter((dep) => {
        const dt = new Date(dep.createdAt);
        return dt >= bucketStart && dt < bucketEnd && dt <= until;
      }).length;
      deploymentActivity.push({
        day: bucketLabel(bucketStart),
        count: failed('deployments') ? null : count,
      });
      cursor.setTime(bucketEnd.getTime());
    }
    if (deploymentActivity.length === 0) {
      deploymentActivity.push({
        day: bucketLabel(new Date(until)),
        count: failed('deployments') ? null : 0,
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
        totalApplications: failed('projects') ? null : projects.length,
        runningDeployments: failed('projects') ? null : runningDeployments,
        databases: failed('databases') ? null : databases.length,
        domains: failed('domains') ? null : domains.length,
      },
      unavailable,
      resources: {
        cpuPercent: failed('projects') ? null : cpuPercent,
        memoryPercent: failed('projects') ? null : memoryPercent,
        storagePercent: failed('storage') ? null : storagePercent,
        vcpuUsed: failed('projects')
          ? null
          : Math.round(totalVcpuUsed * 100) / 100,
        vcpuLimit: failed('projects')
          ? null
          : Math.round(totalVcpuLimit * 100) / 100,
        memoryUsedMb: failed('projects')
          ? null
          : Math.round(totalMemUsed * 10) / 10,
        memoryLimitMb: failed('projects') ? null : totalMemLimit,
        storageUsedMb: failed('storage')
          ? null
          : Math.round(totalStorageUsedMb * 10) / 10,
        storageLimitMb: failed('storage') ? null : totalStorageLimitMb,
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
        successRate: failed('deployments') ? null : successRate,
        avgCpuPercent: failed('projects') ? null : cpuPercent,
        avgMemoryMb: failed('projects')
          ? null
          : latestMetrics.length > 0
            ? Math.round((totalMemUsed / latestMetrics.length) * 10) / 10
            : 0,
        activeContainers: failed('projects') ? null : runningDeployments,
        totalDeployments: failed('deployments') ? null : totalDeployments,
        failedDeployments: failed('deployments') ? null : failedDeployments,
      },
    };
    if (unavailable.length === 0) {
      this.overviewCache.set(cacheKey, {
        expiresAt: Date.now() + 5000,
        data: result,
      });
    }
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
    const bucketsAllocatedMb = buckets.reduce((s, b) => s + (b.sizeMb || 0), 0);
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
