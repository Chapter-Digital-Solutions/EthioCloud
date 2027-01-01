import { Inject, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { ApiKeysService } from '../auth/api-keys/api-keys.service';
import type { DeploymentsService } from '../deployments/deployments.service';
import type { ActivityService } from '../activity/activity.service';
import { redactSecrets } from '../common/util/redact.util';

/**
 * Semay MCP server (JSON-RPC 2.0 over HTTP, MCP tools protocol).
 * Auth: existing Semay API keys (Bearer semay_...). Read tools need
 * projects:read; redeploy needs projects:deploy; billing needs billing:read.
 * Every call is scoped to the key's organization and audit-logged for writes.
 */
export const MCP_TOOLS = [
  { name: 'list_projects', description: 'List projects in the workspace with status.', inputSchema: { type: 'object', properties: {} }, scope: 'projects:read' },
  { name: 'deploy_status', description: 'Latest deployments for a project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' } }, required: ['projectId'] }, scope: 'projects:read' },
  { name: 'view_logs', description: 'Recent build logs for a deployment (secrets redacted).', inputSchema: { type: 'object', properties: { deploymentId: { type: 'string' } }, required: ['deploymentId'] }, scope: 'projects:read' },
  { name: 'trigger_redeploy', description: 'Trigger a new deployment for a project.', inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, branch: { type: 'string' } }, required: ['projectId'] }, scope: 'projects:deploy' },
  { name: 'billing_status', description: 'Plan, credit balance and Birr Spend Guard cap for the workspace.', inputSchema: { type: 'object', properties: {} }, scope: 'billing:read' },
] as const;

@Injectable()
export class McpService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() @Inject('DEPLOYMENTS_SERVICE') private readonly deployments?: DeploymentsService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  async authenticate(authHeader?: string) {
    const raw = (authHeader || '').replace(/^Bearer\s+/i, '').trim();
    if (!raw.startsWith('semay_')) throw new UnauthorizedException('MCP requires a Semay API key (Bearer semay_...).');
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash: ApiKeysService.hashKey(raw) },
      include: { createdBy: { select: { id: true, email: true, status: true } } },
    });
    if (!apiKey || apiKey.revokedAt || apiKey.createdBy.status !== 'ACTIVE') {
      throw new UnauthorizedException('API key is invalid or revoked.');
    }
    if (apiKey.expiresAt && apiKey.expiresAt <= new Date()) {
      throw new UnauthorizedException('API key has expired.');
    }
    return apiKey;
  }

  private requireScope(apiKey: any, scope: string) {
    const scopes: string[] = apiKey.scopes || [];
    const ok = scopes.includes(scope) || (scope === 'projects:read' && scopes.includes('projects:deploy'));
    if (!ok) throw new UnauthorizedException(`API key lacks required scope ${scope}.`);
  }

  async handle(authHeader: string | undefined, body: any) {
    const id = body?.id ?? null;
    const method = String(body?.method || '');
    try {
      const apiKey = await this.authenticate(authHeader);
      const orgId = apiKey.organizationId;
      if (method === 'initialize') {
        return this.ok(id, {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'semay-mcp', version: '1.0.0' },
        });
      }
      if (method === 'tools/list') {
        return this.ok(id, { tools: MCP_TOOLS.map(({ scope, ...t }) => t) });
      }
      if (method !== 'tools/call') return this.err(id, -32601, `Method not found: ${method}`);
      const name = String(body?.params?.name || '');
      const args = body?.params?.arguments || {};
      const tool = MCP_TOOLS.find((t) => t.name === name);
      if (!tool) return this.err(id, -32602, `Unknown tool: ${name}`);
      this.requireScope(apiKey, tool.scope);
      const result = await this.callTool(name, args, apiKey, orgId);
      return this.ok(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
    } catch (err: any) {
      const status = err?.status || err?.getStatus?.() || 500;
      return this.err(id, status === 401 || status === 403 ? -32001 : -32603, String(err?.message || err));
    }
  }

  private ok(id: any, result: any) { return { jsonrpc: '2.0', id, result }; }
  private err(id: any, code: number, message: string) { return { jsonrpc: '2.0', id, error: { code, message } }; }

  private async callTool(name: string, args: any, apiKey: any, orgId: string) {
    switch (name) {
      case 'list_projects':
        return this.prisma.project.findMany({
          where: { organizationId: orgId },
          select: { id: true, name: true, displayName: true, status: true, framework: true, branch: true, updatedAt: true },
          orderBy: { updatedAt: 'desc' }, take: 100,
        });
      case 'deploy_status': {
        const project = await this.prisma.project.findFirst({
          where: { id: String(args.projectId || ''), organizationId: orgId }, select: { id: true, name: true },
        });
        if (!project) throw new Error('Project not found in this workspace.');
        return this.prisma.deployment.findMany({
          where: { projectId: project.id },
          select: { id: true, status: true, environment: true, branch: true, commitHash: true, createdAt: true },
          orderBy: { createdAt: 'desc' }, take: 10,
        });
      }
      case 'view_logs': {
        const dep = await this.prisma.deployment.findFirst({
          where: { id: String(args.deploymentId || ''), project: { organizationId: orgId } },
          select: { id: true, status: true, buildLogs: true },
        });
        if (!dep) throw new Error('Deployment not found in this workspace.');
        return { deploymentId: dep.id, status: dep.status, logs: redactSecrets(String(dep.buildLogs || '')).slice(-8000) };
      }
      case 'trigger_redeploy': {
        if (!this.deployments) throw new Error('Deployment runtime unavailable.');
        const dep = await this.deployments.triggerDeployment(
          String(args.projectId || ''),
          { branch: args.branch ? String(args.branch) : undefined, commitMessage: 'Redeploy via Semay MCP' } as any,
          orgId, apiKey.createdByUserId,
        );
        void this.activity?.recordAudit({
          organizationId: orgId, actorUserId: apiKey.createdByUserId, category: 'deploy',
          action: 'MCP_REDEPLOY', title: 'Redeploy triggered via MCP', subtitle: `project=${args.projectId} deployment=${dep.id}`,
        });
        return { deploymentId: dep.id, status: dep.status };
      }
      case 'billing_status': {
        const [org, sub] = await Promise.all([
          this.prisma.organization.findUnique({
            where: { id: orgId },
            select: { name: true, monthlySpendCapEtb: true, spendGuardAutoPause: true, creditBalanceEtb: true, suspendedAt: true },
          }),
          this.prisma.subscription.findUnique({
            where: { organizationId: orgId },
            select: { planId: true, status: true, currentPeriodEnd: true },
          }),
        ]);
        return { workspace: org?.name, plan: sub?.planId || 'free', subscriptionStatus: sub?.status || 'ACTIVE',
          currentPeriodEnd: sub?.currentPeriodEnd || null, spendGuardCapEtb: org?.monthlySpendCapEtb ?? null,
          spendGuardAutoPause: org?.spendGuardAutoPause ?? true, creditBalanceEtb: (org as any)?.creditBalanceEtb ?? 0,
          suspended: Boolean((org as any)?.suspendedAt) };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}
