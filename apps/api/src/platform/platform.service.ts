import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  BadGatewayException,
  ServiceUnavailableException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
  Inject,
} from '@nestjs/common';
import sharp from 'sharp';
import * as crypto from 'crypto';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import { promises as dnsPromises } from 'dns';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { DatabasesService } from '../databases/databases.service';
import type { DeploymentsService } from '../deployments/deployments.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { redactSecrets } from '../common/util/redact.util';
import { EmailService } from '../common/email/email.service';
import { QualityCheckService } from './quality-check.service';
import { EdgeCacheService } from './edge-cache.service';
import { SecurityScanService } from './security-scan.service';
import {
  GeminiClientError,
  generateAnthropicContent,
  generateGeminiContent,
  sanitizeGeminiModel,
} from './gemini-client.util';

export function evaluateFeatureToggle(
  toggle: {
    id: string;
    enabled: boolean;
    rolloutPercent?: number | null;
    targetEmails?: string[] | null;
  },
  email?: string | null,
): boolean {
  if (!toggle.enabled) return false;
  const cleanEmail = email?.trim().toLowerCase();
  const targets = (toggle.targetEmails || [])
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (cleanEmail && targets.includes(cleanEmail)) return true;
  const pct = Math.min(100, Math.max(0, Number(toggle.rolloutPercent ?? 100)));
  if (pct >= 100) return true;
  if (pct <= 0) return false;
  if (!cleanEmail) return false;
  const digest = crypto
    .createHash('sha256')
    .update(`${toggle.id}:${cleanEmail}`)
    .digest();
  const bucket = digest.readUInt16BE(0) % 100;
  return bucket < pct;
}

type PipelineJobType =
  | 'db_backup'
  | 'app_deploy'
  | 'report_export'
  | 'webhook_dispatch';
type PipelineStepKey =
  | 'dump'
  | 'verify'
  | 'store'
  | 'deploy'
  | 'health'
  | 'export'
  | 'dispatch'
  | 'notify';
type ReportSource =
  | 'projects'
  | 'deployments'
  | 'databases'
  | 'backups'
  | 'audit_logs';
type ReportFormat = 'csv' | 'json' | 'pdf';

export interface PipelineStepRecord {
  [key: string]: any;
  key: PipelineStepKey;
  name: string;
  status: string;
  durationMs: number;
  error?: string;
}

const PIPELINE_JOB_TYPES: PipelineJobType[] = [
  'db_backup',
  'app_deploy',
  'report_export',
  'webhook_dispatch',
];

const PIPELINE_JOB_LABELS: Record<PipelineJobType, string> = {
  db_backup: 'Automated database backup',
  app_deploy: 'App deployment',
  report_export: 'Report export',
  webhook_dispatch: 'Webhook dispatch',
};

const REPORT_SOURCES: ReportSource[] = [
  'projects',
  'deployments',
  'databases',
  'backups',
  'audit_logs',
];

/** Real steps of each pipeline job type. */
const PIPELINE_STEP_CATALOG: Record<PipelineStepKey, { name: string }> = {
  dump: { name: 'Dump database' },
  verify: { name: 'Verify file and save checkpoint' },
  store: { name: 'Upload backup to storage' },
  deploy: { name: 'Pull image or build app' },
  health: { name: 'Run health check' },
  export: { name: 'Compile report file' },
  dispatch: { name: 'Send signed webhook' },
  notify: { name: 'Send alert' },
};

const JOB_DEFAULT_STEP_KEYS: Record<PipelineJobType, PipelineStepKey[]> = {
  db_backup: ['dump', 'verify', 'store'],
  app_deploy: ['deploy', 'health'],
  report_export: ['export', 'verify'],
  webhook_dispatch: ['dispatch'],
};

interface PipelineMeta {
  name: string;
  jobType: PipelineJobType;
  targetId: string;
  targetName: string;
  config: Record<string, any>;
  recipientEmail: string | null;
  webhookUrl: string | null;
  notifyByEmail: boolean;
  requestedBy: string;
  deploymentId: string | null;
  result: any;
}

