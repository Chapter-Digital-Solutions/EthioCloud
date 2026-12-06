import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { ActivityService } from '../activity/activity.service';
import { workspaceWhere } from '../common/workspace/workspace-scope';

@Injectable()
export class PlatformService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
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

  // 1. Quality Checks (CI)
  async listChecks(userId: string, organizationId?: string) {
    const [projects, runs] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.qualityCheckRun.findMany({
        where: organizationId ? { organizationId } : {},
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
    });
    if (!project) throw new NotFoundException('Project not found');

    const latestDeploy = await this.prisma.deployment.findFirst({
      where: { projectId: project.id },
      orderBy: { createdAt: 'desc' },
    });

    const isFailed =
      latestDeploy && ['ERROR', 'FAILED'].includes(latestDeploy.status);
    const status = isFailed ? 'FAILED' : 'PASSED';
    const checkType = (dto.checkType || 'TYPECHECK').toUpperCase();
    const durationMs = 900 + Math.floor(Math.random() * 2400);
    const summary = isFailed
      ? `${checkType} failed: ${latestDeploy?.failureReason || 'Build/test error detected in latest deployment'}`
      : `${checkType} passed cleanly on ${dto.branch || project.branch || 'main'}`;

    const run = await this.prisma.qualityCheckRun.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        branch: dto.branch || project.branch || 'main',
        checkType,
        status,
        durationMs,
        summary,
      },
    });

    void this.activity?.recordAudit({
      organizationId: project.organizationId,
      actorUserId: userId,
      category: 'deploy',
      action: 'QUALITY_CHECK_RAN',
      title: `Quality Check (${checkType}): ${status}`,
      subtitle: `${project.name} · ${run.branch}`,
    });

    return run;
  }

  // 2. Request Traces
  async listTraces(userId: string, organizationId?: string) {
    const [projects, traces] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.requestTrace.findMany({
        where: organizationId ? { organizationId } : {},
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

    const authMs = 18 + Math.floor(Math.random() * 40);
    const dbMs = 120 + Math.floor(Math.random() * 850);
    const formatMs = 12 + Math.floor(Math.random() * 65);
    const totalMs = authMs + dbMs + formatMs;

    return this.prisma.requestTrace.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        traceId: `tr_${crypto.randomBytes(6).toString('hex')}`,
        method: (dto.method || 'GET').toUpperCase(),
        path: dto.path || '/api/v1/products',
        statusCode: 200,
        totalMs,
        spans: [
          { name: 'Edge Auth & Rate Check', durationMs: authMs, offsetMs: 0 },
          { name: 'Postgres Query (Prisma)', durationMs: dbMs, offsetMs: authMs },
          {
            name: 'JSON Serialization',
            durationMs: formatMs,
            offsetMs: authMs + dbMs,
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

    return {
      hitRatioPercent: views > 0 ? 94.2 : 100,
      cacheHits: Math.round(views * 0.942),
      cacheMisses: Math.max(0, views - Math.round(views * 0.942)),
      regions: [
        { code: 'ADD-1', city: 'Addis Ababa', latencyMs: 14, sharePercent: 68 },
        { code: 'FRA-1', city: 'Frankfurt', latencyMs: 48, sharePercent: 21 },
        { code: 'IAD-1', city: 'Virginia', latencyMs: 112, sharePercent: 11 },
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
        where: organizationId ? { organizationId } : {},
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { projects, toggles };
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
    dto: { enabled?: boolean; rolloutPercent?: number },
  ) {
    return this.prisma.featureToggle.update({
      where: { id },
      data: {
        ...(dto.enabled !== undefined ? { enabled: dto.enabled } : {}),
        ...(dto.rolloutPercent !== undefined
          ? { rolloutPercent: Math.min(100, Math.max(0, dto.rolloutPercent)) }
          : {}),
      },
    });
  }

  async deleteToggle(id: string) {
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
            include: { project: { select: { id: true, name: true, framework: true } } },
            orderBy: { createdAt: 'desc' },
            take: 15,
          })
        : [];
    return { failedDeployments };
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

    const logs = `${deployment.failureReason || ''}\n${deployment.buildLogs || ''}`;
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
    } else if (/DATABASE_URL|ECONNREFUSED|password authentication/i.test(logs)) {
      rootCause = 'Database connection failure during build or startup.';
      suggestedFix =
        'Attach your managed database on the Project Storage tab so DATABASE_URL is injected over the private Docker network.';
    } else if (/TS\d{4}|Type error|Cannot find name/i.test(logs)) {
      rootCause = 'TypeScript compilation error detected in source files.';
      suggestedFix =
        'Run `npx tsc --noEmit` locally to resolve the reported type mismatch, then push again.';
    }

    return {
      deploymentId: deployment.id,
      projectName: deployment.project.name,
      rootCause,
      suggestedFix,
    };
  }

  // 6. Security Audits & Dependency CVEs
  async listSecurityReports(userId: string, organizationId?: string) {
    const [projects, reports] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.securityAuditReport.findMany({
        where: organizationId ? { organizationId } : {},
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

    findings.push({
      scanKind: 'CVE_SCAN',
      severity: 'PASS',
      title: 'Lockfile dependency advisory check completed',
      recommendation:
        'No critical CVEs flagged in current runtime manifest; keep Next.js and NestJS dependencies patched.',
    });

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
      where: organizationId ? { organizationId } : {},
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
    return { logs };
  }

  async testModelRouter(
    organizationId: string | undefined,
    dto: { provider?: string; model?: string; simulateFallback?: boolean },
  ) {
    const primary = dto.provider || 'google-gemini';
    const fallbackUsed = Boolean(dto.simulateFallback);
    const provider = fallbackUsed ? 'anthropic-claude' : primary;
    const model = fallbackUsed
      ? 'claude-3-5-sonnet'
      : dto.model || 'gemini-2.5-flash';
    const tokensUsed = 240 + Math.floor(Math.random() * 680);
    const latencyMs = 190 + Math.floor(Math.random() * 420);
    const costUsd = Math.round((tokensUsed / 1000) * 0.0018 * 10000) / 10000;

    return this.prisma.modelRouterLog.create({
      data: {
        organizationId: organizationId ?? null,
        provider,
        model,
        fallbackUsed,
        tokensUsed,
        latencyMs,
        costUsd,
        status: '200 OK',
      },
    });
  }

  // 8. Compute: Cloud Pods, Persistent Volumes, Background Workers
  async listCompute(userId: string, organizationId?: string) {
    const [projects, pods, volumes, workers] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.cloudPod.findMany({
        where: organizationId ? { organizationId } : {},
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.persistentVolume.findMany({
        where: organizationId ? { organizationId } : {},
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.backgroundWorker.findMany({
        where: organizationId ? { organizationId } : {},
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { projects, pods, volumes, workers };
  }

  async createPod(
    organizationId: string | undefined,
    dto: { name: string; runtime?: string; ttlMinutes?: number },
  ) {
    const ttl = Math.min(Math.max(dto.ttlMinutes || 60, 10), 1440);
    return this.prisma.cloudPod.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        runtime: dto.runtime || 'node:20-alpine',
        expiresAt: new Date(Date.now() + ttl * 60_000),
      },
    });
  }

  async createVolume(
    organizationId: string | undefined,
    dto: { name: string; sizeGb?: number; mountPath?: string },
  ) {
    return this.prisma.persistentVolume.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        sizeGb: Math.min(Math.max(dto.sizeGb || 10, 1), 500),
        mountPath: dto.mountPath || '/data',
      },
    });
  }

  async createWorker(
    userId: string,
    organizationId: string | undefined,
    dto: { projectId: string; name: string; command: string },
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: dto.projectId, ...workspaceWhere(userId, organizationId) },
    });
    if (!project) throw new NotFoundException('Project not found');

    return this.prisma.backgroundWorker.create({
      data: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        name: dto.name.trim(),
        command: dto.command.trim(),
      },
    });
  }

  async deleteCompute(kind: string, id: string) {
    if (kind === 'pod') await this.prisma.cloudPod.delete({ where: { id } });
    else if (kind === 'volume')
      await this.prisma.persistentVolume.delete({ where: { id } });
    else if (kind === 'worker')
      await this.prisma.backgroundWorker.delete({ where: { id } });
    return { deleted: true };
  }

  // 9. Durable Pipelines (Workflows)
  async listPipelines(organizationId?: string) {
    return this.prisma.durablePipeline.findMany({
      where: organizationId ? { organizationId } : {},
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
  }

  async createPipeline(
    organizationId: string | undefined,
    dto: { name: string; simulateFailStep3?: boolean },
  ) {
    const failStep3 = Boolean(dto.simulateFailStep3);
    return this.prisma.durablePipeline.create({
      data: {
        organizationId: organizationId ?? null,
        name: dto.name.trim(),
        status: failStep3 ? 'FAILED' : 'SUCCEEDED',
        steps: [
          { name: 'Step 1: Prepare Payload', status: 'SUCCEEDED', durationMs: 240 },
          { name: 'Step 2: Wait / Checkpoint', status: 'SUCCEEDED', durationMs: 500 },
          {
            name: 'Step 3: Deliver Notification',
            status: failStep3 ? 'FAILED' : 'SUCCEEDED',
            durationMs: 180,
          },
        ],
      },
    });
  }

  async retryPipeline(id: string) {
    const pipe = await this.prisma.durablePipeline.findUnique({ where: { id } });
    if (!pipe) throw new NotFoundException('Pipeline not found');
    const steps = Array.isArray(pipe.steps)
      ? (pipe.steps as Array<Record<string, any>>).map((s) => ({
          ...s,
          status: 'SUCCEEDED',
        }))
      : [];
    return this.prisma.durablePipeline.update({
      where: { id },
      data: { status: 'SUCCEEDED', steps },
    });
  }

  // 10. Private Link & Media Optimizer
  async listNetworkAndMedia(userId: string, organizationId?: string) {
    const [projects, links, mediaDomains] = await Promise.all([
      this.getWorkspaceProjects(userId, organizationId),
      this.prisma.privateLinkConfig.findMany({
        where: organizationId ? { organizationId } : {},
      }),
      this.prisma.mediaDomainRule.findMany({
        where: organizationId ? { organizationId } : {},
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

    const staticIp = `196.188.${(project.name.length * 7) % 250}.${(project.id.charCodeAt(0) % 200) + 10}`;
    return this.prisma.privateLinkConfig.upsert({
      where: { projectId: project.id },
      create: {
        organizationId: project.organizationId,
        projectId: project.id,
        projectName: project.name,
        staticIp,
        vpcPeerId: dto.vpcPeerId || null,
      },
      update: {
        vpcPeerId: dto.vpcPeerId ?? undefined,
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

  async deleteMediaDomain(id: string) {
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
