import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  BadGatewayException,
  ServiceUnavailableException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import sharp from 'sharp';
import * as crypto from 'crypto';
import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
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

type PipelineStepKey = 'prepare' | 'checkpoint' | 'result' | 'notify';

export interface PipelineStepRecord {
  [key: string]: any;
  key: PipelineStepKey;
  name: string;
  status: string;
  durationMs: number;
  error?: string;
}

/** Steps a user can put in a durable pipeline. Order is chosen per run. */
const PIPELINE_STEP_CATALOG: Record<PipelineStepKey, { name: string; description: string }> = {
  prepare: {
    name: 'Prepare Payload',
    description: 'Writes payload.json with the run name and the recipient.',
  },
  checkpoint: {
    name: 'Write Checkpoint',
    description: 'Saves how far the run got in checkpoint.json.',
  },
  result: {
    name: 'Save Result File',
    description: 'Writes result.json with the status of every step.',
  },
  notify: {
    name: 'Deliver Notification',
    description: 'Sends the result email to the run recipient.',
  },
};

const DEFAULT_PIPELINE_STEP_KEYS: PipelineStepKey[] = [
  'prepare',
  'checkpoint',
  'notify',
];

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
    dto: { name: string; steps?: string[]; simulateFailStep3?: boolean },
    recipientEmail?: string,
  ) {
    const keys = this.resolvePipelineStepKeys(dto.steps);
    const pipeline = await this.prisma.durablePipeline.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        status: 'QUEUED',
        steps: keys.map((key) => ({
          key,
          name: PIPELINE_STEP_CATALOG[key].name,
          status: 'PENDING',
          durationMs: 0,
        })),
      },
    });
    this.writePipelineMeta(pipeline.id, {
      name: pipeline.name,
      recipientEmail: recipientEmail || null,
      simulateFail: Boolean(dto.simulateFailStep3),
    });
    this.writeStepLog(
      pipeline.id,
      `Run queued with ${keys.length} step(s): ${keys.map((k) => PIPELINE_STEP_CATALOG[k].name).join(' -> ')}`,
    );
    this.kickPipelineWorker();
    return this.withPipelineDetails(pipeline);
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
    const steps = this.normalizeSteps(pipe.steps);
    const resumeAt = steps.findIndex((s) => s.status !== 'SUCCEEDED');
    if (resumeAt === -1) return this.withPipelineDetails(pipe);

    // Only the unfinished steps go back to PENDING. The steps that already
    // succeeded keep their status, so the retry skips them.
    for (let i = resumeAt; i < steps.length; i++) {
      steps[i] = { ...steps[i], status: 'PENDING', error: undefined };
    }
    const updated = await this.prisma.durablePipeline.update({
      where: { id },
      data: { status: 'QUEUED', steps },
    });
    // A retry runs for real, so the "fail on purpose" test option is turned off.
    this.setPipelineSimulateFail(id, false);
    this.writeStepLog(
      id,
      `Retry queued from step ${resumeAt + 1} (${steps[resumeAt].name})`,
    );
    this.kickPipelineWorker();
    return this.withPipelineDetails(updated);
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

  private resolvePipelineStepKeys(raw?: string[]): PipelineStepKey[] {
    const keys = (
      Array.isArray(raw) && raw.length > 0
        ? raw.map((k) => String(k).toLowerCase())
        : DEFAULT_PIPELINE_STEP_KEYS
    ) as string[];
    if (keys.length > 8) {
      throw new BadRequestException('A pipeline run can have at most 8 steps.');
    }
    const seen = new Set<string>();
    for (const key of keys) {
      if (!Object.prototype.hasOwnProperty.call(PIPELINE_STEP_CATALOG, key)) {
        throw new BadRequestException(
          `Unknown pipeline step '${key}'. Use: ${Object.keys(PIPELINE_STEP_CATALOG).join(', ')}.`,
        );
      }
      if (seen.has(key)) {
        throw new BadRequestException(
          `Step '${key}' can only be used once in a run.`,
        );
      }
      seen.add(key);
    }
    return keys as PipelineStepKey[];
  }

  /** Saved step list of a run, in the order the steps execute. */
  private normalizeSteps(raw: unknown): PipelineStepRecord[] {
    const list = Array.isArray(raw)
      ? (raw as Array<Record<string, any>>)
      : [];
    if (list.length === 0) {
      return DEFAULT_PIPELINE_STEP_KEYS.map((key) => ({
        key,
        name: PIPELINE_STEP_CATALOG[key].name,
        status: 'PENDING',
        durationMs: 0,
      }));
    }
    const legacyKeys: PipelineStepKey[] = ['prepare', 'checkpoint', 'notify'];
    return list.map((s, i) => {
      const rawKey = String(s?.key || '');
      const key = (
        Object.prototype.hasOwnProperty.call(PIPELINE_STEP_CATALOG, rawKey)
          ? rawKey
          : legacyKeys[i] || 'notify'
      ) as PipelineStepKey;
      return {
        key,
        name: PIPELINE_STEP_CATALOG[key].name,
        status: String(s?.status || 'PENDING'),
        durationMs: Number(s?.durationMs) || 0,
        ...(s?.error ? { error: String(s.error) } : {}),
      };
    });
  }

  private withPipelineDetails(run: { id: string; steps: unknown }) {
    return {
      ...run,
      steps: this.normalizeSteps(run.steps),
      log: this.readPipelineLog(run.id),
    };
  }

  private pipelineDir(id: string) {
    return path.resolve(this.computeRoot, 'pipelines', id);
  }

  private writePipelineMeta(
    id: string,
    meta: { name: string; recipientEmail: string | null; simulateFail: boolean },
  ) {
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

  private readPipelineMeta(id: string): {
    name: string;
    recipientEmail: string | null;
    simulateFail: boolean;
  } {
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.join(this.pipelineDir(id), 'run.json'), 'utf8'),
      );
      return {
        name: String(raw?.name || ''),
        recipientEmail: raw?.recipientEmail ? String(raw.recipientEmail) : null,
        simulateFail: Boolean(raw?.simulateFail),
      };
    } catch {
      return { name: '', recipientEmail: null, simulateFail: false };
    }
  }

  private setPipelineSimulateFail(id: string, simulateFail: boolean) {
    const meta = this.readPipelineMeta(id);
    this.writePipelineMeta(id, { ...meta, simulateFail });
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
    const steps = this.normalizeSteps(saved.steps);
    const start = steps.findIndex((s) => s.status !== 'SUCCEEDED');
    if (start === -1) {
      await this.prisma.durablePipeline.update({
        where: { id: saved.id },
        data: { status: 'SUCCEEDED', steps },
      });
      this.writeStepLog(saved.id, 'Run finished: SUCCEEDED');
      return;
    }
    if (start > 0) {
      this.writeStepLog(
        saved.id,
        `Continuing from step ${start + 1} (${steps[start].name}); ${start} step(s) already saved`,
      );
    }
    const lastIndex = steps.length - 1;

    for (let i = start; i < steps.length; i++) {
      const startedAt = Date.now();
      try {
        await this.runPipelineStep(
          i,
          steps,
          dir,
          saved,
          meta,
          meta.simulateFail && i === lastIndex,
        );
        steps[i] = {
          ...steps[i],
          status: 'SUCCEEDED',
          durationMs: Date.now() - startedAt,
          error: undefined,
        };
      } catch (err: any) {
        const message = err?.message || String(err);
        steps[i] = {
          ...steps[i],
          status: 'FAILED',
          durationMs: Date.now() - startedAt,
          error: message,
        };
        for (let j = i + 1; j < steps.length; j++) {
          steps[j] = { ...steps[j], status: 'PENDING', durationMs: 0, error: undefined };
        }
        this.writeStepLog(
          saved.id,
          `Step ${i + 1} (${steps[i].name}) failed: ${message}`,
        );
        await this.prisma.durablePipeline.update({
          where: { id: saved.id },
          data: { status: 'FAILED', steps },
        });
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
    this.writeStepLog(saved.id, 'Run finished: SUCCEEDED');
  }

  /** Real work for one step. Files go to the pipeline folder on disk. */
  private async runPipelineStep(
    index: number,
    steps: PipelineStepRecord[],
    dir: string,
    pipeline: { id: string; name: string },
    meta: { name: string; recipientEmail: string | null; simulateFail: boolean },
    forceFail: boolean,
  ) {
    const step = steps[index];
    const payloadPath = path.join(dir, 'payload.json');

    if (step.key === 'prepare') {
      fs.writeFileSync(
        payloadPath,
        JSON.stringify(
          {
            pipelineId: pipeline.id,
            name: pipeline.name,
            preparedAt: new Date().toISOString(),
            recipientEmail: meta.recipientEmail || null,
          },
          null,
          2,
        ),
      );
      this.writeStepLog(pipeline.id, 'payload.json written');
      return;
    }

    if (step.key === 'checkpoint') {
      const completed = steps
        .slice(0, index)
        .filter((s) => s.status === 'SUCCEEDED')
        .map((s) => s.name);
      fs.writeFileSync(
        path.join(dir, 'checkpoint.json'),
        JSON.stringify(
          {
            savedAfterStep: index,
            completedSteps: completed,
            at: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
      this.writeStepLog(pipeline.id, 'checkpoint.json written');
      return;
    }

    if (step.key === 'result') {
      if (forceFail) {
        throw new Error('result file could not be saved (simulated failure)');
      }
      fs.writeFileSync(
        path.join(dir, 'result.json'),
        JSON.stringify(
          {
            pipelineId: pipeline.id,
            name: pipeline.name,
            finishedAt: new Date().toISOString(),
            steps: steps.map((s, i) => ({
              name: s.name,
              status: i < index ? s.status : i === index ? 'SUCCEEDED' : 'PENDING',
            })),
          },
          null,
          2,
        ),
      );
      this.writeStepLog(pipeline.id, 'result.json written');
      return;
    }

    // notify: send the result email.
    if (forceFail) {
      throw new Error(
        'delivery failed (simulated failure asked for at run time)',
      );
    }
    let payload: any = {};
    if (fs.existsSync(payloadPath)) {
      try {
        payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
      } catch {}
    }
    const recipient = meta.recipientEmail || payload?.recipientEmail;
    if (!recipient) {
      this.writeStepLog(pipeline.id, 'No recipient email: nothing was sent');
      return;
    }
    // The marker makes this step safe after a crash: an email already sent
    // is not sent a second time.
    const markerPath = path.join(dir, 'delivered.marker');
    if (fs.existsSync(markerPath)) {
      this.writeStepLog(
        pipeline.id,
        `Email to ${recipient} was already sent earlier: skipped`,
      );
      return;
    }
    if (!this.email) {
      throw new Error('Email service is not available');
    }
    await this.email.sendPipelineDeliveryEmail(
      recipient,
      payload?.name || meta.name || pipeline.name,
    );
    try {
      fs.writeFileSync(markerPath, new Date().toISOString());
    } catch {}
    fs.appendFileSync(
      path.join(dir, 'delivery.log'),
      `${new Date().toISOString()} delivered ${payload?.name || pipeline.name} to ${recipient}\n`,
    );
    this.writeStepLog(pipeline.id, `Email sent to ${recipient}`);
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

  /** Ask public "what is my IP" services for the real outbound IP of this server. */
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
    dto: { projectId: string; vpcPeerId?: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    const peer = dto.vpcPeerId?.trim() || undefined;
    if (peer && !/^[a-z0-9][a-z0-9:_./-]{1,119}$/i.test(peer)) {
      throw new BadRequestException(
        'The VPC peer ID can only use letters, digits, dash, underscore, dot and slash (for example vpc-0a1b2c).',
      );
    }
    const staticIp = await this.detectOutboundIp();
    if (!staticIp) {
      throw new ServiceUnavailableException(
        'Could not detect the outbound IP of the server. Check the internet connection and try again.',
      );
    }
    return this.prisma.privateLinkConfig.upsert({
      where: { projectId: project.id },
      create: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        staticIp,
        vpcPeerId: peer || null,
      },
      update: {
        staticIp,
        projectName: project.name,
        vpcPeerId: peer ?? undefined,
      },
    });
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

  /** Fetch a real picture from an allowed domain and convert it with sharp. */
  async optimizeMedia(
    id: string,
    organizationId: string | undefined,
    dto: { imageUrl: string },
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
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new BadRequestException('Only http and https image URLs are allowed.');
    }
    const host = parsed.hostname.toLowerCase();
    const allowed = host === rule!.hostname || host.endsWith(`.${rule!.hostname}`);
    if (!allowed) {
      throw new BadRequestException(
        `Domain '${host}' is not allowed. Add '${host}' to the list first, or use an image from '${rule!.hostname}'.`,
      );
    }

    const started = Date.now();
    let buffer: Buffer;
    try {
      const res = await fetch(parsed.toString(), {
        signal: AbortSignal.timeout(15000),
        redirect: 'follow',
        headers: { accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
      });
      if (!res.ok) throw new Error(`The image server answered HTTP ${res.status}`);
      const type = (res.headers.get('content-type') || '').toLowerCase();
      if (!type.startsWith('image/')) {
        throw new Error('The URL does not point to an image');
      }
      const len = Number(res.headers.get('content-length') || 0);
      if (len > 15 * 1024 * 1024) throw new Error('The image is larger than 15 MB');
      buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length > 15 * 1024 * 1024) {
        throw new Error('The image is larger than 15 MB');
      }
    } catch (err: any) {
      const msg =
        err?.name === 'TimeoutError' || err?.name === 'AbortError'
          ? 'The image server took too long to answer'
          : err?.message || 'Could not download the image';
      throw new BadRequestException(msg);
    }

    const usable = ['webp', 'avif', 'jpeg', 'png'];
    const format =
      (rule!.formats || []).find((f) => usable.includes(f)) || 'webp';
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
        `The image could not be processed: ${err?.message || 'unknown error'}`,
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