@Injectable()
export class PlatformService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlatformService.name);
  private computeExpiryTimer: NodeJS.Timeout | null = null;
  constructor(
    private readonly prisma: PrismaService,
    private readonly qualityChecks: QualityCheckService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly securityScan?: SecurityScanService,
    @Optional() private readonly email?: EmailService,
    @Optional() private readonly edgeCache?: EdgeCacheService,
    @Optional() private readonly databases?: DatabasesService,
    @Optional()
    @Inject('DEPLOYMENTS_SERVICE')
    private readonly deployments?: DeploymentsService,
  ) {}

  private async getWorkspaceProjects(userId: string, organizationId?: string) {
    return this.prisma.project.findMany({
      where: workspaceWhere(userId, organizationId),
      select: {
        id: true,
        name: true,
        framework: true,
        branch: true,
        runtimeVersion: true,
        repositoryUrl: true,
        status: true,
        organizationId: true,
        domains: { select: { domain: true, verified: true, sslStatus: true } },
        firewallConfig: { select: { enabled: true, ddosProtection: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private orgWhere(organizationId?: string) {
    return { organizationId: organizationId ?? null };
  }

  private assertWorkspaceRecord<T extends { organizationId?: string | null }>(
    record: T | null,
    organizationId: string | undefined,
    label: string,
  ): T {
    if (
      !record ||
      (record.organizationId ?? null) !== (organizationId ?? null)
    ) {
      throw new NotFoundException(`${label} not found`);
    }
    return record;
  }

  // 1. Quality Checks (CI)
  async listChecks(userId: string, organizationId?: string) {
    const [projects, runs] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.qualityCheckRun.findMany({
        where: this.orgWhere(organizationId),
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);
    return { projects, runs };
  }

  async runCheck(
    userId: string,
    organizationId: string | undefined,
    dto: { projectId: string; checkType: string; branch?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
      include: { owner: { include: { accounts: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');

    const checkType = (dto.checkType || 'TYPECHECK').toUpperCase();
    const branch = dto.branch || project.branch || 'main';
    const result = await this.qualityChecks.run(project, checkType, branch);

    const run = await this.prisma.qualityCheckRun.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        branch,
        checkType,
        status: result.status,
        durationMs: result.durationMs,
        summary: result.summary,
      },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'QUALITY_CHECK_RAN',
      title: `Quality Check (${checkType}): ${result.status}`,
      subtitle: `${project.name} · ${run.branch}`,
    });

    return run;
  }

  // 2. Request Traces
  async listTraces(userId: string, organizationId?: string) {
    const [projects, traces] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.requestTrace.findMany({
        where: this.orgWhere(organizationId),
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
    ]);
    return { projects, traces };
  }

  async recordSampleTrace(
    userId: string,
    organizationId: string | undefined,
    dto: { projectId: string; path?: string; method?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');
    if (!project.containerId) {
      throw new BadRequestException(
        'Project has no running container to trace. Deploy or start the service first.',
      );
    }

    const containerId =
      project.containerId ||
      (Array.isArray(project.containerIds) ? project.containerIds[0] : null);
    if (!containerId) {
      throw new BadRequestException(
        'This project has no running container. Deploy it before you capture a trace.',
      );
    }

    const portResult = await this.docker(['port', containerId], 5000);
    const portMatch = portResult.stdout.match(/:(\d+)\b/);
    const hostPort = portResult.code === 0 && portMatch ? Number(portMatch[1]) : 0;
    if (!hostPort) {
      throw new BadRequestException(
        'The project container is not running. Deploy it before you capture a trace.',
      );
    }

    const method = (dto.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      throw new BadRequestException(
        'Trace capture supports GET and HEAD only, so it cannot change app data.',
      );
    }

    let targetPath = (dto.path || '/').trim() || '/';
    if (!targetPath.startsWith('/')) targetPath = `/${targetPath}`;
    if (targetPath.length > 200) {
      throw new BadRequestException('Path must be 200 characters or less.');
    }

    const probe = await this.probeRunningApp(hostPort, method, targetPath);

    return this.prisma.requestTrace.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        traceId: `tr_${crypto.randomBytes(6).toString('hex')}`,
        method,
        path: targetPath,
        statusCode: probe.statusCode,
        totalMs: probe.totalMs,
        spans: probe.spans,
      },
    });
  }

  private probeRunningApp(
    hostPort: number,
    method: string,
    pathName: string,
  ): Promise<{
    statusCode: number;
    totalMs: number;
    spans: Array<{ name: string; durationMs: number; offsetMs: number }>;
  }> {
    return new Promise((resolve, reject) => {
      const started = performance.now();
      let connectedAt: number | null = null;
      let firstByteAt: number | null = null;
      let settled = false;

      const req = http.request(
        {
          host: '127.0.0.1',
          port: hostPort,
          method,
          path: pathName,
          headers: {
            'User-Agent': 'Semay-Trace-Probe/1.0',
            Accept: '*/*',
          },
          timeout: 10000,
        },
        (res) => {
          firstByteAt = performance.now();
          res.on('data', () => {});
          res.on('end', () => {
            if (settled) return;
            settled = true;
            const endedAt = performance.now();
            const connectMs = Math.max(
              0,
              Math.round((connectedAt ?? started) - started),
            );
            const waitMs = Math.max(
              0,
              Math.round(firstByteAt! - (connectedAt ?? started)),
            );
            const readMs = Math.max(0, Math.round(endedAt - firstByteAt!));
            const totalMs = Math.max(1, connectMs + waitMs + readMs);
            resolve({
              statusCode: res.statusCode || 0,
              totalMs,
              spans: [
                { name: 'TCP Connect', durationMs: connectMs, offsetMs: 0 },
                {
                  name: 'App Processing (TTFB)',
                  durationMs: waitMs,
                  offsetMs: connectMs,
                },
                {
                  name: 'Read Response Body',
                  durationMs: readMs,
                  offsetMs: connectMs + waitMs,
                },
              ],
            });
          });
        },
      );

      req.on('socket', (socket) => {
        if (!socket.connecting) {
          connectedAt = performance.now();
        } else {
          socket.once('connect', () => {
            connectedAt = performance.now();
          });
        }
      });
      req.on('timeout', () => {
        req.destroy(new Error('The app did not answer within 10 seconds.'));
      });
      req.on('error', (err) => {
        if (settled) return;
        settled = true;
        reject(
          new BadGatewayException(
            `The running app did not answer: ${err.message}`,
          ),
        );
      });
      req.end();
    });
  }

  // 3. Edge Cache (real in-memory cache in the edge-cache proxy)
  async getEdgeCacheStats(userId: string, organizationId?: string) {
    if (!this.edgeCache) {
      return {
        cacheHits: 0,
        cacheMisses: 0,
        hitRatioPercent: 0,
        entries: 0,
        cachedBytes: 0,
        bytesServed: 0,
        projects: [],
      };
    }
    return this.edgeCache.getStats(userId, organizationId);
  }

  async purgeEdgeCache(userId: string, organizationId?: string) {
    const result = this.edgeCache
      ? this.edgeCache.purge()
      : { purged: true, entriesPurged: 0, purgedAt: new Date().toISOString() };
    void this.activity?.recordAudit({
      organizationId: organizationId ?? null,
      actorUserId: userId,
      category: 'domain',
      action: 'EDGE_CACHE_PURGED',
      title: 'Purged global Edge Cache',
      subtitle: `${result.entriesPurged} cached static file(s) removed`,
    });
    return result;
  }

  // 4. Feature Toggles (Flags)
  async listToggles(userId: string, organizationId?: string) {
    const [projects, toggles] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.featureToggle.findMany({
        where: this.orgWhere(organizationId),
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { projects, toggles };
  }

  async evaluateToggles(
    userId: string,
    organizationId: string | undefined,
    query: { projectId: string; key?: string; email?: string },
  ) {
    if (!query.projectId) {
      throw new BadRequestException('projectId query parameter is required.');
    }
    const project = await this.prisma.project.findFirst({
      where: { id: query.projectId, ...workspaceWhere(userId, organizationId) },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const toggles = await this.prisma.featureToggle.findMany({
      where: {
        projectId: project.id,
        ...(query.key ? { key: query.key.trim().toLowerCase() } : {}),
      },
      orderBy: { key: 'asc' },
    });

    const flags: Record<string, boolean> = {};
    for (const toggle of toggles) {
      flags[toggle.key] = evaluateFeatureToggle(toggle, query.email);
    }
    return {
      projectId: project.id,
      projectName: project.name,
      email: query.email?.trim().toLowerCase() || null,
      flags,
    };
  }

  async createToggle(
    userId: string,
    organizationId: string | undefined,
    dto: {
      projectId: string;
      key: string;
      description?: string;
      enabled?: boolean;
      rolloutPercent?: number;
      targetEmails?: string[];
    },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    return this.prisma.featureToggle.upsert({
      where: {
        projectId_key: {
          projectId: project.id,
          key: dto.key.trim().toLowerCase().replace(/\s+/g, '-'),
        },
      },
      create: {
        organizationId: project.organizationId,
        projectId: project.id,
        key: dto.key.trim().toLowerCase().replace(/\s+/g, '-'),
        description: dto.description || null,
        enabled: Boolean(dto.enabled),
        rolloutPercent: Math.min(100, Math.max(0, dto.rolloutPercent ?? 100)),
        targetEmails: dto.targetEmails || [],
      },
      update: {
        description: dto.description || undefined,
        enabled: dto.enabled ?? undefined,
        rolloutPercent:
          dto.rolloutPercent !== undefined
            ? Math.min(100, Math.max(0, dto.rolloutPercent))
            : undefined,
        targetEmails: dto.targetEmails ?? undefined,
      },
    });
  }

  async updateToggle(
    id: string,
    dto: {
      description?: string;
      enabled?: boolean;
      rolloutPercent?: number;
      targetEmails?: string[];
    },
    organizationId?: string,
  ) {
    const existing = await this.prisma.featureToggle.findUnique({
      where: { id },
    });
    this.assertWorkspaceRecord(existing, organizationId, 'Feature toggle');

    return this.prisma.featureToggle.update({
      where: { id },
      data: {
        ...(dto.description !== undefined
          ? { description: dto.description.trim() || null }
          : {}),
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.rolloutPercent !== undefined
          ? { rolloutPercent: Math.min(100, Math.max(0, dto.rolloutPercent)) }
          : {}),
        ...(dto.targetEmails !== undefined
          ? {
              targetEmails: dto.targetEmails
                .map((e) => e.trim().toLowerCase())
                .filter(Boolean),
            }
          : {}),
      },
    });
  }

  async deleteToggle(id: string, organizationId?: string) {
    const existing = await this.prisma.featureToggle.findUnique({
      where: { id },
    });
    this.assertWorkspaceRecord(existing, organizationId, 'Feature toggle');

    await this.prisma.featureToggle.delete({ where: { id } });
    return { deleted: true };
  }

  // 5. Semay Copilot (AI Build Investigator)
  async getCopilotData(userId: string, organizationId?: string) {
    const projects = await this.getWorkspaceProjects(userId, organizationId);
    const projectIds = projects.map((p) => p.id);
    const failedDeployments =
      projectIds.length > 0
        ? await this.prisma.deployment.findMany({
            where: {
              projectId: { in: projectIds },
              status: { in: ['ERROR', 'FAILED'] },
            },
            include: {
              project: { select: { id: true, name: true, framework: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 15,
          })
        : [];
    return { failedDeployments };
  }

  private diagnoseLogsHeuristically(logs: string) {
    let rootCause = 'Build command exited with a non-zero status code.';
    let suggestedFix =
      'Inspect the last 20 lines of build logs, verify dependencies in package.json, and redeploy.';

    if (/usePathname|CLIENT_HOOK_DYNAMIC|prerender/i.test(logs)) {
      rootCause =
        'Client hook (e.g. usePathname/useSearchParams) invoked during static prerendering without a Suspense boundary or "use client" guard.';
      suggestedFix =
        'Wrap the client component in <Suspense> or mark the page dynamic (`export const dynamic = "force-dynamic"`).';
    } else if (/EADDRINUSE|port/i.test(logs)) {
      rootCause = 'Application port binding conflict inside the container.';
      suggestedFix =
        'Ensure your start script reads `process.env.PORT` instead of hardcoding a port.';
    } else if (/ENOMEM|OutOfMemory|heap/i.test(logs)) {
      rootCause = 'Node/build process exceeded the container memory limit.';
      suggestedFix =
        'Increase memoryLimitMb in Project Settings or set NODE_OPTIONS="--max-old-space-size=1024".';
    } else if (
      /DATABASE_URL|ECONNREFUSED|password authentication/i.test(logs)
    ) {
      rootCause = 'Database connection failure during build or startup.';
      suggestedFix =
        'Attach your managed database on the Project Storage tab so DATABASE_URL is injected over the private Docker network.';
    } else if (/TS\d{4}|Type error|Cannot find name/i.test(logs)) {
      rootCause = 'TypeScript compilation error detected in source files.';
      suggestedFix =
        'Run `npx tsc --noEmit` locally to resolve the reported type mismatch, then push again.';
    }

    return { rootCause, suggestedFix };
  }

  async diagnoseFailure(
    userId: string,
    organizationId: string | undefined,
    deploymentId: string,
  ) {
    const deployment = await this.prisma.deployment.findFirst({
      where: {
        id: deploymentId,
        project: workspaceWhere(userId, organizationId),
      },
      include: { project: true },
    });
    if (!deployment) throw new NotFoundException('Deployment not found');

    const rawLogs = `${deployment.failureReason || ''}\n${deployment.buildLogs || ''}`;
    const safeLogs = redactSecrets(rawLogs).slice(-6000);

    try {
      const ai = await generateGeminiContent({
        systemInstruction:
          'You are Semay Copilot, a senior cloud deployment debugger. Analyze build/runtime failure logs and return strict JSON with keys "rootCause" (1-2 concise sentences) and "suggestedFix" (concrete actionable steps). Do not include markdown formatting.',
        prompt: [
          `Project: ${deployment.project.name} (${deployment.project.framework})`,
          `Branch: ${deployment.project.branch}`,
          `Build command: ${deployment.project.buildCommand || 'default'}`,
          `Start command: ${deployment.project.startCommand || 'default'}`,
          `Failure reason: ${deployment.failureReason || 'none'}`,
          'Build logs tail:',
          safeLogs || '(empty)',
        ].join('\n'),
        responseMimeType: 'application/json',
        temperature: 0.1,
        maxOutputTokens: 512,
      });

      const cleaned = ai.text
        .replace(/^```json\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      let rootCause = '';
      let suggestedFix = '';
      try {
        const parsed = JSON.parse(cleaned);
        rootCause = String(parsed?.rootCause || '').trim();
        suggestedFix = String(parsed?.suggestedFix || '').trim();
      } catch {
        rootCause = cleaned.slice(0, 400);
        suggestedFix =
          'Review the root cause above, update configuration or code, and trigger a new deployment.';
      }

      if (!rootCause || !suggestedFix) {
        const fallback = this.diagnoseLogsHeuristically(safeLogs);
        rootCause = rootCause || fallback.rootCause;
        suggestedFix = suggestedFix || fallback.suggestedFix;
      }

      return {
        deploymentId: deployment.id,
        projectName: deployment.project.name,
        rootCause,
        suggestedFix,
        provider: ai.provider,
        model: ai.model,
        tokensUsed: ai.tokensUsed,
        latencyMs: ai.latencyMs,
      };
    } catch (err: any) {
      const fallback = this.diagnoseLogsHeuristically(safeLogs);
      return {
        deploymentId: deployment.id,
        projectName: deployment.project.name,
        rootCause: fallback.rootCause,
        suggestedFix: fallback.suggestedFix,
        provider: 'heuristic-fallback',
        model: 'log-pattern-analyzer',
        tokensUsed: 0,
        latencyMs: err instanceof GeminiClientError ? err.latencyMs : 0,
        note:
          err instanceof GeminiClientError
            ? err.message
            : 'Gemini diagnostic unavailable; used log pattern analyzer.',
      };
    }
  }

  // 6. Security Audits & Dependency CVEs
  async listSecurityReports(userId: string, organizationId?: string) {
    const [projects, reports] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.securityAuditReport.findMany({
        where: this.orgWhere(organizationId),
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);
    return { projects, reports };
  }

  async runSecurityScan(
    userId: string,
    organizationId: string | undefined,
    projectId: string,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...workspaceWhere(userId, organizationId) },
      include: {
        domains: true,
        firewallConfig: true,
        owner: { include: { accounts: true } },
        deployments: {
          where: { status: 'READY' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { imageName: true },
        },
      },
    });
    if (!project) throw new NotFoundException('Project not found');

    const findings: Array<{
      scanKind: string;
      severity: string;
      title: string;
      recommendation: string;
    }> = [];

    if (!project.firewallConfig?.enabled) {
      findings.push({
        scanKind: 'CONFIG_AUDIT',
        severity: 'MEDIUM',
        title: 'Edge Firewall is disabled',
        recommendation:
          'Enable DDoS protection and rate limiting on the project Firewall tab.',
      });
    } else {
      findings.push({
        scanKind: 'CONFIG_AUDIT',
        severity: 'PASS',
        title: 'Edge Firewall & Rate Limiting active',
        recommendation: 'No action required.',
      });
    }

    const unverifiedDomains = project.domains.filter((d) => !d.verified);
    if (unverifiedDomains.length > 0) {
      findings.push({
        scanKind: 'CONFIG_AUDIT',
        severity: 'LOW',
        title: `${unverifiedDomains.length} custom domain(s) awaiting DNS/TLS verification`,
        recommendation: 'Complete CNAME/TXT verification on the Domains page.',
      });
    }

    const latestImage = project.deployments?.[0]?.imageName || null;
    if (
      this.securityScan &&
      typeof this.securityScan.scanProjectDependenciesAndImage === 'function'
    ) {
      findings.push(
        ...(await this.securityScan.scanProjectDependenciesAndImage(
          project,
          latestImage,
        )),
      );
    } else {
      findings.push(...(await this.scanNpmDependencies(project)));
    }

    const created = await Promise.all(
      findings.map((f) =>
        this.prisma.securityAuditReport.create({
          data: {
            organizationId: project.organizationId,
            projectId: project.id,
            projectName: project.name,
            ...f,
          },
        }),
      ),
    );

    return created;
  }

  private parseGithubRepo(
    url?: string | null,
  ): { owner: string; repo: string } | null {
    const match = (url || '').match(/github\.com[/:]([^/]+)\/([^/#?]+)/i);
    if (!match) return null;
    return { owner: match[1], repo: match[2].replace(/\.git$/i, '') };
  }

  private normalizeNpmVersion(range: string): string | null {
    const match = String(range || '').match(/(\d+)\.(\d+)\.(\d+)/);
    if (!match) return null;
    return `${match[1]}.${match[2]}.${match[3]}`;
  }

  private async fetchProjectDependencies(
    project: any,
  ): Promise<Record<string, string> | null> {
    const repo = this.parseGithubRepo(project.repositoryUrl);
    if (!repo) return null;
    const branches = Array.from(
      new Set([project.branch || 'main', 'main', 'master']),
    );
    for (const branch of branches) {
      try {
        const res = await fetch(
          `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${encodeURIComponent(branch)}/package.json`,
          {
            signal: AbortSignal.timeout(8000),
            headers: { 'User-Agent': 'Semay-Security-Scan' },
          },
        );
        if (!res.ok) continue;
        const parsed = (await res.json()) as any;
        if (!parsed || typeof parsed !== 'object') continue;
        const merged: Record<string, string> = {};
        for (const field of ['dependencies', 'optionalDependencies']) {
          const block = parsed[field];
          if (block && typeof block === 'object') {
            for (const [name, version] of Object.entries(block)) {
              if (typeof version === 'string') merged[name] = version;
            }
          }
        }
        return merged;
      } catch {
        continue;
      }
    }
    return null;
  }

  private async scanNpmDependencies(project: any): Promise<
    Array<{
      scanKind: string;
      severity: string;
      title: string;
      recommendation: string;
    }>
  > {
    const deps = await this.fetchProjectDependencies(project);
    if (!deps) {
      return [
        {
          scanKind: 'CVE_SCAN',
          severity: 'LOW',
          title: 'Dependency CVE scan skipped: package.json not readable',
          recommendation:
            'Use a public GitHub repository that has a package.json in the project branch, or run `npm audit` locally. No CVE result is claimed for this project.',
        },
      ];
    }

    const packages: Array<{ name: string; version: string }> = [];
    for (const [name, range] of Object.entries(deps)) {
      const version = this.normalizeNpmVersion(range);
      if (version) packages.push({ name, version });
      if (packages.length >= 200) break;
    }
    if (packages.length === 0) {
      return [
        {
          scanKind: 'CVE_SCAN',
          severity: 'PASS',
          title:
            'Dependency CVE scan: no runtime npm packages with pinned versions to check',
          recommendation: 'No action required.',
        },
      ];
    }

    let results: any[];
    try {
      const res = await fetch('https://api.osv.dev/v1/querybatch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Semay-Security-Scan',
        },
        body: JSON.stringify({
          queries: packages.map((pkg) => ({
            package: { ecosystem: 'npm', name: pkg.name },
            version: pkg.version,
          })),
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`OSV returned HTTP ${res.status}`);
      const data = (await res.json()) as any;
      results = Array.isArray(data?.results) ? data.results : [];
    } catch (err: any) {
      return [
        {
          scanKind: 'CVE_SCAN',
          severity: 'LOW',
          title:
            'Dependency CVE scan could not reach the OSV advisory service',
          recommendation: `Try the scan again later. (${err?.message || 'network error'})`,
        },
      ];
    }

    const vulnerable: Array<{
      name: string;
      version: string;
      ids: string[];
    }> = [];
    const allIds = new Set<string>();
    results.forEach((result, index) => {
      const ids: string[] = Array.isArray(result?.vulns)
        ? result.vulns
            .map((vuln: any) => vuln?.id)
            .filter((id: any): id is string => typeof id === 'string' && id.length > 0)
        : [];
      if (ids.length > 0 && packages[index]) {
        vulnerable.push({ ...packages[index], ids });
        ids.forEach((id) => allIds.add(id));
      }
    });

    if (vulnerable.length === 0) {
      return [
        {
          scanKind: 'CVE_SCAN',
          severity: 'PASS',
          title: `Dependency CVE scan: no known vulnerabilities in ${packages.length} npm package(s)`,
          recommendation:
            'No action required. The OSV advisory database has no entry for these dependency versions.',
        },
      ];
    }

    const details = new Map<string, { summary: string; severity: string }>();
    await Promise.all(
      Array.from(allIds)
        .slice(0, 30)
        .map(async (id) => {
          try {
            const res = await fetch(
              `https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`,
              {
                signal: AbortSignal.timeout(8000),
                headers: { 'User-Agent': 'Semay-Security-Scan' },
              },
            );
            if (!res.ok) return;
            const detail = (await res.json()) as any;
            const rawSev = String(
              detail?.database_specific?.severity || '',
            ).toUpperCase();
            const severity =
              rawSev === 'CRITICAL' || rawSev === 'HIGH'
                ? 'HIGH'
                : rawSev === 'LOW'
                  ? 'LOW'
                  : 'MEDIUM';
            details.set(id, {
              summary: String(detail?.summary || '').slice(0, 220),
              severity,
            });
          } catch {}
        }),
    );

    const rank: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 };
    return vulnerable.map(({ name, version, ids }) => {
      const severity = ids.reduce((best, id) => {
        const current = details.get(id)?.severity || 'MEDIUM';
        return rank[current] > rank[best] ? current : best;
      }, 'MEDIUM');
      const top = ids
        .slice(0, 3)
        .map((id) => {
          const summary = details.get(id)?.summary;
          return summary ? `${id} (${summary})` : id;
        })
        .join('; ');
      const more = ids.length > 3 ? ` and ${ids.length - 3} more` : '';
      return {
        scanKind: 'CVE_SCAN',
        severity,
        title: `${name}@${version}: ${ids.length} known vulnerability(ies)`,
        recommendation: `Upgrade ${name} to a fixed version. Advisories: ${top}${more}. Run npm audit fix locally, then redeploy.`,
      };
    });
  }

  // 7. Model Router (AI Gateway)
  // Price table: USD for 1 million tokens (input, output). Edit here if prices change.
  private readonly routerProviders = [
    {
      id: 'google-gemini',
      label: 'Google Gemini',
      keyEnv: ['GEMINI_API_KEY', 'GOOGLE_AI_API_KEY'],
      modelEnv: 'GEMINI_MODEL',
      defaultModel: 'gemini-2.5-flash',
      inputPerMillion: 0.3,
      outputPerMillion: 2.5,
    },
    {
      id: 'anthropic-claude',
      label: 'Anthropic Claude',
      keyEnv: ['ANTHROPIC_API_KEY'],
      modelEnv: 'ANTHROPIC_MODEL',
      defaultModel: 'claude-3-5-haiku-latest',
      inputPerMillion: 0.8,
      outputPerMillion: 4,
    },
    {
      id: 'openai',
      label: 'OpenAI',
      keyEnv: ['OPENAI_API_KEY'],
      modelEnv: 'OPENAI_MODEL',
      defaultModel: 'gpt-4o-mini',
      inputPerMillion: 0.15,
      outputPerMillion: 0.6,
    },
  ];

  private routerKey(cfg: { keyEnv: string[] }): string | undefined {
    return cfg.keyEnv
      .map((k) => process.env[k]?.trim())
      .find((v): v is string => Boolean(v));
  }

  private routerProviderState() {
    return this.routerProviders.map((p) => ({
      id: p.id,
      label: p.label,
      configured: Boolean(this.routerKey(p)),
      model: process.env[p.modelEnv]?.trim() || p.defaultModel,
      keyEnv: p.keyEnv[0],
    }));
  }

  /** Providers in the order the router tries them. Only providers with a key. */
  private routerOrder(primaryOverride?: string): string[] {
    const ready = this.routerProviderState()
      .filter((p) => p.configured)
      .map((p) => p.id);
    const primaryPref =
      (primaryOverride && ready.includes(primaryOverride) && primaryOverride) ||
      process.env.MODEL_ROUTER_PRIMARY?.trim() ||
      'google-gemini';
    const fallbackPref =
      process.env.MODEL_ROUTER_FALLBACK?.trim() || 'anthropic-claude';
    const order: string[] = [];
    if (ready.includes(primaryPref)) order.push(primaryPref);
    if (ready.includes(fallbackPref) && !order.includes(fallbackPref)) {
      order.push(fallbackPref);
    }
    for (const id of ready) {
      if (!order.includes(id)) order.push(id);
    }
    return order;
  }

  private async callRouterProvider(
    providerId: string,
    model: string,
    prompt: string,
  ): Promise<{
    text: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
  }> {
    const cfg = this.routerProviders.find((p) => p.id === providerId);
    if (!cfg) throw new Error(`Unknown AI provider '${providerId}'`);
    const apiKey = this.routerKey(cfg);
    if (!apiKey) {
      throw new Error(
        `${cfg.label} is not set up. Add ${cfg.keyEnv[0]} to apps/api/.env`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      if (cfg.id === 'google-gemini') {
        const geminiBase = (
          process.env.GEMINI_BASE_URL?.trim() ||
          'https://generativelanguage.googleapis.com'
        ).replace(/\/+$/, '');
        const res = await fetch(
          `${geminiBase}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-goog-api-key': apiKey,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              generationConfig: { maxOutputTokens: 512, temperature: 0.4 },
            }),
            signal: controller.signal,
          },
        );
        const data: any = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            data?.error?.message || `Gemini answered HTTP ${res.status}`,
          );
        }
        const text = (data?.candidates?.[0]?.content?.parts || [])
          .map((p: any) => p?.text || '')
          .join('')
          .trim();
        if (!text) throw new Error('Gemini returned an empty answer');
        const u = data?.usageMetadata || {};
        return {
          text,
          model,
          inputTokens: Number(u.promptTokenCount) || 0,
          outputTokens: Number(u.candidatesTokenCount) || 0,
        };
      }
      if (cfg.id === 'anthropic-claude') {
        const claudeBase = (
          process.env.ANTHROPIC_BASE_URL?.trim() || 'https://api.anthropic.com'
        ).replace(/\/+$/, '');
        const res = await fetch(`${claudeBase}/v1/messages`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 512,
            temperature: 0.4,
            messages: [{ role: 'user', content: prompt }],
          }),
          signal: controller.signal,
        });
        const data: any = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            data?.error?.message || `Claude answered HTTP ${res.status}`,
          );
        }
        const text = (data?.content || [])
          .filter((c: any) => c?.type === 'text')
          .map((c: any) => c.text)
          .join('')
          .trim();
        if (!text) throw new Error('Claude returned an empty answer');
        const u = data?.usage || {};
        return {
          text,
          model: data?.model || model,
          inputTokens: Number(u.input_tokens) || 0,
          outputTokens: Number(u.output_tokens) || 0,
        };
      }
      // OpenAI-compatible API
      const base = (
        process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1'
      ).replace(/\/+$/, '');
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          max_tokens: 512,
          temperature: 0.4,
          messages: [{ role: 'user', content: prompt }],
        }),
        signal: controller.signal,
      });
      const data: any = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(
          data?.error?.message || `OpenAI answered HTTP ${res.status}`,
        );
      }
      const text = String(data?.choices?.[0]?.message?.content || '').trim();
      if (!text) throw new Error('OpenAI returned an empty answer');
      const u = data?.usage || {};
      return {
        text,
        model: data?.model || model,
        inputTokens: Number(u.prompt_tokens) || 0,
        outputTokens: Number(u.completion_tokens) || 0,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async listModelRouter(organizationId?: string) {
    const logs = await this.prisma.modelRouterLog.findMany({
      where: this.orgWhere(organizationId),
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    const order = this.routerOrder();
    return {
      logs,
      providers: this.routerProviderState(),
      routing: { primary: order[0] || null, fallback: order[1] || null },
    };
  }

  async testModelRouter(
    organizationId: string | undefined,
    dto: {
      prompt?: string;
      provider?: string;
      model?: string;
      simulateFallback?: boolean;
      forceFailPrimary?: boolean;
    },
  ) {
    const prompt =
      (dto.prompt || '').trim() ||
      'Write one short sentence about why the sky is blue.';
    const forceFail = Boolean(dto.simulateFallback || dto.forceFailPrimary);
    const order = this.routerOrder(dto.provider);
    if (order.length === 0) {
      const requestedProvider = (dto.provider || '').trim().toLowerCase();
      const provider =
        requestedProvider ||
        ((dto.model || '').trim().toLowerCase().startsWith('claude-')
          ? 'anthropic-claude'
          : 'google-gemini');
      const model =
        (dto.model || '').trim() ||
        (provider === 'anthropic-claude'
          ? 'claude-3-5-sonnet-latest'
          : 'gemini-2.5-flash');
      await this.prisma.modelRouterLog.create({
        data: {
          organizationId: organizationId ?? null,
          provider,
          model,
          fallbackUsed: false,
          tokensUsed: 0,
          latencyMs: 0,
          costUsd: 0,
          status: 'MISSING_API_KEY',
        },
      });
      throw new ServiceUnavailableException(
        'No AI provider is set up. Add GEMINI_API_KEY, ANTHROPIC_API_KEY or OPENAI_API_KEY to apps/api/.env, then restart the API.',
      );
    }
    if (forceFail && order.length < 2) {
      throw new BadRequestException(
        'Failover needs two AI providers. Add a second key to apps/api/.env: ANTHROPIC_API_KEY or OPENAI_API_KEY.',
      );
    }

    const plan: Array<{ id: string; forceFail: boolean }> = forceFail
      ? [
          { id: order[0], forceFail: true },
          { id: order[1], forceFail: false },
        ]
      : order.map((id) => ({ id, forceFail: false }));

    const attempts: Array<{ provider: string; model: string; error: string }> = [];

    for (const step of plan) {
      const cfg = this.routerProviders.find((p) => p.id === step.id)!;
      const model =
        step.id === order[0] && dto.model?.trim()
          ? dto.model.trim()
          : process.env[cfg.modelEnv]?.trim() || cfg.defaultModel;
      const started = Date.now();
      try {
        if (step.forceFail) {
          throw new Error(
            'Failover test: the main provider was marked as failed on purpose',
          );
        }
        const result = await this.callRouterProvider(step.id, model, prompt);
        const latencyMs = Date.now() - started;
        const tokensUsed = result.inputTokens + result.outputTokens;
        const rawCost =
          (result.inputTokens * cfg.inputPerMillion +
            result.outputTokens * cfg.outputPerMillion) /
          1_000_000;
        const costUsd = Math.round(rawCost * 1_000_000) / 1_000_000;
        const fallbackUsed = step.id !== order[0];
        const log = await this.prisma.modelRouterLog.create({
          data: {
            organizationId: organizationId ?? null,
            provider: step.id,
            model: result.model,
            fallbackUsed,
            tokensUsed,
            latencyMs,
            costUsd,
            status: '200 OK',
          },
        });
        return {
          log,
          status: '200 OK',
          provider: step.id,
          model: result.model,
          fallbackUsed,
          tokensUsed,
          latencyMs,
          costUsd,
          outputText: result.text,
          reply: {
            text: result.text,
            provider: step.id,
            model: result.model,
            fallbackUsed,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            tokensUsed,
            latencyMs,
            costUsd,
          },
          attempts,
        };
      } catch (err: any) {
        const reason =
          err?.name === 'AbortError'
            ? 'Timed out after 30 seconds'
            : err?.message || 'Unknown error';
        attempts.push({ provider: step.id, model, error: reason });
      }
    }

    throw new BadGatewayException(
      `All AI providers failed: ${attempts
        .map((a) => `${a.provider}: ${a.error}`)
        .join(' | ')}`,
    );
  }

  // 8. Compute: Cloud Pods, Persistent Volumes, Background Workers
  private readonly computeRoot = path.resolve(process.cwd(), 'data', 'compute');

  private ensureComputeRoot() {
    try {
      fs.mkdirSync(this.computeRoot, { recursive: true });
    } catch {}
  }

  private docker(
    args: string[],
    timeoutMs = 120000,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn('docker', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      const appendOut = (c: Buffer) => {
        stdout += c.toString();
        if (stdout.length > 50000) stdout = stdout.slice(-50000);
      };
      const appendErr = (c: Buffer) => {
        stderr += c.toString();
        if (stderr.length > 50000) stderr = stderr.slice(-50000);
      };
      child.stdout?.on('data', appendOut);
      child.stderr?.on('data', appendErr);
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
        resolve({ code: 124, stdout, stderr: stderr || 'docker timed out' });
      }, timeoutMs);
      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: 127, stdout, stderr: err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });
  }

  private isProcessAlive(pid: number | null | undefined): boolean {
    if (!pid) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  private async removeContainer(nameOrId: string) {
    await this.docker(['rm', '-f', nameOrId], 15000).catch(() => {});
  }

  async listCompute(userId: string, organizationId?: string) {
    const scope = this.orgWhere(organizationId);
    const [projects, rawPods, rawVolumes, rawWorkers] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.cloudPod.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.persistentVolume.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.backgroundWorker.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const now = Date.now();
    const pods = [];
    for (const pod of rawPods) {
      if (
        pod.status === 'RUNNING' &&
        new Date(pod.expiresAt).getTime() <= now
      ) {
        if (pod.containerId) await this.removeContainer(pod.containerId);
        else await this.removeContainer(`semay-pod-${pod.id}`);
        await this.prisma.persistentVolume
          .updateMany({
            where: { attachedTo: `pod:${pod.id}` },
            data: { attachedTo: null },
          })
          .catch(() => {});
        const updated = await this.prisma.cloudPod
          .update({ where: { id: pod.id }, data: { status: 'EXPIRED' } })
          .catch(() => pod);
        pods.push(updated);
        continue;
      }
      if (pod.status === 'RUNNING' && pod.containerId) {
        const inspect = await this.docker(
          ['inspect', '-f', '{{.State.Running}}', pod.containerId],
          5000,
        );
        if (inspect.code !== 0 || inspect.stdout.trim() !== 'true') {
          const updated = await this.prisma.cloudPod
            .update({ where: { id: pod.id }, data: { status: 'STOPPED' } })
            .catch(() => pod);
          pods.push(updated);
          continue;
        }
      }
      pods.push(pod);
    }

    const workers = [];
    for (const worker of rawWorkers) {
      if (worker.status === 'RUNNING') {
        let alive = false;
        const containerInspect = await this.docker(
          ['inspect', '-f', '{{.State.Running}}', `semay-worker-${worker.id}`],
          5000,
        );
        if (containerInspect.code === 0) {
          alive = containerInspect.stdout.trim() === 'true';
        } else if (worker.pid) {
          alive = this.isProcessAlive(worker.pid);
        }
        if (!alive) {
          const updated = await this.prisma.backgroundWorker
            .update({ where: { id: worker.id }, data: { status: 'STOPPED' } })
            .catch(() => worker);
          workers.push(updated);
          continue;
        }
      }
      workers.push(worker);
    }

    const volumes = await Promise.all(
      rawVolumes.map(async (volume) => {
        const hostPath = this.resolveVolumePath(volume);
        const usage = await this.measureDir(hostPath);
        return {
          ...volume,
          hostPath,
          exists: fs.existsSync(hostPath),
          ...usage,
        };
      }),
    );

    return { projects, pods, volumes, workers };
  }

  private resolveVolumePath(volume: { id: string; hostPath?: string | null }) {
    const root = path.resolve(this.computeRoot, 'volumes');
    const hostPath = path.resolve(
      volume.hostPath || path.join(root, volume.id),
    );
    if (hostPath !== root && !hostPath.startsWith(root + path.sep)) {
      throw new BadRequestException(
        'Volume path is outside the compute storage folder.',
      );
    }
    return hostPath;
  }

  private async measureDir(root: string, maxEntries = 5000) {
    let bytes = 0;
    let fileCount = 0;
    let truncated = false;
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (truncated || depth > 4) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (fileCount >= maxEntries) {
          truncated = true;
          return;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full, depth + 1);
        } else if (entry.isFile()) {
          try {
            const stat = await fs.promises.stat(full);
            bytes += stat.size;
            fileCount += 1;
          } catch {}
        }
      }
    };
    await walk(root, 0);
    return { usageBytes: bytes, fileCount, truncated };
  }

  async listVolumeFiles(id: string, organizationId?: string) {
    const volume = this.assertWorkspaceRecord(
      await this.prisma.persistentVolume.findUnique({ where: { id } }),
      organizationId,
      'Persistent volume',
    );
    const hostPath = this.resolveVolumePath(volume);
    if (!fs.existsSync(hostPath)) {
      return { path: hostPath, exists: false, files: [] as any[] };
    }
    const files: Array<{
      path: string;
      size: number;
      isDir: boolean;
      modifiedAt: string;
    }> = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 3 || files.length >= 200) return;
      let entries: fs.Dirent[] = [];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (files.length >= 200) return;
        const full = path.join(dir, entry.name);
        let size = 0;
        let modifiedAt = '';
        try {
          const stat = await fs.promises.stat(full);
          size = stat.isDirectory() ? 0 : stat.size;
          modifiedAt = stat.mtime.toISOString();
        } catch {}
        files.push({
          path: path.relative(hostPath, full).replace(/\\/g, '/'),
          size,
          isDir: entry.isDirectory(),
          modifiedAt,
        });
        if (entry.isDirectory()) await walk(full, depth + 1);
      }
    };
    await walk(hostPath, 0);
    const usage = await this.measureDir(hostPath);
    return {
      path: hostPath,
      exists: true,
      files,
      ...usage,
    };
  }

  private podContainerName(pod: { id: string; containerId?: string | null }) {
    return pod.containerId || `semay-pod-${pod.id}`;
  }

  async getPodLogs(id: string, organizationId?: string) {
    const pod = this.assertWorkspaceRecord(
      await this.prisma.cloudPod.findUnique({ where: { id } }),
      organizationId,
      'Cloud pod',
    );
    if (pod.status !== 'RUNNING') {
      throw new BadRequestException(
        `This pod is ${pod.status.toLowerCase()}. Logs are available while it runs.`,
      );
    }
    const res = await this.docker(
      ['logs', '--tail', '200', this.podContainerName(pod)],
      15000,
    );
    const logs = `${res.stdout}${res.stderr}`.trim();
    if (res.code !== 0 && !logs) {
      throw new BadRequestException('The pod container is not available.');
    }
    return { logs: logs || 'The pod is running. No output yet.' };
  }

  async execInPod(id: string, command: string, organizationId?: string) {
    const pod = this.assertWorkspaceRecord(
      await this.prisma.cloudPod.findUnique({ where: { id } }),
      organizationId,
      'Cloud pod',
    );
    if (pod.status !== 'RUNNING') {
      throw new BadRequestException(
        'This pod is not running. Start a new pod to run commands.',
      );
    }
    if (new Date(pod.expiresAt).getTime() <= Date.now()) {
      throw new BadRequestException('This pod has expired.');
    }
    const cmd = (command || '').trim();
    if (!cmd) throw new BadRequestException('Command is required.');
    const res = await this.docker(
      ['exec', '-u', '1000:1000', this.podContainerName(pod), 'sh', '-c', cmd],
      20000,
    );
    const output = `${res.stdout}${res.stderr}`.trim();
    return {
      command: cmd,
      exitCode: res.code,
      output: output || '(no output)',
    };
  }

  async extendPod(id: string, minutes: number, organizationId?: string) {
    const pod = this.assertWorkspaceRecord(
      await this.prisma.cloudPod.findUnique({ where: { id } }),
      organizationId,
      'Cloud pod',
    );
    if (pod.status !== 'RUNNING') {
      throw new BadRequestException('Only running pods can be extended.');
    }
    const add = Math.min(Math.max(Math.round(minutes || 0), 1), 1440);
    const base = Math.max(Date.now(), new Date(pod.expiresAt).getTime());
    const updated = await this.prisma.cloudPod.update({
      where: { id },
      data: { expiresAt: new Date(base + add * 60_000) },
    });
    return updated;
  }

  async getWorkerLogs(id: string, organizationId?: string) {
    const worker = this.assertWorkspaceRecord(
      await this.prisma.backgroundWorker.findUnique({ where: { id } }),
      organizationId,
      'Background worker',
    );
    const res = await this.docker(
      ['logs', '--tail', '200', `semay-worker-${worker.id}`],
      15000,
    );
    const logs = `${res.stdout}${res.stderr}`.trim();
    if (res.code !== 0 && !logs) {
      throw new BadRequestException(
        'Worker container not found. Delete this worker and start a new one.',
      );
    }
    return { logs: logs || 'The worker is running. No output yet.' };
  }

  async restartWorker(id: string, organizationId?: string) {
    const worker = this.assertWorkspaceRecord(
      await this.prisma.backgroundWorker.findUnique({ where: { id } }),
      organizationId,
      'Background worker',
    );
    const maxRestarts = Number(process.env.WORKER_MAX_RESTARTS || 5);
    const limit = Number.isFinite(maxRestarts) && maxRestarts >= 1 ? maxRestarts : 5;
    if ((worker.restarts || 0) >= limit) {
      throw new BadRequestException(
        `This worker has reached the restart limit (${limit}). Delete it and start a new one.`,
      );
    }
    const res = await this.docker(
      ['restart', `semay-worker-${worker.id}`],
      30000,
    );
    if (res.code !== 0) {
      throw new BadRequestException(
        'Worker container not found. Delete this worker and start a new one.',
      );
    }
    return this.prisma.backgroundWorker.update({
      where: { id },
      data: { status: 'RUNNING', restarts: (worker.restarts || 0) + 1 },
    });
  }

  private normalizeSafeMountPath(raw?: string): string {
    const input = (raw || '/data').trim();
    const normalized = path.posix.normalize(input);
    if (
      !normalized.startsWith('/') ||
      normalized === '/' ||
      normalized.includes('..') ||
      normalized.includes(':') ||
      /[\s"'`$\\]/.test(normalized)
    ) {
      throw new BadRequestException(
        'Invalid mountPath. Use an absolute container path like /data or /app/uploads.',
      );
    }
    const forbiddenExact = ['/usr', '/var'];
    const forbiddenPrefixes = [
      '/etc',
      '/proc',
      '/sys',
      '/dev',
      '/var/run',
      '/boot',
      '/root',
      '/bin',
      '/sbin',
      '/lib',
      '/lib64',
    ];
    if (
      forbiddenExact.includes(normalized) ||
      forbiddenPrefixes.some(
        (prefix) =>
          normalized === prefix || normalized.startsWith(prefix + '/'),
      )
    ) {
      throw new BadRequestException(
        `mountPath '${normalized}' targets a protected system directory.`,
      );
    }
    return normalized;
  }

  private detectWorkerRuntime(workspaceDir: string): string {
    const fs = require('fs');
    const path = require('path');
    try {
      const pkgPath = path.join(workspaceDir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const node = String(pkg?.engines?.node || '').trim();
        const m = node.match(/(\d+)/);
        if (m) return `node ${m[1]}`;
        return 'node';
      }
    } catch {}
    try {
      const fs2 = require('fs');
      if (fs2.existsSync(path.join(workspaceDir, 'requirements.txt'))) {
        return 'python';
      }
      if (fs2.existsSync(path.join(workspaceDir, 'pom.xml'))) {
        return 'java';
      }
      if (fs2.existsSync(path.join(workspaceDir, 'go.mod'))) {
        return 'go';
      }
    } catch {}
    return '';
  }

  private resolveWorkerImage(runtimeVersion?: string | null): string {
    const raw = (runtimeVersion || '').trim();
    if (!raw || !/^[a-z0-9][a-z0-9._:/-]{0,100}$/i.test(raw)) {
      return 'node:20-alpine';
    }
    const lower = raw.toLowerCase();
    const [repoPart, tagPart] = lower.split(':');
    const tag = tagPart || '';

    if (repoPart === 'python') {
      return tag
        ? tag.includes('alpine') || tag.includes('slim')
          ? raw
          : `python:${tag}-slim`
        : 'python:3.12-slim';
    }
    if (repoPart === 'php') {
      return tag
        ? tag.includes('alpine') || tag.includes('cli')
          ? raw
          : `php:${tag}-cli-alpine`
        : 'php:8.3-cli-alpine';
    }
    if (repoPart === 'java') {
      const jdkVer = tag || '21';
      return `eclipse-temurin:${jdkVer.replace(/-jdk|-jre|-alpine/g, '')}-jre-alpine`;
    }
    if (repoPart === 'dotnet') {
      const netVer = (tag || '8.0').replace(/-alpine/g, '');
      return `mcr.microsoft.com/dotnet/aspnet:${netVer}-alpine`;
    }
    if (repoPart === 'go' || repoPart === 'golang') {
      const goVer = tag || '1.23';
      return `golang:${goVer.replace(/-alpine/g, '')}-alpine`;
    }
    if (repoPart === 'node') {
      return tag
        ? tag.includes('-')
          ? raw
          : `node:${tag}-alpine`
        : 'node:20-alpine';
    }
    return raw;
  }

  private ensureVolumeHostPath(vol: { id: string; hostPath?: string | null }) {
    const hostPath =
      vol.hostPath || path.resolve(this.computeRoot, 'volumes', vol.id);
    fs.mkdirSync(hostPath, { recursive: true });
    return hostPath;
  }

  private buildVolumeFlags(
    volumes: Array<{ id: string; hostPath?: string | null; mountPath: string }>,
  ): string[] {
    const flags: string[] = [];
    for (const vol of volumes) {
      const hostPath = this.ensureVolumeHostPath(vol).replace(/\\/g, '/');
      const mountPath = this.normalizeSafeMountPath(vol.mountPath);
      flags.push('-v', `${hostPath}:${mountPath}`);
    }
    return flags;
  }

  private async prepareAttachableVolume(
    volumeId: string,
    organizationId: string | undefined,
    overrideMountPath?: string,
  ) {
    const volume = this.assertWorkspaceRecord(
      await this.prisma.persistentVolume.findUnique({
        where: { id: volumeId },
      }),
      organizationId,
      'Persistent volume',
    );
    if (volume.attachedTo) {
      throw new BadRequestException(
        `Volume '${volume.name}' is already attached to ${volume.attachedTo}. Detach it first.`,
      );
    }
    const mountPath = this.normalizeSafeMountPath(
      overrideMountPath || volume.mountPath,
    );
    const hostPath = this.ensureVolumeHostPath(volume);
    return { volume, mountPath, hostPath };
  }

  private async launchPodContainer(
    pod: {
      id: string;
      cpuLimit: number;
      memoryMb: number;
      runtime: string;
    },
    volumeFlags: string[],
  ): Promise<string> {
    const containerName = `semay-pod-${pod.id}`;
    const run = await this.docker(
      [
        'run',
        '-d',
        '--name',
        containerName,
        '--cpus',
        String(pod.cpuLimit),
        '--memory',
        `${pod.memoryMb}m`,
        '--memory-swap',
        `${pod.memoryMb}m`,
        '--pids-limit',
        '128',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        ...volumeFlags,
        pod.runtime,
        'sh',
        '-c',
        'tail -f /dev/null',
      ],
      120000,
    );
    if (run.code !== 0) {
      throw new Error(
        (run.stderr || run.stdout || `docker exited ${run.code}`).trim(),
      );
    }
    return run.stdout.trim() || containerName;
  }

  private validateWorkerCommand(command: string, workspaceDir: string): void {
    const fs = require('fs');
    const path = require('path');
    const trimmed = command.trim();
    const lower = trimmed.toLowerCase();
    // Package managers handle their own entry points.
    if (
      lower.startsWith('npm ') ||
      lower.startsWith('yarn ') ||
      lower.startsWith('pnpm ') ||
      lower === 'npm start' ||
      lower === 'yarn start' ||
      lower === 'pnpm start'
    ) {
      return;
    }
    const runtimes = new Set([
      'node',
      'python',
      'python3',
      'ts-node',
      'tsx',
      'bun',
      'deno',
    ]);
    const tokens = trimmed.split(/\s+/);
    let runtimeIndex = -1;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i].replace(/^['"]|['"]$/g, '');
      if (runtimes.has(t)) {
        runtimeIndex = i;
        break;
      }
    }
    if (runtimeIndex < 0) return;
    // deno run <file>
    let fileIndex = runtimeIndex + 1;
    if (tokens[runtimeIndex].toLowerCase() === 'deno' && tokens[fileIndex]?.toLowerCase() === 'run') {
      fileIndex += 1;
    }
    // skip flags
    while (fileIndex < tokens.length && tokens[fileIndex].startsWith('-')) {
      fileIndex += 1;
      // skip flag value for flags that take a value (best effort)
    }
    if (fileIndex >= tokens.length) return;
    const fileArg = tokens[fileIndex].replace(/^['"]|['"]$/g, '');
    if (!fileArg || fileArg.startsWith('-')) return;
    // Only validate file-like args.
    if (!/\.(js|ts|py|mjs|cjs|jsx|tsx)$/.test(fileArg) && !fileArg.includes('.')) {
      // could be a module name; skip
      return;
    }
    const fullPath = path.resolve(workspaceDir, fileArg);
    if (!fullPath.startsWith(workspaceDir + path.sep) && fullPath !== workspaceDir) {
      // path traversal attempt; block
      throw new BadRequestException('Invalid command path.');
    }
    if (fs.existsSync(fullPath)) return;
    // Build helpful error.
    let listing = '';
    try {
      listing = fs
        .readdirSync(workspaceDir)
        .slice(0, 30)
        .join(', ');
    } catch {
      listing = '';
    }
    let mainHint = '';
    try {
      const pkgPath = path.join(workspaceDir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg.main) mainHint = ` package.json "main" is "${pkg.main}".`;
        if (pkg.scripts && pkg.scripts.start) {
          mainHint += ` Try "npm start" (runs: ${pkg.scripts.start}).`;
        }
      }
    } catch {
      // ignore
    }
    throw new BadRequestException(
      `File "${fileArg}" was not found in the project folder /app.${mainHint} ` +
        (listing ? `Files here: ${listing}.` : ''),
    );
  }

  private async launchWorkerContainer(
    worker: { id: string; command: string },
    runtimeImage: string,
    volumeFlags: string[],
    workspaceDir: string | null,
  ): Promise<void> {
    const containerName = `semay-worker-${worker.id}`;
    const run = await this.docker(
      [
        'run',
        '-d',
        '--name',
        containerName,
        '--cpus',
        '0.5',
        '--memory',
        '512m',
        '--memory-swap',
        '512m',
        '--pids-limit',
        '128',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        '--restart',
        'unless-stopped',
        ...(workspaceDir
          ? ['-v', `${workspaceDir.replace(/\\/g, '/')}:/app`, '-w', '/app']
          : []),
        ...volumeFlags,
        runtimeImage,
        'sh',
        '-c',
        worker.command,
      ],
      120000,
    );
    if (run.code !== 0) {
      throw new Error(
        (run.stderr || run.stdout || `docker exited ${run.code}`).trim(),
      );
    }
  }

  private async assertComputeQuota(
    organizationId: string | undefined,
    kind: 'pod' | 'worker' | 'volume',
    extraVolumeGb = 0,
  ) {
    const scope = this.orgWhere(organizationId);
    if (kind === 'pod') {
      const max = Number(process.env.COMPUTE_MAX_PODS || 3);
      const limit = Number.isFinite(max) && max >= 1 ? max : 3;
      const count = await this.prisma.cloudPod.count({
        where: { ...scope, status: { in: ['RUNNING', 'STARTING'] } },
      });
      if (count >= limit) {
        throw new BadRequestException(
          `Pod limit reached (${limit}). Delete an old pod before starting a new one.`,
        );
      }
    } else if (kind === 'worker') {
      const max = Number(process.env.COMPUTE_MAX_WORKERS || 3);
      const limit = Number.isFinite(max) && max >= 1 ? max : 3;
      const count = await this.prisma.backgroundWorker.count({
        where: { ...scope, status: { in: ['RUNNING', 'STARTING'] } },
      });
      if (count >= limit) {
        throw new BadRequestException(
          `Worker limit reached (${limit}). Delete an old worker before starting a new one.`,
        );
      }
    } else {
      const maxVolumes = Number(process.env.COMPUTE_MAX_VOLUMES || 5);
      const volLimit = Number.isFinite(maxVolumes) && maxVolumes >= 1 ? maxVolumes : 5;
      const count = await this.prisma.persistentVolume.count({ where: scope });
      if (count >= volLimit) {
        throw new BadRequestException(
          `Volume limit reached (${volLimit}). Delete an old volume before creating a new one.`,
        );
      }
      const maxTotalGb = Number(process.env.COMPUTE_MAX_TOTAL_VOLUME_GB || 100);
      const gbLimit =
        Number.isFinite(maxTotalGb) && maxTotalGb >= 1 ? maxTotalGb : 100;
      const agg = await this.prisma.persistentVolume.aggregate({
        where: scope,
        _sum: { sizeGb: true },
      });
      const used = Number(agg._sum.sizeGb || 0) + extraVolumeGb;
      if (used > gbLimit) {
        throw new BadRequestException(
          `Volume storage limit reached (${gbLimit} GB total). Delete an old volume first.`,
        );
      }
    }
  }

  async createPod(
    organizationId: string | undefined,
    dto: {
      name: string;
      runtime?: string;
      ttlMinutes?: number;
      volumeId?: string;
      mountPath?: string;
    },
  ) {
    this.ensureComputeRoot();
    await this.assertComputeQuota(organizationId, 'pod');
    const volSpec = dto.volumeId
      ? await this.prepareAttachableVolume(
          dto.volumeId,
          organizationId,
          dto.mountPath,
        )
      : null;

    const ttl = Math.min(Math.max(dto.ttlMinutes || 60, 10), 1440);
    const pod = await this.prisma.cloudPod.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        runtime: dto.runtime || 'node:20-alpine',
        cpuLimit: 0.5,
        memoryMb: 512,
        expiresAt: new Date(Date.now() + ttl * 60_000),
        status: 'STARTING',
      },
    });

    const containerName = `semay-pod-${pod.id}`;
    const volumeFlags = volSpec
      ? this.buildVolumeFlags([
          {
            id: volSpec.volume.id,
            hostPath: volSpec.hostPath,
            mountPath: volSpec.mountPath,
          },
        ])
      : [];

    try {
      const containerId = await this.launchPodContainer(pod, volumeFlags);
      if (volSpec) {
        await this.prisma.persistentVolume.update({
          where: { id: volSpec.volume.id },
          data: {
            attachedTo: `pod:${pod.id}`,
            mountPath: volSpec.mountPath,
            hostPath: volSpec.hostPath,
          },
        });
      }
      return await this.prisma.cloudPod.update({
        where: { id: pod.id },
        data: { containerId, status: 'RUNNING' },
      });
    } catch (err: any) {
      await this.removeContainer(containerName);
      await this.prisma.cloudPod
        .update({ where: { id: pod.id }, data: { status: 'FAILED' } })
        .catch(() => {});
      throw new BadRequestException(
        `Could not start the pod container: ${err?.message || err}`,
      );
    }
  }

  async createVolume(
    organizationId: string | undefined,
    dto: { name: string; sizeGb?: number; mountPath?: string },
  ) {
    this.ensureComputeRoot();
    const sizeGb = Math.min(Math.max(dto.sizeGb || 10, 1), 500);
    await this.assertComputeQuota(organizationId, 'volume', sizeGb);
    const mountPath = this.normalizeSafeMountPath(dto.mountPath);
    const volume = await this.prisma.persistentVolume.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        sizeGb,
        mountPath,
        hostPath: null,
      },
    });
    const hostPath = path.resolve(this.computeRoot, 'volumes', volume.id);
    try {
      fs.mkdirSync(hostPath, { recursive: true });
      fs.writeFileSync(
        path.join(hostPath, 'README.txt'),
        `Semay persistent volume\nName: ${volume.name}\nSize: ${sizeGb} GB\nMount path: ${volume.mountPath}\nCreated: ${new Date().toISOString()}\n`,
      );
    } catch (err: any) {
      await this.prisma.persistentVolume
        .delete({ where: { id: volume.id } })
        .catch(() => {});
      throw new BadRequestException(
        `Could not create volume storage: ${err?.message || err}`,
      );
    }
    return this.prisma.persistentVolume.update({
      where: { id: volume.id },
      data: { hostPath },
    });
  }

  async createWorker(
    userId: string,
    organizationId: string | undefined,
    dto: {
      projectId: string;
      name: string;
      command: string;
      volumeId?: string;
      mountPath?: string;
    },
  ) {
    this.ensureComputeRoot();
    await this.assertComputeQuota(organizationId, 'worker');
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
      include: { owner: { include: { accounts: true } } },
    });
    if (!project) throw new NotFoundException('Project not found');

    const command = dto.command.trim();
    if (!command) throw new BadRequestException('Command is required.');

    const volSpec = dto.volumeId
      ? await this.prepareAttachableVolume(
          dto.volumeId,
          organizationId,
          dto.mountPath,
        )
      : null;

    // Put the project code on disk so the worker container can run it.
    let workspaceDir: string | null = null;
    if (
      project.repositoryUrl &&
      typeof this.qualityChecks?.prepareWorkerWorkspace === 'function'
    ) {
      try {
        workspaceDir = await this.qualityChecks.prepareWorkerWorkspace(project);
      } catch (err: any) {
        throw new BadRequestException(
          `Could not get the project code for the worker: ${err?.message || err}`,
        );
      }
    }

    // Make sure the command points at a file that exists in the project.
    if (workspaceDir) {
      this.validateWorkerCommand(command, workspaceDir);
    }

    // Install project dependencies automatically when they are missing, so a
    // freshly cloned repository can actually run.
    let finalCommand = command;
    if (workspaceDir) {
      const fs = require('fs');
      const path = require('path');
      const hasPkg = fs.existsSync(path.join(workspaceDir, 'package.json'));
      const hasNodeModules = fs.existsSync(
        path.join(workspaceDir, 'node_modules'),
      );
      const hasReqs = fs.existsSync(
        path.join(workspaceDir, 'requirements.txt'),
      );
      const hasVenv = fs.existsSync(path.join(workspaceDir, '.venv'));
      if (hasPkg && !hasNodeModules) {
        finalCommand = `npm install && ${command}`;
      } else if (hasReqs && !hasVenv) {
        finalCommand = `pip install -r requirements.txt && ${command}`;
      }
    }

    const worker = await this.prisma.backgroundWorker.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        name: dto.name.trim(),
        command,
        status: 'STARTING',
        pid: null,
      },
    });

    const containerName = `semay-worker-${worker.id}`;
    // Prefer an explicit project runtime; otherwise detect from the cloned
    // repository's package.json "engines" field (or its file layout).
    let effectiveRuntime = (project.runtimeVersion || '').trim();
    if (!effectiveRuntime && workspaceDir) {
      effectiveRuntime = this.detectWorkerRuntime(workspaceDir);
    }
    const runtimeImage = this.resolveWorkerImage(effectiveRuntime);
    const volumeFlags = volSpec
      ? this.buildVolumeFlags([
          {
            id: volSpec.volume.id,
            hostPath: volSpec.hostPath,
            mountPath: volSpec.mountPath,
          },
        ])
      : [];

    try {
      await this.launchWorkerContainer(
        { ...worker, command: finalCommand },
        runtimeImage,
        volumeFlags,
        workspaceDir,
      );
      if (volSpec) {
        await this.prisma.persistentVolume.update({
          where: { id: volSpec.volume.id },
          data: {
            attachedTo: `worker:${worker.id}`,
            mountPath: volSpec.mountPath,
            hostPath: volSpec.hostPath,
          },
        });
      }
      return await this.prisma.backgroundWorker.update({
        where: { id: worker.id },
        data: { pid: null, status: 'RUNNING' },
      });
    } catch (err: any) {
      await this.removeContainer(containerName);
      await this.prisma.backgroundWorker
        .update({ where: { id: worker.id }, data: { status: 'FAILED' } })
        .catch(() => {});
      throw new BadRequestException(
        `Could not start the worker container: ${err?.message || err}`,
      );
    }
  }

  private async remountComputeTarget(
    target: string,
    organizationId: string | undefined,
  ) {
    const scope = this.orgWhere(organizationId);
    const volumes = await this.prisma.persistentVolume.findMany({
      where: { ...scope, attachedTo: target },
    });
    const flags = this.buildVolumeFlags(volumes);

    if (target.startsWith('pod:')) {
      const podId = target.slice(4);
      const pod = await this.prisma.cloudPod.findUnique({
        where: { id: podId },
      });
      if (!pod || pod.status !== 'RUNNING') return;
      await this.removeContainer(pod.containerId || `semay-pod-${pod.id}`);
      const containerId = await this.launchPodContainer(pod, flags);
      await this.prisma.cloudPod.update({
        where: { id: pod.id },
        data: { containerId, status: 'RUNNING' },
      });
    } else if (target.startsWith('worker:')) {
      const workerId = target.slice(7);
      const worker = await this.prisma.backgroundWorker.findUnique({
        where: { id: workerId },
      });
      if (!worker || worker.status !== 'RUNNING') return;
      const project = await this.prisma.project.findUnique({
        where: { id: worker.projectId },
        include: { owner: { include: { accounts: true } } },
      });
      const runtimeImage = this.resolveWorkerImage(project?.runtimeVersion);
      let workspaceDir: string | null = null;
      if (
        project?.repositoryUrl &&
        typeof this.qualityChecks?.prepareWorkerWorkspace === 'function'
      ) {
        workspaceDir = await this.qualityChecks
          .prepareWorkerWorkspace(project)
          .catch(() => null);
      }
      await this.removeContainer(`semay-worker-${worker.id}`);
      await this.launchWorkerContainer(
        worker,
        runtimeImage,
        flags,
        workspaceDir,
      );
    }
  }

  async attachVolume(
    userId: string,
    organizationId: string | undefined,
    volumeId: string,
    dto: {
      targetKind: 'pod' | 'worker' | 'project';
      targetId: string;
      mountPath?: string;
    },
  ) {
    this.ensureComputeRoot();
    const { volume, mountPath, hostPath } = await this.prepareAttachableVolume(
      volumeId,
      organizationId,
      dto.mountPath,
    );

    const target = `${dto.targetKind}:${dto.targetId}`;

    if (dto.targetKind === 'pod') {
      const pod = this.assertWorkspaceRecord(
        await this.prisma.cloudPod.findUnique({ where: { id: dto.targetId } }),
        organizationId,
        'Cloud pod',
      );
      if (pod.status !== 'RUNNING') {
        throw new BadRequestException('Cloud pod is not currently running.');
      }
      if (new Date(pod.expiresAt).getTime() <= Date.now()) {
        throw new BadRequestException('Cloud pod has expired.');
      }
    } else if (dto.targetKind === 'worker') {
      const worker = this.assertWorkspaceRecord(
        await this.prisma.backgroundWorker.findUnique({
          where: { id: dto.targetId },
        }),
        organizationId,
        'Background worker',
      );
      if (worker.status !== 'RUNNING') {
        throw new BadRequestException(
          'Background worker is not currently running.',
        );
      }
    } else {
      const project = await this.prisma.project.findFirst({
        where: { id: dto.targetId, ...workspaceWhere(userId, organizationId) },
        select: { id: true },
      });
      if (!project) throw new NotFoundException('Project not found');
    }

    const updated = await this.prisma.persistentVolume.update({
      where: { id: volume.id },
      data: { attachedTo: target, mountPath, hostPath },
    });

    if (dto.targetKind === 'pod' || dto.targetKind === 'worker') {
      try {
        await this.remountComputeTarget(target, organizationId);
      } catch (err: any) {
        await this.prisma.persistentVolume
          .update({
            where: { id: volume.id },
            data: { attachedTo: null },
          })
          .catch(() => {});
        throw new BadRequestException(
          `Failed to mount volume into ${dto.targetKind}: ${err?.message || err}`,
        );
      }
    }

    return {
      attached: true,
      volume: updated,
      dockerMount: `${hostPath.replace(/\\/g, '/')}:${mountPath}`,
    };
  }

  async detachVolume(organizationId: string | undefined, volumeId: string) {
    const volume = this.assertWorkspaceRecord(
      await this.prisma.persistentVolume.findUnique({
        where: { id: volumeId },
      }),
      organizationId,
      'Persistent volume',
    );
    const previousTarget = volume.attachedTo;
    if (!previousTarget) {
      return { detached: true, previousTarget: null, volume };
    }

    const updated = await this.prisma.persistentVolume.update({
      where: { id: volume.id },
      data: { attachedTo: null },
    });

    if (
      previousTarget.startsWith('pod:') ||
      previousTarget.startsWith('worker:')
    ) {
      await this.remountComputeTarget(previousTarget, organizationId).catch(
        () => {},
      );
    }

    return { detached: true, previousTarget, volume: updated };
  }

  async deleteCompute(kind: string, id: string, organizationId?: string) {
    if (kind === 'pod') {
      const pod = this.assertWorkspaceRecord(
        await this.prisma.cloudPod.findUnique({ where: { id } }),
        organizationId,
        'Cloud pod',
      );
      if (pod.containerId) await this.removeContainer(pod.containerId);
      else await this.removeContainer(`semay-pod-${id}`);
      await this.prisma.persistentVolume
        .updateMany({
          where: { ...this.orgWhere(organizationId), attachedTo: `pod:${id}` },
          data: { attachedTo: null },
        })
        .catch(() => {});
      await this.prisma.cloudPod.delete({ where: { id } }).catch(() => {});
    } else if (kind === 'volume') {
      const volume = this.assertWorkspaceRecord(
        await this.prisma.persistentVolume.findUnique({ where: { id } }),
        organizationId,
        'Persistent volume',
      );
      if (volume.attachedTo) {
        throw new BadRequestException(
          `Volume '${volume.name}' is attached to ${volume.attachedTo}. Detach it before deleting.`,
        );
      }
      const hostPath =
        volume.hostPath || path.resolve(this.computeRoot, 'volumes', id);
      try {
        fs.rmSync(hostPath, { recursive: true, force: true });
      } catch {}
      await this.prisma.persistentVolume
        .delete({ where: { id } })
        .catch(() => {});
    } else if (kind === 'worker') {
      const worker = this.assertWorkspaceRecord(
        await this.prisma.backgroundWorker.findUnique({ where: { id } }),
        organizationId,
        'Background worker',
      );
      await this.removeContainer(`semay-worker-${id}`);
      await this.prisma.persistentVolume
        .updateMany({
          where: {
            ...this.orgWhere(organizationId),
            attachedTo: `worker:${id}`,
          },
          data: { attachedTo: null },
        })
        .catch(() => {});
      if (worker.pid) {
        try {
          if (process.platform === 'win32') {
            spawn('taskkill', ['/PID', String(worker.pid), '/T', '/F'], {
              stdio: 'ignore',
            });
          } else {
            try {
              process.kill(-worker.pid, 'SIGKILL');
            } catch {
              process.kill(worker.pid, 'SIGKILL');
            }
          }
        } catch {}
      }
      const workDir = path.resolve(this.computeRoot, 'workers', id);
      try {
        fs.rmSync(workDir, { recursive: true, force: true });
      } catch {}
      await this.prisma.backgroundWorker
        .delete({ where: { id } })
        .catch(() => {});
    } else {
      throw new BadRequestException(
        'Invalid compute resource kind. Expected pod, volume, or worker.',
      );
    }
    return { deleted: true };
  }

  // 9. Durable Pipelines (Workflows)
  /**
   * Called by Nest when the API starts. A run that was RUNNING when the API
   * stopped goes back in the queue and continues from its first unfinished
   * step. Queued runs start at once.
   */
  async onModuleInit() {
    await this.recoverPipelines();
    this.startComputeExpirySweep();
  }

  onModuleDestroy() {
    if (this.computeExpiryTimer) {
      clearInterval(this.computeExpiryTimer);
      this.computeExpiryTimer = null;
    }
  }

  private startComputeExpirySweep() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID !== undefined) {
      return;
    }
    if (process.env.COMPUTE_EXPIRY_SWEEP_ENABLED === 'false') return;
    const intervalMs = Number(process.env.COMPUTE_EXPIRY_SWEEP_MS || 30000);
    const safe = Number.isFinite(intervalMs) && intervalMs >= 5000 ? intervalMs : 30000;
    this.computeExpiryTimer = setInterval(() => {
      void this.sweepExpiredPods().catch((err) =>
        this.logger.warn(`Compute expiry sweep failed: ${err?.message || err}`),
      );
    }, safe);
    this.computeExpiryTimer.unref?.();
    void this.sweepExpiredPods().catch(() => {});
  }

  /**
   * Stop any cloud pod whose expiresAt has passed, remove its container, mark
   * it EXPIRED and detach any volume that was attached to it. Runs in the
   * background so expired pods do not keep consuming resources when nobody
   * opens the Compute page.
   */
  private async sweepExpiredPods() {
    const now = new Date();
    const expired = await this.prisma.cloudPod.findMany({
      where: { status: 'RUNNING', expiresAt: { lte: now } },
    });
    for (const pod of expired) {
      try {
        if (pod.containerId) await this.removeContainer(pod.containerId);
        else await this.removeContainer(`semay-pod-${pod.id}`);
      } catch {}
      await this.prisma.persistentVolume
        .updateMany({
          where: { attachedTo: `pod:${pod.id}` },
          data: { attachedTo: null },
        })
        .catch(() => {});
      await this.prisma.cloudPod
        .update({ where: { id: pod.id }, data: { status: 'EXPIRED' } })
        .catch(() => {});
    }
  }

  private pipelineRecoveryAttempts = 0;

  private async recoverPipelines() {
    try {
      const stale = await this.prisma.durablePipeline.findMany({
        where: { status: { in: ['RUNNING', 'RETRYING'] } },
        select: { id: true },
      });
      for (const p of stale) {
        const reset = await this.prisma.durablePipeline.updateMany({
          where: { id: p.id, status: { in: ['RUNNING', 'RETRYING'] } },
          data: { status: 'QUEUED' },
        });
        if (reset.count > 0) {
          this.writeStepLog(
            p.id,
            'API restarted during the run: run put back in the queue to continue from the first unfinished step',
          );
        }
      }
      const queued = await this.prisma.durablePipeline.count({
        where: { status: 'QUEUED' },
      });
      this.pipelineRecoveryAttempts = 0;
      if (queued > 0) this.kickPipelineWorker();
    } catch {
      this.pipelineRecoveryAttempts += 1;
      if (this.pipelineRecoveryAttempts <= 5) {
        const timer = setTimeout(() => void this.recoverPipelines(), 2000);
        timer.unref?.();
      }
    }
  }

  async listPipelines(organizationId?: string) {
    const runs = await this.prisma.durablePipeline.findMany({
      where: this.orgWhere(organizationId),
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return runs.map((run) => this.withPipelineDetails(run));
  }

  async createPipeline(
    organizationId: string | undefined,
    dto: {
      jobType?: string;
      databaseId?: string;
      appId?: string;
      imageTag?: string;
      source?: string;
      format?: string;
      dateFrom?: string;
      dateTo?: string;
      targetUrl?: string;
      payloadJson?: string;
      notifyByEmail?: boolean;
      recipientEmail?: string;
      webhookUrl?: string;
    },
    defaultRecipientEmail?: string,
    requestedBy?: string,
  ) {
    const actorId = requestedBy || '';
    const rawType = String(dto.jobType || '').trim().toLowerCase();
    const aliases: Record<string, PipelineJobType> = {
      database_backup: 'db_backup',
      app_deployment: 'app_deploy',
      report: 'report_export',
      webhook: 'webhook_dispatch',
    };
    let jobType: PipelineJobType | null = null;
    if (!rawType) {
      jobType = dto.databaseId ? 'db_backup' : null;
    } else if (PIPELINE_JOB_TYPES.includes(rawType as PipelineJobType)) {
      jobType = rawType as PipelineJobType;
    } else if (aliases[rawType]) {
      jobType = aliases[rawType];
    }
    if (!jobType) {
      throw new BadRequestException(
        'Choose a job type: db_backup, app_deploy, report_export, or webhook_dispatch.',
      );
    }

    let targetId = '';
    let targetName = '';
    let name = '';
    const config: Record<string, any> = {};

    if (jobType === 'db_backup') {
      targetId = String(dto.databaseId || '').trim();
      if (!targetId) {
        throw new BadRequestException('Choose a database to back up.');
      }
      const db = await this.prisma.databaseInstance.findFirst({
        where: { id: targetId, ...workspaceWhere(actorId, organizationId) },
      });
      if (!db) {
        throw new NotFoundException('Database not found in this workspace.');
      }
      targetName = db.name;
      config.databaseId = targetId;
      name = `Database backup: ${db.name}`.slice(0, 150);
    } else if (jobType === 'app_deploy') {
      targetId = String(dto.appId || '').trim();
      if (!targetId) {
        throw new BadRequestException('Choose an app to deploy.');
      }
      const project = await this.prisma.project.findFirst({
        where: { id: targetId, ...workspaceWhere(actorId, organizationId) },
      });
      if (!project) {
        throw new NotFoundException('App not found in this workspace.');
      }
      if (project.archivedAt || project.status === 'ARCHIVED') {
        throw new BadRequestException(
          'This app is archived. Unarchive it before deploying.',
        );
      }
      targetName = project.name;
      config.appId = targetId;
      if (dto.imageTag && dto.imageTag.trim()) {
        const tag = dto.imageTag.trim();
        if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{1,199}$/.test(tag)) {
          throw new BadRequestException(
            'Enter a valid image tag, for example semay/my-app:latest.',
          );
        }
        config.imageTag = tag;
      }
      name = `App deployment: ${project.name}`.slice(0, 150);
    } else if (jobType === 'report_export') {
      const source = String(dto.source || '').trim().toLowerCase();
      if (!REPORT_SOURCES.includes(source as ReportSource)) {
        throw new BadRequestException(
          `Choose a report source: ${REPORT_SOURCES.join(', ')}.`,
        );
      }
      const format = String(dto.format || 'csv').trim().toLowerCase();
      if (!['csv', 'json', 'pdf'].includes(format)) {
        throw new BadRequestException('Format must be csv, json, or pdf.');
      }
      const parseDate = (raw: string | undefined, endOfDay: boolean) => {
        const value = raw?.trim();
        if (!value) return null;
        const d = new Date(value);
        if (Number.isNaN(d.getTime())) {
          throw new BadRequestException(
            'Enter dates as YYYY-MM-DD, for example 2026-01-31.',
          );
        }
        if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
          d.setUTCHours(23, 59, 59, 999);
        }
        return d;
      };
      const dateFrom = parseDate(dto.dateFrom, false);
      const dateTo = parseDate(dto.dateTo, true);
      if (dateFrom && dateTo && dateFrom.getTime() > dateTo.getTime()) {
        throw new BadRequestException(
          'The start date must be before the end date.',
        );
      }
      targetId = source;
      targetName = `${source} report`;
      config.source = source;
      config.format = format;
      if (dateFrom) config.dateFrom = dateFrom.toISOString();
      if (dateTo) config.dateTo = dateTo.toISOString();
      name = `Report export: ${source} (${format.toUpperCase()})`.slice(0, 150);
    } else {
      if (!dto.targetUrl || !dto.targetUrl.trim()) {
        throw new BadRequestException('Enter the webhook target URL.');
      }
      const targetUrl = await this.assertSafeWebhookUrl(dto.targetUrl);
      if (!targetUrl) {
        throw new BadRequestException('Enter the webhook target URL.');
      }
      const rawPayload = String(dto.payloadJson || '').trim();
      if (!rawPayload) {
        throw new BadRequestException('Enter the JSON payload to send.');
      }
      try {
        JSON.parse(rawPayload);
      } catch {
        throw new BadRequestException('The payload is not valid JSON.');
      }
      const host = new URL(targetUrl).host;
      targetId = targetUrl;
      targetName = host;
      config.targetUrl = targetUrl;
      config.payloadJson = rawPayload;
      name = `Webhook dispatch: ${host}`.slice(0, 150);
    }

    const webhookUrl = await this.assertSafeWebhookUrl(dto.webhookUrl);
    const notifyByEmail = Boolean(dto.notifyByEmail);
    const recipientEmail =
      (dto.recipientEmail && dto.recipientEmail.trim()) ||
      (notifyByEmail && defaultRecipientEmail && defaultRecipientEmail.trim()) ||
      null;

    const stepKeys: PipelineStepKey[] = [...JOB_DEFAULT_STEP_KEYS[jobType]];
    if (notifyByEmail || webhookUrl) stepKeys.push('notify');

    const pipeline = await this.prisma.durablePipeline.create({
      data: {
        organizationId: organizationId ?? null,
        name,
        status: 'QUEUED',
        steps: stepKeys.map((key) => ({
          key,
          name: PIPELINE_STEP_CATALOG[key].name,
          status: 'PENDING',
          durationMs: 0,
        })),
      },
    });
    const meta: PipelineMeta = {
      name,
      jobType,
      targetId,
      targetName,
      config,
      recipientEmail,
      webhookUrl,
      notifyByEmail,
      requestedBy: actorId,
      deploymentId: null,
      result: null,
    };
    this.writePipelineMeta(pipeline.id, meta);
    this.writeStepLog(
      pipeline.id,
      `${PIPELINE_JOB_LABELS[jobType]} queued for "${targetName}" (${stepKeys.map((k) => PIPELINE_STEP_CATALOG[k].name).join(' -> ')})`,
    );
    this.kickPipelineWorker();
    return this.withPipelineDetails(pipeline, meta);
  }

  async retryPipeline(id: string, organizationId?: string) {
    const pipe = this.assertWorkspaceRecord(
      await this.prisma.durablePipeline.findUnique({ where: { id } }),
      organizationId,
      'Pipeline',
    );
    if (['QUEUED', 'RUNNING', 'RETRYING'].includes(pipe.status)) {
      return this.withPipelineDetails(pipe);
    }
    const meta = this.readPipelineMeta(pipe.id);
    const steps = this.normalizeSteps(pipe.steps, meta.jobType);
    const resumeAt = steps.findIndex((s) => s.status !== 'SUCCEEDED');
    if (resumeAt === -1) return this.withPipelineDetails(pipe, meta);

    // Only the unfinished steps go back to PENDING. The steps that already
    // succeeded keep their status, so the retry skips them.
    for (let i = resumeAt; i < steps.length; i++) {
      steps[i] = { ...steps[i], status: 'PENDING', error: undefined };
    }
    const updated = await this.prisma.durablePipeline.update({
      where: { id },
      data: { status: 'QUEUED', steps },
    });
    this.writeStepLog(
      id,
      `Retry queued from step ${resumeAt + 1} (${steps[resumeAt].name})`,
    );
    this.kickPipelineWorker();
    return this.withPipelineDetails(updated, meta);
  }

  async deletePipeline(id: string, organizationId?: string) {
    this.assertWorkspaceRecord(
      await this.prisma.durablePipeline.findUnique({ where: { id } }),
      organizationId,
      'Pipeline',
    );
    await this.prisma.durablePipeline.delete({ where: { id } });
    try {
      fs.rmSync(this.pipelineDir(id), { recursive: true, force: true });
    } catch {}
    return { deleted: true };
  }

  async getPipelineResultFile(id: string, organizationId?: string) {
    this.assertWorkspaceRecord(
      await this.prisma.durablePipeline.findUnique({ where: { id } }),
      organizationId,
      'Pipeline',
    );
    const filePath = path.join(this.pipelineDir(id), 'result.json');
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('Result file is not available yet.');
    }
    return {
      filename: `result-${id}.json`,
      content: fs.readFileSync(filePath, 'utf8'),
    };
  }

  async getPipelineArtifactFile(id: string, organizationId?: string) {
    const pipe = this.assertWorkspaceRecord(
      await this.prisma.durablePipeline.findUnique({ where: { id } }),
      organizationId,
      'Pipeline',
    );
    const meta = this.readPipelineMeta(pipe.id);
    const artifact = meta.result?.artifact || meta.result?.backup;
    const fileName = artifact?.fileName as string | undefined;
    if (!fileName) {
      throw new NotFoundException(
        'No downloadable file is available for this job yet.',
      );
    }
    const safeName = path.basename(fileName);
    const filePath = path.join(this.pipelineDir(pipe.id), safeName);
    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('The job file is not on disk anymore.');
    }
    const lower = safeName.toLowerCase();
    const mime = lower.endsWith('.gz')
      ? 'application/gzip'
      : lower.endsWith('.csv')
        ? 'text/csv'
        : lower.endsWith('.json')
          ? 'application/json'
          : lower.endsWith('.pdf')
            ? 'application/pdf'
            : 'application/octet-stream';
    return {
      filename: safeName,
      mime,
      buffer: fs.readFileSync(filePath),
    };
  }

  async getPipelineBackupFile(id: string, organizationId?: string) {
    return this.getPipelineArtifactFile(id, organizationId);
  }

  /** Saved step list of a run, in the order the steps execute. */
  private normalizeSteps(
    raw: unknown,
    jobType: PipelineJobType = 'db_backup',
  ): PipelineStepRecord[] {
    const list = Array.isArray(raw)
      ? (raw as Array<Record<string, any>>)
      : [];
    const defaultSteps = () =>
      JOB_DEFAULT_STEP_KEYS[jobType].map((key) => ({
        key,
        name: PIPELINE_STEP_CATALOG[key].name,
        status: 'PENDING',
        durationMs: 0,
      }));
    if (list.length === 0) return defaultSteps();
    const mapped: PipelineStepRecord[] = [];
    for (const s of list) {
      const rawKey = String(s?.key || '') as PipelineStepKey;
      if (!Object.prototype.hasOwnProperty.call(PIPELINE_STEP_CATALOG, rawKey)) {
        continue;
      }
      mapped.push({
        key: rawKey,
        name: PIPELINE_STEP_CATALOG[rawKey].name,
        status: String(s?.status || 'PENDING'),
        durationMs: Number(s?.durationMs) || 0,
        ...(s?.error ? { error: String(s.error) } : {}),
      });
    }
    if (mapped.length === 0) return defaultSteps();
    return mapped;
  }

  private withPipelineDetails(
    run: { id: string; steps: unknown; name?: string },
    metaOverride?: PipelineMeta,
  ) {
    const meta = metaOverride || this.readPipelineMeta(run.id);
    const artifact = meta.result?.artifact || meta.result?.backup;
    const artifactFileName = artifact?.fileName as string | undefined;
    const artifactAvailable = Boolean(
      artifactFileName &&
        fs.existsSync(
          path.join(this.pipelineDir(run.id), path.basename(artifactFileName)),
        ),
    );
    let emailDelivered = false;
    try {
      emailDelivered = fs
        .readdirSync(this.pipelineDir(run.id))
        .some((f) => f.endsWith('-email.marker'));
    } catch {}
    let alertWebhookDelivered = false;
    try {
      alertWebhookDelivered = fs
        .readdirSync(this.pipelineDir(run.id))
        .some((f) => f.endsWith('-webhook.marker'));
    } catch {}
    return {
      ...run,
      steps: this.normalizeSteps(run.steps, meta.jobType),
      log: this.readPipelineLog(run.id),
      jobType: meta.jobType,
      jobTypeLabel: PIPELINE_JOB_LABELS[meta.jobType] || meta.jobType,
      targetId: meta.targetId,
      targetName: meta.targetName,
      recipientEmail: emailDelivered ? meta.recipientEmail : null,
      notifyByEmail: meta.notifyByEmail,
      alertWebhookDelivered,
      artifactAvailable,
      artifactFilename: artifactAvailable ? artifactFileName : null,
      artifactKind: artifactAvailable ? artifact?.kind || 'backup' : null,
      backupAvailable: artifactAvailable,
      backupFilename: artifactAvailable ? artifactFileName : null,
      resultAvailable: fs.existsSync(
        path.join(this.pipelineDir(run.id), 'result.json'),
      ),
    };
  }

  private pipelineDir(id: string) {
    return path.resolve(this.computeRoot, 'pipelines', id);
  }

  private writePipelineMeta(id: string, meta: PipelineMeta) {
    try {
      this.ensureComputeRoot();
      const dir = this.pipelineDir(id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'run.json'),
        JSON.stringify(meta, null, 2),
      );
    } catch {}
  }

  private readPipelineMeta(id: string): PipelineMeta {
    const fallback: PipelineMeta = {
      name: '',
      jobType: 'db_backup',
      targetId: '',
      targetName: '',
      config: {},
      recipientEmail: null,
      webhookUrl: null,
      notifyByEmail: false,
      requestedBy: '',
      deploymentId: null,
      result: null,
    };
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.join(this.pipelineDir(id), 'run.json'), 'utf8'),
      );
      const rawType = String(raw?.jobType || 'db_backup').toLowerCase();
      const jobType: PipelineJobType = PIPELINE_JOB_TYPES.includes(
        rawType as PipelineJobType,
      )
        ? (rawType as PipelineJobType)
        : 'db_backup';
      return {
        name: String(raw?.name || ''),
        jobType,
        targetId: raw?.targetId ? String(raw.targetId) : '',
        targetName: raw?.targetName ? String(raw.targetName) : '',
        config:
          raw?.config && typeof raw.config === 'object'
            ? raw.config
            : { databaseId: raw?.targetId },
        recipientEmail: raw?.recipientEmail
          ? String(raw.recipientEmail)
          : null,
        webhookUrl: raw?.webhookUrl ? String(raw.webhookUrl) : null,
        notifyByEmail: Boolean(raw?.notifyByEmail ?? raw?.notifyOnSuccess),
        requestedBy: raw?.requestedBy ? String(raw.requestedBy) : '',
        deploymentId: raw?.deploymentId ? String(raw.deploymentId) : null,
        result: raw?.result ?? null,
      };
    } catch {
      return fallback;
    }
  }

  /** The worker takes queued runs one at a time, oldest first. */
  private pipelineWorkerRunning = false;

  private kickPipelineWorker() {
    if (this.pipelineWorkerRunning) return;
    this.pipelineWorkerRunning = true;
    void (async () => {
      try {
        for (;;) {
          const next = await this.prisma.durablePipeline.findFirst({
            where: { status: 'QUEUED' },
            orderBy: { createdAt: 'asc' },
          });
          if (!next) break;
          const claimed = await this.prisma.durablePipeline.updateMany({
            where: { id: next.id, status: 'QUEUED' },
            data: { status: 'RUNNING' },
          });
          if (claimed.count === 0) continue;
          this.writeStepLog(next.id, 'Run started');
          try {
            await this.executePipeline(next.id);
          } catch (err: any) {
            this.writeStepLog(
              next.id,
              `Unexpected worker error: ${err?.message || err}`,
            );
            await this.prisma.durablePipeline
              .update({ where: { id: next.id }, data: { status: 'FAILED' } })
              .catch(() => {});
          }
        }
      } catch {}
      this.pipelineWorkerRunning = false;
      try {
        const left = await this.prisma.durablePipeline.count({
          where: { status: 'QUEUED' },
        });
        if (left > 0) this.kickPipelineWorker();
      } catch {}
    })();
  }

  /**
   * Runs the pipeline steps from the first step that did not succeed and
   * saves the run after every step. The saved run is the checkpoint: after a
   * failure or a restart, the run continues from that step.
   */
  private async executePipeline(pipelineId: string) {
    const saved = await this.prisma.durablePipeline.findUnique({
      where: { id: pipelineId },
    });
    if (!saved) return;
    this.ensureComputeRoot();
    const dir = this.pipelineDir(saved.id);
    fs.mkdirSync(dir, { recursive: true });
    const meta = this.readPipelineMeta(saved.id);
    if (!meta.name) meta.name = saved.name;
    const steps = this.normalizeSteps(saved.steps, meta.jobType);
    const start = steps.findIndex((s) => s.status !== 'SUCCEEDED');
    if (start === -1) {
      await this.prisma.durablePipeline.update({
        where: { id: saved.id },
        data: { status: 'SUCCEEDED', steps },
      });
      this.writePipelineResultFile(saved, meta, steps, 'SUCCEEDED');
      this.writeStepLog(saved.id, 'Run finished: SUCCEEDED');
      return;
    }
    if (start > 0) {
      this.writeStepLog(
        saved.id,
        `Continuing from step ${start + 1} (${steps[start].name}); ${start} step(s) already saved`,
      );
    }

    for (let i = start; i < steps.length; i++) {
      const startedAt = Date.now();
      try {
        await this.runPipelineStep(i, steps, dir, saved, meta);
        steps[i] = {
          ...steps[i],
          status: 'SUCCEEDED',
          durationMs: Date.now() - startedAt,
          error: undefined,
        };
      } catch (err: any) {
        const message = String(err?.message || err);
        steps[i] = {
          ...steps[i],
          status: 'FAILED',
          durationMs: Date.now() - startedAt,
          error: message,
        };
        for (let j = i + 1; j < steps.length; j++) {
          steps[j] = {
            ...steps[j],
            status: 'PENDING',
            durationMs: 0,
            error: undefined,
          };
        }
        this.writeStepLog(
          saved.id,
          `Step ${i + 1} (${steps[i].name}) failed: ${message}`,
        );
        await this.prisma.durablePipeline.update({
          where: { id: saved.id },
          data: { status: 'FAILED', steps },
        });
        this.writePipelineResultFile(saved, meta, steps, 'FAILED', message);
        try {
          await this.deliverPipelineMessage(
            saved,
            dir,
            meta,
            'FAILED',
            this.buildPipelineSummary(meta, steps, 'FAILED', message, saved.id),
            `failure-step-${i}`,
          );
        } catch (alertErr: any) {
          this.writeStepLog(
            saved.id,
            `Failure alert could not be sent: ${alertErr?.message || alertErr}`,
          );
        }
        return;
      }
      // Checkpoint: keep what already succeeded, even if the next step fails.
      this.writeStepLog(
        saved.id,
        `Step ${i + 1} (${steps[i].name}) succeeded in ${steps[i].durationMs} ms (checkpoint saved)`,
      );
      await this.prisma.durablePipeline.update({
        where: { id: saved.id },
        data: { steps },
      });
    }

    await this.prisma.durablePipeline.update({
      where: { id: saved.id },
      data: { status: 'SUCCEEDED', steps },
    });
    this.writePipelineResultFile(saved, meta, steps, 'SUCCEEDED');
    this.writeStepLog(saved.id, 'Run finished: SUCCEEDED');
  }

  /** Real work for one step. Files go to the pipeline folder on disk. */
  private async runPipelineStep(
    index: number,
    steps: PipelineStepRecord[],
    dir: string,
    pipeline: { id: string; name: string; organizationId?: string | null },
    meta: PipelineMeta,
  ) {
    const step = steps[index];
    const orgId = pipeline.organizationId ?? undefined;

    if (step.key === 'dump') {
      if (!this.databases) {
        throw new Error('Database backup service is not available.');
      }
      const databaseId = String(meta.config.databaseId || meta.targetId);
      const dump = await this.databases.dumpDatabaseForPipeline(
        meta.requestedBy || '',
        databaseId,
        orgId,
      );
      const safeName =
        dump.dbName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') ||
        'database';
      const stamp = new Date()
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d+Z$/, 'Z');
      let fileName: string;
      let fileBuffer: Buffer;
      if (dump.ext === 'sql') {
        fileName = `backup-${safeName}-${stamp}.sql.gz`;
        fileBuffer = zlib.gzipSync(dump.buffer);
      } else if (dump.ext === 'archive') {
        fileName = `backup-${safeName}-${stamp}.archive`;
        fileBuffer = dump.buffer;
      } else {
        fileName = `backup-${safeName}-${stamp}.rdb`;
        fileBuffer = dump.buffer;
      }
      const filePath = path.join(dir, fileName);
      fs.writeFileSync(filePath, fileBuffer);
      meta.result = {
        ...(meta.result || {}),
        artifact: {
          kind: 'backup',
          fileName,
          databaseId,
          databaseName: dump.dbName,
          databaseType: dump.type,
          mime: fileName.endsWith('.gz')
            ? 'application/gzip'
            : 'application/octet-stream',
          sizeBytes: fileBuffer.length,
        },
      };
      this.writePipelineMeta(pipeline.id, meta);
      this.writeStepLog(
        pipeline.id,
        `Dumped database "${dump.dbName}" (${dump.type}) to ${fileName}`,
      );
      return;
    }

    if (step.key === 'verify') {
      const artifact = meta.result?.artifact || meta.result?.backup;
      const fileName = artifact?.fileName as string | undefined;
      if (!fileName) {
        throw new Error(
          'The previous step did not save a file name. Retry from step 1.',
        );
      }
      const filePath = path.join(dir, path.basename(fileName));
      if (!fs.existsSync(filePath)) {
        throw new Error(
          `The file ${fileName} was not found on disk. Retry from step 1.`,
        );
      }
      const stat = fs.statSync(filePath);
      if (!stat.isFile() || stat.size <= 0) {
        throw new Error(
          `The file ${fileName} is empty. Check the input and retry from step 1.`,
        );
      }
      const sizeMb = parseFloat((stat.size / (1024 * 1024)).toFixed(4));
      artifact.sizeBytes = stat.size;
      artifact.sizeMb = sizeMb;
      artifact.verifiedAt = new Date().toISOString();
      meta.result = { ...(meta.result || {}), artifact };
      this.writePipelineMeta(pipeline.id, meta);
      fs.writeFileSync(
        path.join(dir, 'checkpoint.json'),
        JSON.stringify(
          {
            pipelineId: pipeline.id,
            jobType: meta.jobType,
            targetId: meta.targetId,
            databaseId: meta.config.databaseId || null,
            databaseName: artifact.databaseName || null,
            fileName,
            sizeBytes: stat.size,
            sizeMb,
            verifiedAt: artifact.verifiedAt,
          },
          null,
          2,
        ),
      );
      this.writeStepLog(
        pipeline.id,
        `Verified ${fileName}: ${stat.size} bytes (${sizeMb} MB). Checkpoint saved.`,
      );
      return;
    }

    if (step.key === 'store') {
      if (!this.databases) {
        throw new Error('Database backup service is not available.');
      }
      const artifact = meta.result?.artifact || meta.result?.backup;
      const fileName = artifact?.fileName as string | undefined;
      if (!fileName) {
        throw new Error(
          'No backup file is ready to upload. Retry from step 1.',
        );
      }
      const filePath = path.join(dir, path.basename(fileName));
      if (!fs.existsSync(filePath)) {
        throw new Error(
          `The backup file ${fileName} was not found on disk. Retry from step 1.`,
        );
      }
      const buffer = fs.readFileSync(filePath);
      if (buffer.length === 0) {
        throw new Error(`The backup file ${fileName} is empty. Retry from step 1.`);
      }
      if (!artifact.backupId) {
        const databaseId = String(meta.config.databaseId || meta.targetId);
        const stored = await this.databases.storeBackupFile(
          meta.requestedBy || '',
          databaseId,
          orgId,
          { fileName, buffer },
        );
        artifact.backupId = stored.id;
        artifact.storageKey = stored.storageKey;
        artifact.sizeMb = stored.sizeMb;
        artifact.storedAt = new Date().toISOString();
        meta.result = { ...(meta.result || {}), artifact };
        this.writePipelineMeta(pipeline.id, meta);
        this.writeStepLog(
          pipeline.id,
          `Backup saved to storage: ${stored.storageKey} (${stored.sizeMb} MB)`,
        );
      } else {
        this.writeStepLog(
          pipeline.id,
          `Backup ${artifact.storageKey || fileName} was already saved earlier: skipped`,
        );
      }
      return;
    }

    if (step.key === 'deploy') {
      if (!this.deployments) {
        throw new Error('Deployment service is not available.');
      }
      const projectId = String(meta.config.appId || meta.targetId);
      try {
        if (!meta.deploymentId) {
          if (meta.config.imageTag) {
            const dep = await this.deployments.deployImageTag(
              meta.requestedBy || '',
              projectId,
              String(meta.config.imageTag),
              orgId,
            );
            meta.deploymentId = dep.id;
          } else {
            const dep = await this.deployments.triggerDeployment(
              projectId,
              { commitMessage: `Durable pipeline deployment: ${pipeline.name}` },
              orgId,
            );
            meta.deploymentId = dep.id;
          }
          this.writePipelineMeta(pipeline.id, meta);
          this.writeStepLog(
            pipeline.id,
            `Deployment started: ${meta.deploymentId}${meta.config.imageTag ? ` (image ${meta.config.imageTag})` : ''}`,
          );
        }
        const deadline = Date.now() + 12 * 60 * 1000;
        let dep = await this.prisma.deployment.findUnique({
          where: { id: meta.deploymentId },
        });
        while (
          dep &&
          ['QUEUED', 'BUILDING'].includes(dep.status) &&
          Date.now() < deadline
        ) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          dep = await this.prisma.deployment.findUnique({
            where: { id: meta.deploymentId },
          });
        }
        if (!dep) {
          throw new Error('The deployment record was not found.');
        }
        if (dep.status !== 'READY') {
          throw new Error(
            dep.failureReason ||
              `The deployment ended with status ${String(dep.status).toLowerCase()}.`,
          );
        }
        meta.result = {
          ...(meta.result || {}),
          deployment: {
            id: dep.id,
            status: dep.status,
            url: dep.url || null,
            imageName: dep.imageName,
            environment: dep.environment,
          },
        };
        this.writePipelineMeta(pipeline.id, meta);
        this.writeStepLog(
          pipeline.id,
          `Deployment ${dep.id} is live${dep.url ? ` at ${dep.url}` : ''}${dep.imageName ? ` (image ${dep.imageName})` : ''}`,
        );
        return;
      } catch (err: any) {
        const message = String(err?.message || err);
        let previous: any = null;
        try {
          previous = await this.prisma.deployment.findFirst({
            where: {
              projectId,
              status: 'READY',
              imageName: { not: null },
              ...(meta.deploymentId
                ? { id: { not: meta.deploymentId } }
                : {}),
            },
            orderBy: { createdAt: 'desc' },
          });
        } catch {}
        const rollback = previous
          ? {
              available: true,
              deploymentId: previous.id,
              imageName: previous.imageName,
              url: previous.url || null,
            }
          : { available: false };
        meta.result = { ...(meta.result || {}), rollback };
        this.writePipelineMeta(pipeline.id, meta);
        const target = previous
          ? ` Rollback target: deployment ${String(previous.id).slice(0, 8)} (image ${previous.imageName}).`
          : ' Rollback target: no earlier successful deployment with a saved image was found.';
        this.writeStepLog(pipeline.id, `${message}${target}`);
        throw new Error(`${message}${target}`);
      }
    }

    if (step.key === 'health') {
      const deploymentId = meta.deploymentId;
      if (!deploymentId) {
        throw new Error(
          'No deployment was started by the previous step. Retry from step 1.',
        );
      }
      const dep = await this.prisma.deployment.findUnique({
        where: { id: deploymentId },
      });
      if (!dep) {
        throw new Error('The deployment record was not found. Retry from step 1.');
      }
      if (dep.status !== 'READY') {
        throw new Error(
          `The deployment is not ready (status ${String(dep.status).toLowerCase()}).`,
        );
      }
      const containerId =
        dep.containerId ||
        (Array.isArray(dep.containerIds) ? dep.containerIds[0] : null);
      if (!containerId) {
        throw new Error(
          'Health check failed: the deployment has no running container.',
        );
      }
      const inspect = await this.docker(
        ['inspect', '-f', '{{.State.Running}}', containerId],
        8000,
      );
      if (inspect.code !== 0 || inspect.stdout.trim() !== 'true') {
        throw new Error(
          `Health check failed: container ${containerId.slice(0, 12)} is not running.`,
        );
      }
      meta.result = {
        ...(meta.result || {}),
        health: {
          healthy: true,
          containerId,
          url: dep.url || null,
          checkedAt: new Date().toISOString(),
        },
      };
      this.writePipelineMeta(pipeline.id, meta);
      this.writeStepLog(
        pipeline.id,
        `Health check passed: container ${containerId.slice(0, 12)} is running${dep.url ? ` (${dep.url})` : ''}`,
      );
      return;
    }

    if (step.key === 'export') {
      const { columns, rows } = await this.collectReportData(meta, orgId);
      const format = String(meta.config.format || 'csv');
      let content: Buffer;
      let mime: string;
      let ext: string;
      if (format === 'json') {
        content = Buffer.from(
          JSON.stringify(
            {
              jobId: pipeline.id,
              source: meta.config.source,
              generatedAt: new Date().toISOString(),
              dateFrom: meta.config.dateFrom || null,
              dateTo: meta.config.dateTo || null,
              rowCount: rows.length,
              rows,
            },
            null,
            2,
          ),
          'utf8',
        );
        mime = 'application/json';
        ext = 'json';
      } else if (format === 'pdf') {
        content = this.buildPdfReport(
          `${meta.targetName || 'Report'} (${String(meta.config.source || '')})`,
          columns,
          rows,
        );
        mime = 'application/pdf';
        ext = 'pdf';
      } else {
        const esc = (v: any) => {
          const s = String(v ?? '');
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        };
        const csv =
          [
            columns.join(','),
            ...rows.map((r) =>
              columns.map((c) => esc((r as any)[c])).join(','),
            ),
          ].join('\r\n') + '\r\n';
        content = Buffer.from(csv, 'utf8');
        mime = 'text/csv';
        ext = 'csv';
      }
      const stamp = new Date()
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d+Z$/, 'Z');
      const safeSource =
        String(meta.config.source || 'report')
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'report';
      const fileName = `report-${safeSource}-${stamp}.${ext}`;
      fs.writeFileSync(path.join(dir, fileName), content);
      const artifact = {
        kind: 'report',
        fileName,
        source: meta.config.source,
        format,
        mime,
        sizeBytes: content.length,
        rowCount: rows.length,
      };
      meta.result = { ...(meta.result || {}), artifact };
      this.writePipelineMeta(pipeline.id, meta);
      this.writeStepLog(
        pipeline.id,
        `Report compiled from ${meta.config.source}: ${rows.length} row(s), ${content.length} bytes -> ${fileName}`,
      );
      return;
    }

    if (step.key === 'dispatch') {
      const targetUrl = String(meta.config.targetUrl || '');
      const payloadRaw = String(meta.config.payloadJson || '');
      if (!targetUrl || !payloadRaw) {
        throw new Error(
          'This job is missing its target URL or payload. Retry from step 1.',
        );
      }
      const markerPath = path.join(dir, 'dispatch-webhook.marker');
      if (fs.existsSync(markerPath)) {
        try {
          meta.result = {
            ...(meta.result || {}),
            dispatch: JSON.parse(fs.readFileSync(markerPath, 'utf8')),
          };
          this.writePipelineMeta(pipeline.id, meta);
        } catch {}
        this.writeStepLog(
          pipeline.id,
          `Webhook to ${targetUrl} was already delivered earlier: skipped`,
        );
        return;
      }
      const secret =
        process.env.WEBHOOK_SIGNING_SECRET ||
        process.env.JWT_SECRET ||
        'semay-dev-webhook-secret';
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = crypto
        .createHmac('sha256', secret)
        .update(`${timestamp}.${payloadRaw}`)
        .digest('hex');
      const idempotencyKey = `${pipeline.id}:dispatch`;
      const delays = [0, 1000, 3000];
      let lastError = '';
      let attempts = 0;
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (delays[attempt] > 0) {
          await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
        }
        attempts = attempt + 1;
        try {
          const res = await fetch(targetUrl, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-semay-signature': `sha256=${signature}`,
              'x-semay-timestamp': timestamp,
              'x-semay-event': 'durable_pipeline.webhook_dispatch',
              'idempotency-key': idempotencyKey,
              'user-agent': 'Semay-Durable-Pipelines/1.0',
            },
            body: payloadRaw,
            signal: AbortSignal.timeout(8000),
          });
          if (res.ok) {
            const dispatch = {
              url: targetUrl,
              status: res.status,
              attempts,
              idempotencyKey,
              deliveredAt: new Date().toISOString(),
            };
            meta.result = { ...(meta.result || {}), dispatch };
            this.writePipelineMeta(pipeline.id, meta);
            try {
              fs.writeFileSync(markerPath, JSON.stringify(dispatch, null, 2));
            } catch {}
            this.writeStepLog(
              pipeline.id,
              `Webhook delivered to ${targetUrl}: HTTP ${res.status} on attempt ${attempts} (idempotency key ${idempotencyKey})`,
            );
            return;
          }
          lastError = `HTTP ${res.status}`;
          if (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status)) {
            break;
          }
          this.writeStepLog(
            pipeline.id,
            `Webhook attempt ${attempts} to ${targetUrl} failed: HTTP ${res.status}`,
          );
        } catch (err: any) {
          lastError = err?.message || String(err);
          this.writeStepLog(
            pipeline.id,
            `Webhook attempt ${attempts} to ${targetUrl} failed: ${lastError}`,
          );
        }
      }
      throw new Error(
        `Could not deliver the webhook to ${targetUrl} after ${attempts} attempt(s): ${lastError || 'network error'}.`,
      );
    }

    if (step.key === 'notify') {
      await this.deliverPipelineMessage(
        pipeline,
        dir,
        meta,
        'SUCCEEDED',
        this.buildPipelineSummary(
          meta,
          steps,
          'SUCCEEDED',
          undefined,
          pipeline.id,
        ),
        'delivery',
      );
      return;
    }

    throw new Error(`Unsupported pipeline step "${step.key}".`);
  }

  private buildPipelineSummary(
    meta: PipelineMeta,
    steps: PipelineStepRecord[],
    status: string,
    error?: string,
    pipelineId?: string,
  ) {
    const lines: string[] = [];
    lines.push(`Job: ${meta.name}`);
    lines.push(`Type: ${PIPELINE_JOB_LABELS[meta.jobType] || meta.jobType}`);
    const targetLabels: Record<PipelineJobType, string> = {
      db_backup: 'Database',
      app_deploy: 'App',
      report_export: 'Report',
      webhook_dispatch: 'Webhook target',
    };
    if (meta.targetName) {
      lines.push(`${targetLabels[meta.jobType]}: ${meta.targetName}`);
    }
    const artifact = meta.result?.artifact || meta.result?.backup;
    if (artifact?.fileName) {
      lines.push(
        `${artifact.kind === 'report' ? 'Report file' : 'Backup file'}: ${artifact.fileName}`,
      );
    }
    if (artifact?.sizeMb !== undefined) {
      lines.push(`File size: ${artifact.sizeMb} MB`);
    }
    if (artifact?.rowCount !== undefined) {
      lines.push(`Rows: ${artifact.rowCount}`);
    }
    const deployment = meta.result?.deployment;
    if (deployment?.url) lines.push(`App URL: ${deployment.url}`);
    if (deployment?.status) {
      lines.push(`Deployment status: ${deployment.status}`);
      if (deployment.imageName) lines.push(`Image: ${deployment.imageName}`);
    }
    const rollback = meta.result?.rollback;
    if (meta.jobType === 'app_deploy' && rollback) {
      if (rollback.available) {
        lines.push(
          `Rollback target: deployment ${String(rollback.deploymentId || '').slice(0, 8)} (image ${rollback.imageName || 'unknown'})`,
        );
      } else {
        lines.push(
          'Rollback target: none (no earlier successful deployment with a saved image was found)',
        );
      }
    }
    const dispatch = meta.result?.dispatch;
    if (meta.jobType === 'webhook_dispatch' && dispatch) {
      lines.push(
        `Webhook: ${dispatch.url} answered HTTP ${dispatch.status} on attempt ${dispatch.attempts}`,
      );
      lines.push(`Idempotency key: ${dispatch.idempotencyKey}`);
    }
    lines.push(`Status: ${status}`);
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      lines.push(
        `Step ${i + 1} (${s.name}): ${s.status}${s.error ? ` - ${s.error}` : ''}`,
      );
    }
    if (pipelineId) {
      const base = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/api/v1/platform/pipelines/${pipelineId}`;
      if (artifact?.fileName) lines.push(`Download file: ${base}/artifact`);
      lines.push(`Result JSON: ${base}/result`);
    }
    if (error) lines.push(`Error: ${error}`);
    return lines.join('\n');
  }

  /** Real rows for a report export, scoped to the workspace and date range. */
  private async collectReportData(meta: PipelineMeta, orgId?: string) {
    const uid = meta.requestedBy || '';
    const source = String(meta.config.source || '');
    const range: any = {};
    if (meta.config.dateFrom) range.gte = new Date(meta.config.dateFrom);
    if (meta.config.dateTo) range.lte = new Date(meta.config.dateTo);
    const dateWhere = Object.keys(range).length ? { createdAt: range } : {};
    const iso = (d: any) =>
      d instanceof Date ? d.toISOString() : d ? String(d) : '';

    if (source === 'projects') {
      const rows = await this.prisma.project.findMany({
        where: { ...workspaceWhere(uid, orgId), ...dateWhere },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          id: true,
          name: true,
          framework: true,
          status: true,
          branch: true,
          repositoryUrl: true,
          createdAt: true,
        },
      });
      return {
        columns: [
          'id',
          'name',
          'framework',
          'status',
          'branch',
          'repositoryUrl',
          'createdAt',
        ],
        rows: rows.map((r) => ({
          id: r.id,
          name: r.name,
          framework: r.framework || '',
          status: r.status,
          branch: r.branch || '',
          repositoryUrl: r.repositoryUrl || '',
          createdAt: iso(r.createdAt),
        })),
      };
    }
    if (source === 'deployments') {
      const rows = await this.prisma.deployment.findMany({
        where: { project: workspaceWhere(uid, orgId), ...dateWhere },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          id: true,
          status: true,
          environment: true,
          branch: true,
          commitHash: true,
          url: true,
          createdAt: true,
          project: { select: { name: true } },
        },
      });
      return {
        columns: [
          'id',
          'appName',
          'environment',
          'status',
          'branch',
          'commitHash',
          'url',
          'createdAt',
        ],
        rows: rows.map((r) => ({
          id: r.id,
          appName: r.project?.name || '',
          environment: r.environment || '',
          status: r.status,
          branch: r.branch || '',
          commitHash: r.commitHash || '',
          url: r.url || '',
          createdAt: iso(r.createdAt),
        })),
      };
    }
    if (source === 'databases') {
      const rows = await this.prisma.databaseInstance.findMany({
        where: { ...workspaceWhere(uid, orgId), ...dateWhere },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          id: true,
          name: true,
          type: true,
          engineVersion: true,
          status: true,
          dbName: true,
          region: true,
          lastBackupAt: true,
          createdAt: true,
        },
      });
      return {
        columns: [
          'id',
          'name',
          'type',
          'engineVersion',
          'status',
          'dbName',
          'region',
          'lastBackupAt',
          'createdAt',
        ],
        rows: rows.map((r) => ({
          id: r.id,
          name: r.name,
          type: r.type,
          engineVersion: r.engineVersion || '',
          status: r.status,
          dbName: r.dbName,
          region: r.region || '',
          lastBackupAt: iso(r.lastBackupAt),
          createdAt: iso(r.createdAt),
        })),
      };
    }
    if (source === 'backups') {
      const rows = await this.prisma.databaseBackup.findMany({
        where: { database: workspaceWhere(uid, orgId), ...dateWhere },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          id: true,
          name: true,
          status: true,
          storageKey: true,
          sizeMb: true,
          createdAt: true,
          database: { select: { name: true } },
        },
      });
      return {
        columns: [
          'id',
          'databaseName',
          'name',
          'status',
          'storageKey',
          'sizeMb',
          'createdAt',
        ],
        rows: rows.map((r) => ({
          id: r.id,
          databaseName: r.database?.name || '',
          name: r.name || '',
          status: r.status,
          storageKey: r.storageKey || '',
          sizeMb: r.sizeMb ?? '',
          createdAt: iso(r.createdAt),
        })),
      };
    }
    if (source === 'audit_logs') {
      const rows = await this.prisma.auditLog.findMany({
        where: {
          ...(orgId ? { organizationId: orgId } : { actorUserId: uid }),
          ...dateWhere,
        },
        orderBy: { createdAt: 'desc' },
        take: 5000,
        select: {
          id: true,
          category: true,
          action: true,
          title: true,
          subtitle: true,
          actorEmail: true,
          createdAt: true,
        },
      });
      return {
        columns: [
          'id',
          'category',
          'action',
          'title',
          'subtitle',
          'actorEmail',
          'createdAt',
        ],
        rows: rows.map((r) => ({
          id: r.id,
          category: r.category,
          action: r.action,
          title: r.title,
          subtitle: r.subtitle || '',
          actorEmail: r.actorEmail || '',
          createdAt: iso(r.createdAt),
        })),
      };
    }
    throw new Error(`Unsupported report source "${source}".`);
  }

  /** Small valid PDF (Helvetica, A4 pages) with the report rows as text lines. */
  private buildPdfReport(
    title: string,
    columns: string[],
    rows: Array<Record<string, any>>,
  ): Buffer {
    const esc = (s: string) =>
      s
        .replace(/[^\x20-\x7E]/g, '?')
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
    const short = (v: any, max = 220) =>
      String(v ?? '').replace(/\s+/g, ' ').slice(0, max);
    const lines: string[] = [
      title,
      `Generated: ${new Date().toISOString()}`,
      `Rows: ${rows.length}`,
      '',
    ];
    for (const row of rows) {
      lines.push(columns.map((c) => short(row[c])).join(' | '));
    }
    const maxLines = 46;
    const pages: string[][] = [];
    for (let i = 0; i < lines.length; i += maxLines) {
      pages.push(lines.slice(i, i + maxLines));
    }
    if (pages.length === 0) pages.push(['']);
    const objects: string[] = [];
    const firstPageId = 4;
    const pageIds = pages.map((_, i) => firstPageId + i * 2);
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
    pages.forEach((pageLines, i) => {
      const pageId = pageIds[i];
      const contentId = pageId + 1;
      const stream = pageLines
        .map((line, idx) => {
          const fontSize = i === 0 && idx === 0 ? 14 : 9;
          const y = 800 - idx * 16;
          return `BT /F1 ${fontSize} Tf 40 ${y} Td (${esc(line)}) Tj ET`;
        })
        .join('\n');
      objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
      objects[contentId] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
    });
    const total = objects.length;
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (let id = 1; id < total; id++) {
      offsets[id] = Buffer.byteLength(pdf, 'latin1');
      pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
    }
    const xrefOffset = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let id = 1; id < total; id++) {
      pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(pdf, 'latin1');
  }

  /**
   * Sends a result or failure message by email and/or webhook. Each channel
   * has its own marker file, so a retry after a crash never sends twice.
   */
  private async deliverPipelineMessage(
    pipeline: { id: string; name: string; organizationId?: string | null },
    dir: string,
    meta: PipelineMeta,
    status: 'SUCCEEDED' | 'FAILED',
    summary: string,
    markerPrefix: string,
  ) {
    const recipient = meta.recipientEmail;
    const webhookUrl = meta.webhookUrl;
    if (!recipient && !webhookUrl) {
      this.writeStepLog(
        pipeline.id,
        'No recipient email or webhook URL: nothing was sent',
      );
      return;
    }
    const runName = meta.name || pipeline.name;
    const baseUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/api/v1/platform/pipelines/${pipeline.id}`;
    const downloadUrl = `${baseUrl}/artifact`;
    const resultUrl = `${baseUrl}/result`;

    if (recipient) {
      if (!this.email) {
        throw new Error('Email service is not available');
      }
      const marker = path.join(dir, `${markerPrefix}-email.marker`);
      if (fs.existsSync(marker)) {
        this.writeStepLog(
          pipeline.id,
          `Email to ${recipient} was already sent earlier: skipped`,
        );
      } else {
        const subject =
          status === 'SUCCEEDED'
            ? `Semay job finished: ${runName}`
            : `Semay job failed: ${runName}`;
        await this.email.sendPipelineDeliveryEmail(
          recipient,
          runName,
          subject,
          `${summary}\n\nResult JSON: ${resultUrl}`,
          pipeline.id,
        );
        try {
          fs.writeFileSync(marker, new Date().toISOString());
        } catch {}
        this.writeStepLog(pipeline.id, `Email sent to ${recipient}`);
      }
    }

    if (webhookUrl) {
      const marker = path.join(dir, `${markerPrefix}-webhook.marker`);
      if (fs.existsSync(marker)) {
        this.writeStepLog(
          pipeline.id,
          `Webhook to ${webhookUrl} was already sent earlier: skipped`,
        );
      } else {
        await this.sendWebhook(webhookUrl, {
          event: status === 'SUCCEEDED' ? 'job_finished' : 'job_failed',
          runId: pipeline.id,
          name: runName,
          jobType: meta.jobType,
          targetId: meta.targetId,
          targetName: meta.targetName,
          status,
          summary,
          result: meta.result || null,
          downloadUrl,
          resultUrl,
          finishedAt: new Date().toISOString(),
        });
        try {
          fs.writeFileSync(marker, new Date().toISOString());
        } catch {}
        this.writeStepLog(pipeline.id, `Webhook delivered to ${webhookUrl}`);
      }
    }
  }

  private writePipelineResultFile(
    pipeline: { id: string; name: string },
    meta: PipelineMeta,
    steps: PipelineStepRecord[],
    status: string,
    error?: string,
  ) {
    try {
      const dir = this.pipelineDir(pipeline.id);
      fs.mkdirSync(dir, { recursive: true });
      const result = {
        jobId: pipeline.id,
        name: meta.name || pipeline.name,
        jobType: meta.jobType,
        targetId: meta.targetId,
        targetName: meta.targetName,
        status,
        error: error || null,
        finishedAt: new Date().toISOString(),
        result: meta.result || null,
        steps: steps.map((s) => ({
          key: s.key,
          name: s.name,
          status: s.status,
          durationMs: s.durationMs,
          ...(s.error ? { error: s.error } : {}),
        })),
      };
      fs.writeFileSync(
        path.join(dir, 'result.json'),
        JSON.stringify(result, null, 2),
      );
    } catch {}
  }

  private writeStepLog(pipelineId: string, line: string) {
    try {
      const dir = this.pipelineDir(pipelineId);
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(
        path.join(dir, 'steps.log'),
        `${new Date().toISOString()} ${line}\n`,
      );
    } catch {}
  }

  private readPipelineLog(pipelineId: string): string {
    try {
      const raw = fs.readFileSync(
        path.join(this.pipelineDir(pipelineId), 'steps.log'),
        'utf8',
      );
      return raw.trimEnd().split('\n').slice(-80).join('\n');
    } catch {
      return '';
    }
  }

  // 10. Private Link & Media Optimizer
  private readonly mediaCacheRoot = path.resolve(
    process.cwd(),
    'data',
    'media-cache',
  );

  private isPrivateOrInternalIp(ip: string): boolean {
    const h = ip.toLowerCase().trim().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (h.startsWith('::ffff:')) return this.isPrivateOrInternalIp(h.slice(7));
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h)) {
      const parts = h.split('.').map((p) => Number(p));
      if (parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;
      if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
      if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT
      if (parts[0] === 169 && parts[1] === 254) return true; // link-local
      if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
      if (parts[0] === 192 && parts[1] === 168) return true;
      if (parts[0] >= 224) return true; // multicast and reserved
      return false;
    }
    if (h === '::' || h === '::1') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(h)) return true; // fc00::/7
    if (/^fe[89ab][0-9a-f]:/.test(h)) return true; // fe80::/10
    return false;
  }

  private isPrivateOrInternalHost(host: string): boolean {
    const h = host.toLowerCase().trim().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (
      h === 'localhost' ||
      h.endsWith('.localhost') ||
      h.endsWith('.local') ||
      h.endsWith('.internal')
    ) {
      return true;
    }
    if (this.isPrivateOrInternalIp(h)) return true;
    // A single-label name is an internal host name, not a public domain.
    if (!h.includes('.') && !h.includes(':')) return true;
    return false;
  }

  /** Resolves a host name and blocks it when any answer is a private IP. */
  private async hostResolvesToPrivate(host: string): Promise<boolean> {
    if (this.isPrivateOrInternalHost(host)) return true;
    try {
      const addrs = await dnsPromises.lookup(host, { all: true });
      if (!addrs || addrs.length === 0) return false;
      return addrs.some((a) => this.isPrivateOrInternalIp(a.address));
    } catch {
      return false;
    }
  }

  private async assertSafeWebhookUrl(raw?: string): Promise<string | null> {
    const value = raw?.trim();
    if (!value) return null;
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new BadRequestException(
        'Enter a valid webhook URL starting with https://',
      );
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('The webhook URL must start with https://');
    }
    const host = parsed.hostname.toLowerCase();
    if (this.isPrivateOrInternalHost(host)) {
      throw new BadRequestException(
        'Private or internal webhook hosts are not allowed.',
      );
    }
    try {
      const addrs = await dnsPromises.lookup(host, { all: true });
      if (
        addrs.length === 0 ||
        addrs.some((a) => this.isPrivateOrInternalIp(a.address))
      ) {
        throw new BadRequestException(
          'Private or internal webhook hosts are not allowed.',
        );
      }
    } catch (err: any) {
      if (err instanceof BadRequestException) throw err;
      // DNS failure: keep the URL; delivery will report the error.
    }
    return parsed.toString();
  }

  private async sendWebhook(url: string, payload: any) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err: any) {
      throw new Error(
        err?.name === 'TimeoutError'
          ? 'Could not send the alert webhook: the request timed out.'
          : 'Could not send the alert webhook: network error.',
      );
    }
    if (!res.ok) {
      throw new Error(`The alert webhook answered HTTP ${res.status}.`);
    }
  }

  private async detectOutboundIp(timeoutMs = 4000): Promise<string | null> {
    const endpoints: Array<{ url: string; parse: (text: string) => string }> =
      [
        {
          url: 'https://api.ipify.org?format=json',
          parse: (t) => {
            try {
              return String(JSON.parse(t)?.ip || '');
            } catch {
              return '';
            }
          },
        },
        { url: 'https://icanhazip.com', parse: (t) => t.trim() },
        { url: 'https://ifconfig.me/ip', parse: (t) => t.trim() },
      ];
    for (const ep of endpoints) {
      try {
        const res = await fetch(ep.url, {
          signal: AbortSignal.timeout(timeoutMs),
          headers: { accept: 'application/json, text/plain' },
        });
        if (!res.ok) continue;
        const ip = ep.parse(await res.text()).trim();
        const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(ip);
        const isIpv6 = /^[0-9a-fA-F:]{3,45}$/.test(ip) && ip.includes(':');
        if (isIpv4 || isIpv6) return ip;
      } catch {
        // Try the next service.
      }
    }
    return null;
  }

  async listNetworkAndMedia(userId: string, organizationId?: string) {
    const scope = this.orgWhere(organizationId);
    const [projects, links, mediaDomains, outboundIp] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.privateLinkConfig.findMany({
        where: scope,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.mediaDomainRule.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
      }),
      this.detectOutboundIp(2500),
    ]);
    return { projects, links, mediaDomains, outboundIp };
  }

  async upsertPrivateLink(
    userId: string,
    organizationId: string | undefined,
    dto: { projectId: string; webhookUrl?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    const webhookUrl = await this.assertSafeWebhookUrl(dto.webhookUrl);
    const staticIp = await this.detectOutboundIp();
    if (!staticIp) {
      throw new ServiceUnavailableException(
        'Could not detect the outbound IP of the server. Check the internet connection and try again.',
      );
    }
    const previous = await this.prisma.privateLinkConfig.findUnique({
      where: { projectId: project.id },
    });
    const result = await this.prisma.privateLinkConfig.upsert({
      where: { projectId: project.id },
      create: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        staticIp,
        webhookUrl: webhookUrl || null,
      },
      update: {
        staticIp,
        projectName: project.name,
        webhookUrl: webhookUrl ?? undefined,
      },
    });
    // Notify when the tracked outbound IP changed.
    if (
      previous &&
      previous.staticIp !== staticIp &&
      (webhookUrl || previous.webhookUrl)
    ) {
      const target = webhookUrl || previous.webhookUrl;
      if (target) {
        void this.sendWebhook(target, {
          event: 'outbound_ip_changed',
          projectName: project.name,
          previousIp: previous.staticIp,
          currentIp: staticIp,
          at: new Date().toISOString(),
        }).catch(() => {});
      }
    }
    return result;
  }

  async deletePrivateLink(id: string, organizationId?: string) {
    const existing = await this.prisma.privateLinkConfig.findUnique({
      where: { id },
    });
    this.assertWorkspaceRecord(existing, organizationId, 'Private link config');
    await this.prisma.privateLinkConfig.delete({ where: { id } });
    return { deleted: true };
  }

  async addMediaDomain(
    organizationId: string | undefined,
    dto: { hostname: string; maxWidth?: number },
  ) {
    let raw = dto.hostname.trim().toLowerCase();
    if (raw.includes('://')) {
      try {
        raw = new URL(raw).hostname.toLowerCase();
      } catch {
        throw new BadRequestException('Enter a valid domain, for example cdn.myshop.com');
      }
    }
    const hostname = raw.replace(/\/+$/, '');
    if (!/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(hostname)) {
      throw new BadRequestException(
        'Enter a valid domain, for example cdn.myshop.com',
      );
    }
    if (
      this.isPrivateOrInternalHost(hostname) ||
      (await this.hostResolvesToPrivate(hostname))
    ) {
      throw new BadRequestException(
        'Private or internal hostnames are not allowed.',
      );
    }
    const existing = await this.prisma.mediaDomainRule.findFirst({
      where: { organizationId: organizationId ?? null, hostname },
    });
    if (existing) {
      throw new BadRequestException(`Domain '${hostname}' is already on the list.`);
    }
    return this.prisma.mediaDomainRule.create({
      data: {
        organizationId: organizationId ?? null,
        hostname,
        maxWidth: dto.maxWidth || 1920,
      },
    });
  }

  async deleteMediaDomain(id: string, organizationId?: string) {
    const existing = await this.prisma.mediaDomainRule.findUnique({
      where: { id },
    });
    this.assertWorkspaceRecord(existing, organizationId, 'Media domain rule');
    await this.prisma.mediaDomainRule.delete({ where: { id } });
    try {
      fs.rmSync(path.join(this.mediaCacheRoot, id), {
        recursive: true,
        force: true,
      });
    } catch {}
    return { deleted: true };
  }

  /**
   * Downloads an image with SSRF protection: https only, host must resolve to
   * a public IP, the host must be on the allowed list, redirects are checked
   * hop by hop, and the body is capped at 15 MB.
   */
  private async fetchAllowedImage(
    startUrl: string,
    allowedHost: string,
    allowSubdomains: boolean,
  ): Promise<{ buffer: Buffer; finalUrl: string }> {
    let currentUrl = startUrl;
    for (let hop = 0; hop < 5; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(currentUrl);
      } catch {
        throw new BadRequestException(
          'Enter a full image URL that starts with https://',
        );
      }
      if (parsed.protocol !== 'https:') {
        throw new BadRequestException('Only https image URLs are allowed.');
      }
      const host = parsed.hostname.toLowerCase();
      if (await this.hostResolvesToPrivate(host)) {
        throw new ForbiddenException(
          'Private or internal hostnames are not allowed.',
        );
      }
      const allowed =
        host === allowedHost ||
        (allowSubdomains && host.endsWith(`.${allowedHost}`));
      if (!allowed) {
        throw new ForbiddenException(
          `Domain '${host}' is not allowed. Add '${host}' to the list first, or use an image from '${allowedHost}'.`,
        );
      }
      let res: Response;
      try {
        res = await fetch(currentUrl, {
          signal: AbortSignal.timeout(15000),
          redirect: 'manual',
          headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
        });
      } catch (err: any) {
        const msg =
          err?.name === 'TimeoutError' || err?.name === 'AbortError'
            ? 'The image server took too long to answer'
            : err?.message || 'Could not download the image';
        throw new BadRequestException(msg);
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new BadRequestException('Redirect without location.');
        const next = new URL(loc, currentUrl);
        if (next.protocol !== 'https:') {
          throw new BadRequestException('Redirects must stay on https.');
        }
        currentUrl = next.toString();
        continue;
      }
      if (!res.ok) {
        throw new BadRequestException(
          `The image server answered HTTP ${res.status}`,
        );
      }
      const type = (res.headers.get('content-type') || '').toLowerCase();
      if (!type.startsWith('image/')) {
        throw new BadRequestException('The URL does not point to an image');
      }
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 15 * 1024 * 1024) {
        throw new BadRequestException('The image is larger than 15 MB');
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > 15 * 1024 * 1024) {
        throw new BadRequestException('The image is larger than 15 MB');
      }
      return { buffer, finalUrl: currentUrl };
    }
    throw new BadRequestException('Too many redirects.');
  }

  /** Fetch a real picture from an allowed domain and convert it with sharp. */
  async optimizeMedia(
    id: string,
    organizationId: string | undefined,
    dto: { imageUrl: string; format?: string },
  ) {
    const rule = await this.prisma.mediaDomainRule.findUnique({
      where: { id },
    });
    this.assertWorkspaceRecord(rule, organizationId, 'Media domain rule');

    const imageUrl = (dto.imageUrl || '').trim();
    let parsed: URL;
    try {
      parsed = new URL(imageUrl);
    } catch {
      throw new BadRequestException(
        'Enter a full image URL that starts with http:// or https://',
      );
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('Only https image URLs are allowed.');
    }
    const host = parsed.hostname.toLowerCase();
    if (this.isPrivateOrInternalHost(host)) {
      throw new BadRequestException('Private or internal hostnames are not allowed.');
    }
    const allowed = host === rule!.hostname || host.endsWith(`.${rule!.hostname}`);
    if (!allowed) {
      throw new BadRequestException(
        `Domain '${host}' is not allowed. Add '${host}' to the list first, or use an image from '${rule!.hostname}'.`,
      );
    }

    const started = Date.now();
    const fetched = await this.fetchAllowedImage(
      parsed.toString(),
      rule!.hostname,
      true,
    );
    const buffer = fetched.buffer;

    const usable = ['webp', 'avif', 'jpeg', 'png'];
    const requested = (dto.format || '').toLowerCase();
    const format =
      requested && usable.includes(requested)
        ? requested
        : (rule!.formats || []).find((f) => usable.includes(f)) || 'webp';
    const mime = format === 'jpeg' ? 'image/jpeg' : `image/${format}`;
    try {
      const image = sharp(buffer, { limitInputPixels: 60_000_000 }).rotate();
      const meta = await image.metadata();
      const pipeline = image.resize({
        width: rule!.maxWidth,
        withoutEnlargement: true,
      });
      let out: { data: Buffer; info: sharp.OutputInfo };
      if (format === 'avif') {
        out = await pipeline
          .avif({ quality: 50, effort: 4 })
          .toBuffer({ resolveWithObject: true });
      } else if (format === 'webp') {
        out = await pipeline
          .webp({ quality: 80 })
          .toBuffer({ resolveWithObject: true });
      } else if (format === 'png') {
        out = await pipeline
          .png({ compressionLevel: 9 })
          .toBuffer({ resolveWithObject: true });
      } else {
        out = await pipeline
          .jpeg({ quality: 80, mozjpeg: true })
          .toBuffer({ resolveWithObject: true });
      }
      const optimized = out.data;
      const cacheDir = path.join(this.mediaCacheRoot, rule!.id);
      fs.mkdirSync(cacheDir, { recursive: true });
      const hash = crypto
        .createHash('sha1')
        .update(imageUrl)
        .update(format)
        .update(String(rule!.maxWidth))
        .digest('hex')
        .slice(0, 16);
      const fileName = `${hash}.${format === 'jpeg' ? 'jpg' : format}`;
      fs.writeFileSync(path.join(cacheDir, fileName), optimized);
      const savedPercent =
        buffer.length > 0
          ? Math.round((1 - optimized.length / buffer.length) * 1000) / 10
          : 0;
      return {
        rule: {
          id: rule!.id,
          hostname: rule!.hostname,
          format,
          maxWidth: rule!.maxWidth,
        },
        imageUrl,
        format,
        mime,
        originalBytes: buffer.length,
        optimizedBytes: optimized.length,
        savedPercent,
        originalWidth: meta.width ?? null,
        originalHeight: meta.height ?? null,
        width: out.info.width,
        height: out.info.height,
        durationMs: Date.now() - started,
        cachedFile: fileName,
        dataUrl:
          optimized.length <= 3 * 1024 * 1024
            ? `data:${mime};base64,${optimized.toString('base64')}`
            : null,
      };
    } catch (err: any) {
      throw new BadRequestException(
        'The image could not be processed. Check that the file is a valid image.',
      );
    }
  }

  async optimizeMediaDirect(
    organizationId: string | undefined,
    url: string,
    requestedWidth: number | undefined,
    requestedFormat: string | undefined,
  ): Promise<{ buffer: Buffer; mime: string; cacheControl: string }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Enter a full image URL that starts with https://');
    }
    if (parsed.protocol !== 'https:') {
      throw new BadRequestException('Only https image URLs are allowed.');
    }
    const host = parsed.hostname.toLowerCase();
    if (this.isPrivateOrInternalHost(host)) {
      throw new ForbiddenException('Private or internal hostnames are not allowed.');
    }

    const rules = await this.prisma.mediaDomainRule.findMany({
      where: { organizationId: organizationId ?? null },
    });
    const rule = rules.find(
      (r) => host === r.hostname || host.endsWith(`.${r.hostname}`),
    );
    if (!rule) {
      throw new ForbiddenException(
        `Domain '${host}' is not allowed. Add it to the allowed domains list first.`,
      );
    }

    const format = (requestedFormat || 'webp').toLowerCase();
    if (!['webp', 'avif'].includes(format)) {
      throw new BadRequestException('Format must be webp or avif.');
    }
    const width = Math.min(
      Math.max(64, Number(requestedWidth) || rule.maxWidth),
      rule.maxWidth,
    );

    // Safe fetch with DNS, redirect and domain validation.
    const started = Date.now();
    const fetched = await this.fetchAllowedImage(
      parsed.toString(),
      rule.hostname,
      true,
    );
    const buffer = fetched.buffer;
    const currentUrl = fetched.finalUrl;

    const mime = format === 'avif' ? 'image/avif' : 'image/webp';
    const cacheDir = path.join(this.mediaCacheRoot, rule.id, 'direct');
    fs.mkdirSync(cacheDir, { recursive: true });
    const hash = crypto
      .createHash('sha256')
      .update(currentUrl)
      .update(String(width))
      .update(format)
      .digest('hex')
      .slice(0, 24);
    const fileName = `${hash}.${format}`;
    const filePath = path.join(cacheDir, fileName);
    if (fs.existsSync(filePath)) {
      const cached = fs.readFileSync(filePath);
      return {
        buffer: cached,
        mime,
        cacheControl: 'public, max-age=31536000, immutable',
      };
    }

    try {
      const image = sharp(buffer, { limitInputPixels: 60_000_000 }).rotate();
      const pipeline = image.resize({ width, withoutEnlargement: true });
      let out: Buffer;
      if (format === 'avif') {
        out = await pipeline.avif({ quality: 50, effort: 4 }).toBuffer();
      } else {
        out = await pipeline.webp({ quality: 80 }).toBuffer();
      }
      fs.writeFileSync(filePath, out);
      return {
        buffer: out,
        mime,
        cacheControl: 'public, max-age=31536000, immutable',
      };
    } catch (err: any) {
      throw new BadRequestException(
        'The image could not be processed. Check that the file is a valid image.',
      );
    }
  }

  // 11. Help Desk (Support)
  async listSupportTickets(userId: string, organizationId?: string) {
    return this.prisma.supportTicket.findMany({
      where: organizationId ? { organizationId } : { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createSupportTicket(
    userId: string,
    organizationId: string | undefined,
    dto: {
      subject: string;
      description: string;
      deploymentId?: string;
      priority?: string;
    },
  ) {
    return this.prisma.supportTicket.create({
      data: {
        organizationId: organizationId ?? null,
        userId,
        subject: dto.subject.trim(),
        description: dto.description.trim(),
        deploymentId: dto.deploymentId?.trim() || null,
        priority: (dto.priority || 'NORMAL').toUpperCase(),
      },
    });
  }

  // 12. Public runtime evaluation for Feature Toggles
  async evaluatePublicToggles(projectId: string, identifier?: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const toggles = await this.prisma.featureToggle.findMany({
      where: { projectId: project.id },
      orderBy: { key: 'asc' },
    });
    const who = (identifier || '').trim().toLowerCase();
    const values: Record<string, boolean> = {};
    for (const toggle of toggles) {
      let enabled = false;
      if (toggle.enabled) {
        if (
          who &&
          (toggle.targetEmails || []).some(
            (email) => email.trim().toLowerCase() === who,
          )
        ) {
          enabled = true;
        } else if (toggle.rolloutPercent >= 100) {
          enabled = true;
        } else if (toggle.rolloutPercent > 0) {
          const hash = crypto
            .createHash('sha256')
            .update(`${toggle.key}:${who || 'anonymous'}`)
            .digest();
          const bucket = hash.readUInt32BE(0) % 100;
          enabled = bucket < toggle.rolloutPercent;
        }
      }
      values[toggle.key] = enabled;
    }

    return {
      projectId: project.id,
      projectName: project.name,
      identifier: identifier || null,
      toggles: values,
    };
  }
}
