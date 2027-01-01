/**
 * Grounded Copilot chat helpers: intent routing and deterministic answers
 * built ONLY from workspace context fetched server-side. No invented
 * numbers, URLs, or statuses — if the context does not contain it, the
 * answer says so.
 */

export interface CopilotSource {
  label: string;
  href: string;
  detail?: string;
}

export interface CopilotAction {
  type: 'link' | 'diagnose';
  label: string;
  href?: string;
  deploymentId?: string;
}

export interface CopilotContext {
  workspaceName: string | null;
  planId: string;
  planName: string;
  planPriceEtb: number | null;
  subscriptionStatus: string | null;
  periodEnd: string | null;
  spendGuard: {
    monthlyCapEtb: number | null;
    autoPause: boolean;
    spentEtb: number;
    paidEtb: number;
    committedEtb: number;
    remainingEtb: number | null;
    status: 'ok' | 'warning' | 'exceeded';
  };
  projects: Array<{
    id: string;
    name: string;
    framework: string;
    appType: string;
    status: string;
    domains: Array<{ domain: string; verified: boolean; sslStatus: string }>;
  }>;
  deployments: Array<{
    id: string;
    projectId: string;
    projectName: string;
    status: string;
    branch: string | null;
    environment: string;
    createdAt: string;
    failureReason: string | null;
  }>;
  databases: Array<{ name: string; type: string; status: string }>;
  buckets: Array<{
    name: string;
    tier: string;
    usedMb: number;
    sizeMb: number;
    isPublic: boolean;
  }>;
}

export type CopilotIntent =
  | 'diagnose'
  | 'billing'
  | 'database'
  | 'storage'
  | 'domain'
  | 'projects'
  | 'deploy-how'
  | 'support'
  | 'general';

export function detectCopilotIntent(message: string): CopilotIntent {
  const m = ` ${(message || '').toLowerCase()} `;
  if (
    /(why|what).*(fail|error|broke|crash)|diagnose|deploy.*fail|fail.*deploy|build.*(fail|error)/.test(
      m,
    )
  )
    return 'diagnose';
  if (
    /how much|pay|bill|cost|price|spend|cap|charge|invoice|birr|etb/.test(
      m,
    )
  )
    return 'billing';
  if (/database|postgres|mysql|mongo|redis|connect.*db/.test(m))
    return 'database';
  if (/storage|bucket|upload|file/.test(m)) return 'storage';
  if (/domain|ssl|https|certificate/.test(m)) return 'domain';
  if (
    /how (do|to) (i )?deploy|deploy.*(frontend|backend|next|react|api)|frontend|backend|full.?stack/.test(
      m,
    )
  )
    return 'deploy-how';
  if (/support|help desk|contact|human/.test(m)) return 'support';
  if (
    /my (projects|apps|deployments|workspace)|what do i have|status|overview/.test(
      m,
    )
  )
    return 'projects';
  return 'general';
}

const etb = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `${Number(n).toLocaleString('en-US')} ETB`;

export interface GroundedAnswer {
  text: string;
  sources: CopilotSource[];
  actions: CopilotAction[];
}

