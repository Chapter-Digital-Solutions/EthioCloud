import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ServiceUnavailableException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { PrismaService } from '../common/prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { redactSecrets } from '../common/util/redact.util';
import { QualityCheckService } from './quality-check.service';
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
  if (cleanEmail && targets.includes(cleanEmail)) {
    return true;
  }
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

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly qualityChecks: QualityCheckService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly securityScan?: SecurityScanService,
  ) {}

  private async getWorkspaceProjects(userId: string, organizationId?: string) {
    return this.prisma.project.findMany({
      where: workspaceWhere(userId, organizationId),
      select: {
        id: true,
        name: true,
        framework: true,
        branch: true,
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

    const execFileAsync = promisify(execFile);
    const portOutput = await execFileAsync(
      'docker',
      ['port', project.containerId],
      { timeout: 3000 },
    )
      .then((r) => r.stdout || '')
      .catch(() => '');
    const portMatch = portOutput.match(/:(\d+)\s*$/m);
    const hostPort = portMatch ? Number(portMatch[1]) : null;
    if (!hostPort) {
      throw new BadRequestException(
        'Could not resolve an exposed HTTP port on the running container for live tracing.',
      );
    }

    const reqMethod = (dto.method || 'GET').toUpperCase();
    const reqPath = (dto.path || '/').startsWith('/')
      ? dto.path || '/'
      : `/${dto.path}`;

    const startedAt = performance.now();
    let connectAt = startedAt;
    let ttfbAt = startedAt;
    let statusCode = 0;

    await new Promise<void>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: hostPort,
          path: reqPath,
          method: reqMethod,
          timeout: 8000,
        },
        (res) => {
          ttfbAt = performance.now();
          statusCode = res.statusCode || 200;
          res.resume();
          res.on('end', () => resolve());
        },
      );
      req.on('socket', (sock) => {
        if (sock.connecting) {
          sock.once('connect', () => {
            connectAt = performance.now();
          });
        } else {
          connectAt = performance.now();
        }
      });
      req.on('timeout', () => req.destroy(new Error('HTTP trace timed out')));
      req.on('error', reject);
      req.end();
    }).catch((err: any) => {
      throw new ServiceUnavailableException(
        `Live HTTP trace to ${project.name} (${hostPort}) failed: ${err?.message || 'unreachable'}`,
      );
    });

    const finishedAt = performance.now();
    const connectMs = Math.max(1, Math.round(connectAt - startedAt));
    const upstreamMs = Math.max(1, Math.round(ttfbAt - connectAt));
    const transferMs = Math.max(1, Math.round(finishedAt - ttfbAt));
    const totalMs = Math.max(1, Math.round(finishedAt - startedAt));

    return this.prisma.requestTrace.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        traceId: `tr_${crypto.randomBytes(6).toString('hex')}`,
        method: reqMethod,
        path: reqPath,
        statusCode,
        totalMs,
        spans: [
          { name: 'TCP Connect (127.0.0.1)', durationMs: connectMs, offsetMs: 0 },
          {
            name: `Container Upstream (:${hostPort})`,
            durationMs: upstreamMs,
            offsetMs: connectMs,
          },
          {
            name: 'Response Transfer',
            durationMs: transferMs,
            offsetMs: connectMs + upstreamMs,
          },
        ],
      },
    });
  }

  // 3. Edge Cache (CDN)
  async getEdgeCacheStats(userId: string, organizationId?: string) {
    const projects = await this.getWorkspaceProjects(userId, organizationId);
    const projectIds = projects.map((p) => p.id);
    const views =
      projectIds.length > 0
        ? await this.prisma.projectPageView.count({
            where: { projectId: { in: projectIds } },
          })
        : 0;

    const caddyAdminUrl = process.env.CADDY_ADMIN_URL || 'http://127.0.0.1:2019';
    const probeStart = performance.now();
    let caddyLatencyMs = 0;
    let caddyHealthy = false;
    try {
      const target = new URL(`${caddyAdminUrl}/config/apps/http/servers/semay_http`);
      await new Promise<void>((resolve, reject) => {
        const req = http.request(
          {
            hostname: target.hostname,
            port: target.port || 2019,
            path: target.pathname,
            method: 'GET',
            timeout: 1500,
          },
          (res) => {
            caddyHealthy = (res.statusCode || 500) < 400;
            res.resume();
            res.on('end', () => resolve());
          },
        );
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.end();
      });
      caddyLatencyMs = Math.max(1, Math.round(performance.now() - probeStart));
    } catch {
      caddyLatencyMs = 0;
    }

    return {
      hitRatioPercent: 0,
      cacheHits: 0,
      cacheMisses: views,
      edgeProxyStatus: caddyHealthy ? 'ONLINE' : 'OFFLINE',
      note: 'Local Caddy reverse proxy serves origin requests directly; HTTP edge caching PoPs are not enabled in single-host mode.',
      regions: [
        {
          code: 'LOCAL-CADDY',
          city: caddyHealthy ? 'Local Caddy Proxy (Online)' : 'Local Caddy Proxy (Offline)',
          latencyMs: caddyLatencyMs,
          sharePercent: 100,
        },
      ],
    };
  }

  async purgeEdgeCache(userId: string, organizationId?: string) {
    void this.activity?.recordAudit({
      organizationId: organizationId ?? null,
      actorUserId: userId,
      category: 'domain',
      action: 'EDGE_CACHE_PURGED',
      title: 'Purged global Edge Cache',
      subtitle: 'All static assets & cached responses invalidated',
    });
    return { purged: true, purgedAt: new Date().toISOString() };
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
    if (this.securityScan) {
      const cveFindings =
        await this.securityScan.scanProjectDependenciesAndImage(
          project,
          latestImage,
        );
      findings.push(...cveFindings);
    } else {
      findings.push({
        scanKind: 'CVE_SCAN',
        severity: 'INFO',
        title: 'Dependency CVE scanner unavailable',
        recommendation:
          'SecurityScanService is not registered; check module wiring.',
      });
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

  // 7. Model Router (AI Gateway)
  async listModelRouter(organizationId?: string) {
    const logs = await this.prisma.modelRouterLog.findMany({
      where: this.orgWhere(organizationId),
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return { logs };
  }

  async testModelRouter(
    organizationId: string | undefined,
    dto: {
      provider?: string;
      model?: string;
      prompt?: string;
      simulateFallback?: boolean;
    },
  ) {
    const fallbackRequested = Boolean(dto.simulateFallback);
    const requestedProvider = (dto.provider || '').trim().toLowerCase();
    const isAnthropicPrimary =
      requestedProvider === 'anthropic-claude' ||
      (dto.model || '').trim().toLowerCase().startsWith('claude-');
    const prompt =
      (dto.prompt || '').trim() ||
      'Reply in one brief sentence confirming Semay Model Router live connectivity.';

    let activeProvider = isAnthropicPrimary ? 'anthropic-claude' : 'google-gemini';
    let requestedModel = isAnthropicPrimary
      ? (dto.model || 'claude-3-5-sonnet-latest').trim()
      : sanitizeGeminiModel(dto.model);
    let fallbackUsed = false;

    try {
      let ai;
      if (isAnthropicPrimary) {
        try {
          ai = await generateAnthropicContent({
            model: requestedModel,
            prompt,
            temperature: 0.2,
            maxOutputTokens: 256,
          });
        } catch (primaryErr: any) {
          if (!fallbackRequested) {
            throw primaryErr;
          }
          fallbackUsed = true;
          activeProvider = 'google-gemini';
          requestedModel = sanitizeGeminiModel('gemini-2.5-flash');
          ai = await generateGeminiContent({
            model: requestedModel,
            prompt,
            temperature: 0.2,
            maxOutputTokens: 256,
          });
        }
      } else {
        fallbackUsed = fallbackRequested;
        requestedModel = sanitizeGeminiModel(
          fallbackRequested ? 'gemini-2.5-flash' : dto.model,
        );
        ai = await generateGeminiContent({
          model: requestedModel,
          prompt,
          temperature: 0.2,
          maxOutputTokens: 256,
        });
      }

      const log = await this.prisma.modelRouterLog.create({
        data: {
          organizationId: organizationId ?? null,
          provider: ai.provider,
          model: ai.model,
          fallbackUsed,
          tokensUsed: ai.tokensUsed,
          latencyMs: ai.latencyMs,
          costUsd: ai.costUsd,
          status: '200 OK',
        },
      });

      return {
        ...log,
        outputText: ai.text,
        promptTokens: ai.promptTokens,
        completionTokens: ai.completionTokens,
      };
    } catch (err: any) {
      const status =
        err instanceof GeminiClientError ? err.providerStatus : 'ERROR';
      const latencyMs = err instanceof GeminiClientError ? err.latencyMs : 0;

      await this.prisma.modelRouterLog
        .create({
          data: {
            organizationId: organizationId ?? null,
            provider: activeProvider,
            model: requestedModel,
            fallbackUsed,
            tokensUsed: 0,
            latencyMs,
            costUsd: 0,
            status: status.slice(0, 40),
          },
        })
        .catch(() => {});

      throw new ServiceUnavailableException(
        err?.message || `Model Router ${activeProvider} request failed.`,
      );
    }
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
    const [projects, rawPods, volumes, rawWorkers] = await Promise.all([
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

    return { projects, pods, volumes, workers };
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
          normalized === prefix || normalized.startsWith(`${prefix}/`),
      )
    ) {
      throw new BadRequestException(
        `mountPath '${normalized}' targets a protected system directory.`,
      );
    }
    return normalized;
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

  private async launchWorkerContainer(
    worker: { id: string; command: string },
    runtimeImage: string,
    volumeFlags: string[],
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
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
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
    const runtimeImage = this.resolveWorkerImage(project.runtimeVersion);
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
      await this.launchWorkerContainer(worker, runtimeImage, volumeFlags);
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
        select: { runtimeVersion: true },
      });
      const runtimeImage = this.resolveWorkerImage(project?.runtimeVersion);
      await this.removeContainer(`semay-worker-${worker.id}`);
      await this.launchWorkerContainer(worker, runtimeImage, flags);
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
  async listPipelines(organizationId?: string) {
    return this.prisma.durablePipeline.findMany({
      where: this.orgWhere(organizationId),
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  async createPipeline(
    organizationId: string | undefined,
    dto: { name: string; simulateFailStep3?: boolean },
  ) {
    const failStep3 = Boolean(dto.simulateFailStep3);
    const steps: Array<Record<string, any>> = [];

    const s1Start = performance.now();
    await this.prisma.$queryRaw`SELECT 1`.catch(() => {});
    steps.push({
      name: 'Step 1: Verify Control Plane & Payload',
      status: 'SUCCEEDED',
      durationMs: Math.max(1, Math.round(performance.now() - s1Start)),
      executedAt: new Date().toISOString(),
    });

    const s2Start = performance.now();
    await new Promise((r) => setTimeout(r, 40));
    steps.push({
      name: 'Step 2: Durable Checkpoint Persist',
      status: 'SUCCEEDED',
      durationMs: Math.max(1, Math.round(performance.now() - s2Start)),
      executedAt: new Date().toISOString(),
    });

    const s3Start = performance.now();
    const step3Status = failStep3 ? 'FAILED' : 'SUCCEEDED';
    steps.push({
      name: 'Step 3: Dispatch Completion Hook',
      status: step3Status,
      durationMs: Math.max(1, Math.round(performance.now() - s3Start)),
      executedAt: new Date().toISOString(),
      ...(failStep3
        ? { error: 'Simulated downstream failure requested by simulateFailStep3' }
        : {}),
    });

    return this.prisma.durablePipeline.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        status: failStep3 ? 'FAILED' : 'SUCCEEDED',
        steps,
      },
    });
  }

  async retryPipeline(id: string, organizationId?: string) {
    const pipe = this.assertWorkspaceRecord(
      await this.prisma.durablePipeline.findUnique({ where: { id } }),
      organizationId,
      'Pipeline',
    );
    const steps = Array.isArray(pipe.steps)
      ? await Promise.all(
          (pipe.steps as Array<Record<string, any>>).map(async (s) => {
            if (s.status === 'SUCCEEDED') return s;
            const started = performance.now();
            if (typeof this.prisma.$queryRaw === 'function') {
              await this.prisma.$queryRaw`SELECT 1`.catch(() => {});
            }
            const { error: _ignored, ...rest } = s;
            return {
              ...rest,
              status: 'SUCCEEDED',
              durationMs: Math.max(1, Math.round(performance.now() - started)),
              retriedAt: new Date().toISOString(),
            };
          }),
        )
      : [];
    return this.prisma.durablePipeline.update({
      where: { id },
      data: { status: 'SUCCEEDED', steps },
    });
  }

  // 10. Private Link & Media Optimizer
  async listNetworkAndMedia(userId: string, organizationId?: string) {
    const scope = this.orgWhere(organizationId);
    const [projects, links, mediaDomains] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.privateLinkConfig.findMany({
        where: scope,
      }),
      this.prisma.mediaDomainRule.findMany({
        where: scope,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { projects, links, mediaDomains };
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

    const execFileAsync = promisify(execFile);
    const netSlug = (organizationId || userId).replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'default';
    const privNetName = `semay_privnet_${netSlug}`;
    await execFileAsync(
      'docker',
      ['network', 'create', '--driver', 'bridge', privNetName],
      { timeout: 5000 },
    ).catch(() => {});

    let assignedIp = 'unassigned (container offline)';
    if (project.containerId) {
      await execFileAsync(
        'docker',
        ['network', 'connect', privNetName, project.containerId],
        { timeout: 5000 },
      ).catch(() => {});
      const inspectedIp = await execFileAsync(
        'docker',
        [
          'inspect',
          '-f',
          `{{with index .NetworkSettings.Networks "${privNetName}"}}{{.IPAddress}}{{end}}`,
          project.containerId,
        ],
        { timeout: 3000 },
      )
        .then((r) => (r.stdout || '').trim())
        .catch(() => '');
      if (inspectedIp) {
        assignedIp = inspectedIp;
      }
    }

    return this.prisma.privateLinkConfig.upsert({
      where: { projectId: project.id },
      create: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        staticIp: assignedIp,
        vpcPeerId: dto.vpcPeerId || privNetName,
      },
      update: {
        staticIp: assignedIp,
        vpcPeerId: dto.vpcPeerId ?? privNetName,
      },
    });
  }

  async addMediaDomain(
    organizationId: string | undefined,
    dto: { hostname: string; maxWidth?: number },
  ) {
    return this.prisma.mediaDomainRule.create({
      data: {
        organizationId: organizationId ?? null,
        hostname: dto.hostname.trim().toLowerCase(),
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
    return { deleted: true };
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
}