/** Deterministic answer for a known intent, or null for general questions. */
export function groundedAnswer(
  intent: CopilotIntent,
  ctx: CopilotContext,
  canMutate: boolean,
): GroundedAnswer | null {
  void canMutate;
  switch (intent) {
    case 'billing': {
      const g = ctx.spendGuard;
      const lines = [
        `You are on the **${ctx.planName}** plan${ctx.planPriceEtb !== null ? ` (${etb(ctx.planPriceEtb)}/month)` : ''}${ctx.subscriptionStatus ? `, subscription ${ctx.subscriptionStatus.toLowerCase()}` : ''}${ctx.periodEnd ? `, current period ends ${ctx.periodEnd.slice(0, 10)}` : ''}.`,
        g.monthlyCapEtb === null
          ? 'No Birr Spend Guard cap is set yet — set one on the Billing page so a bill can never surprise you.'
          : `Your Spend Guard cap is **${etb(g.monthlyCapEtb)}/month**. This period ${etb(g.spentEtb)} counts against it (${etb(g.paidEtb)} paid${g.committedEtb ? ` + ${etb(g.committedEtb)} committed renewal` : ''}), leaving ${etb(g.remainingEtb)}. Status: ${g.status === 'exceeded' ? 'cap reached — new paid resources/checkouts pause, existing apps keep running' : g.status === 'warning' ? 'approaching the cap' : 'within cap'}.`,
        'Semay never charges past your cap.',
      ];
      return {
        text: lines.join('\n'),
        sources: [
          { label: 'Billing & Spend Guard', href: '/billing', detail: ctx.planName },
        ],
        actions: [{ type: 'link', label: 'Open Billing', href: '/billing' }],
      };
    }
    case 'database': {
      const list = ctx.databases.length
        ? ctx.databases.map((d) => `- **${d.name}** (${d.type}, ${d.status})`).join('\n')
        : 'You have no databases yet.';
      const steps =
        'To connect: 1) Create a database on the Databases page. 2) Attach it to your project — `DATABASE_URL` is injected automatically over the private network. 3) Redeploy. I never show passwords or connection strings in chat.';
      return {
        text: `${list}\n${steps}`,
        sources: [{ label: 'Databases', href: '/databases', detail: `${ctx.databases.length}` }],
        actions: [{ type: 'link', label: 'Open Databases', href: '/databases' }],
      };
    }
    case 'storage': {
      const list = ctx.buckets.length
        ? ctx.buckets
            .map((b) => `- **${b.name}** (${b.tier}, ${b.usedMb} / ${b.sizeMb} MB, ${b.isPublic ? 'public' : 'private'})`)
            .join('\n')
        : 'You have no storage buckets yet.';
      return {
        text: `${list}\nFiles in buckets survive redeploys. Bucket secret keys are never shown in chat.`,
        sources: [{ label: 'Storage', href: '/storage', detail: `${ctx.buckets.length}` }],
        actions: [{ type: 'link', label: 'Open Storage', href: '/storage' }],
      };
    }
    case 'domain': {
      const domains = ctx.projects.flatMap((p) =>
        p.domains.map((d) => ({ ...d, project: p.name })),
      );
      const list = domains.length
        ? domains
            .map((d) => `- **${d.domain}** → ${d.project} (${d.verified ? 'verified' : 'not verified'}, SSL ${d.sslStatus})`)
            .join('\n')
        : 'You have no custom domains yet.';
      return {
        text: `${list}\nTo add one: enter it on the Domains page, set the DNS record shown, wait for verification — HTTPS is issued automatically after that.`,
        sources: [{ label: 'Domains', href: '/domains', detail: `${domains.length}` }],
        actions: [{ type: 'link', label: 'Open Domains', href: '/domains' }],
      };
    }
    case 'projects': {
      const list = ctx.projects.length
        ? ctx.projects
            .slice(0, 10)
            .map((p) => `- **${p.name}** (${p.framework}, ${p.appType}, ${p.status})`)
            .join('\n')
        : 'You have no projects yet.';
      const recent = ctx.deployments.slice(0, 5);
      const depText = recent.length
        ? `\nRecent deployments:\n${recent.map((d) => `- ${d.projectName}: ${d.status}${d.branch ? ` (${d.branch})` : ''}`).join('\n')}`
        : '';
      return {
        text: `You have ${ctx.projects.length} project(s) in this workspace:\n${list}${depText}`,
        sources: [
          { label: 'Projects', href: '/projects', detail: `${ctx.projects.length}` },
          { label: 'Deployments', href: '/deployments' },
        ],
        actions: [{ type: 'link', label: 'New project', href: '/new' }],
      };
    }
    case 'deploy-how': {
      return {
        text: 'Semay deploys **both frontend and backend**: frontend (React/Vite, Next.js, static), backend (NestJS/Express, Django/FastAPI, any Docker service), or full-stack — one repo can import as frontend + backend services (monorepo import). Start: New project → pick a GitHub repo or upload a ZIP → Semay builds it and gives you an HTTPS URL.',
        sources: [{ label: 'New project', href: '/new' }],
        actions: [{ type: 'link', label: 'Start deploying', href: '/new' }],
      };
    }
    case 'support': {
      return {
        text: 'For a human, open a ticket on the Help Desk. The support email is shown there.',
        sources: [{ label: 'Help Desk', href: '/support' }],
        actions: [{ type: 'link', label: 'Open Help Desk', href: '/support' }],
      };
    }
    default:
      return null;
  }
}
