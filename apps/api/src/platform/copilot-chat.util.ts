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

export function isAmharic(text: string): boolean {
  return /[\u1200-\u137F]/.test(text || '');
}

export function detectCopilotIntent(message: string): CopilotIntent {
  const m = ` ${(message || '').toLowerCase()} `;
  if (
    /(why|what).*(fail|error|broke|crash)|diagnose|deploy.*fail|fail.*deploy|build.*(fail|error)|ለምን.*(ወድ|አልተሳካ|ስህተት)|ወድቋል|አልተሳካም/.test(
      m,
    )
  )
    return 'diagnose';
  if (
    /how much|pay|bill|cost|price|spend|cap|charge|invoice|birr|etb|ክፍያ|ምን ያህል|ወጪ|ዋጋ/.test(
      m,
    )
  )
    return 'billing';
  if (/database|postgres|mysql|mongo|redis|connect.*db|ዳታቤዝ|መገናኘት/.test(m))
    return 'database';
  if (/storage|bucket|upload|file|ማከማቻ|ፋይል/.test(m)) return 'storage';
  if (/domain|ssl|https|certificate|ዶሜይን/.test(m)) return 'domain';
  if (
    /how (do|to) (i )?deploy|deploy.*(frontend|backend|next|react|api)|frontend|backend|full.?stack|ማሰማራት|ዲፕሎይ/.test(
      m,
    )
  )
    return 'deploy-how';
  if (/support|help desk|contact|human|እርዳታ|ድጋፍ/.test(m)) return 'support';
  if (
    /my (projects|apps|deployments|workspace)|what do i have|status|overview|ፕሮጀክት|ሁኔታ/.test(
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
  am: boolean,
  canMutate: boolean,
): GroundedAnswer | null {
  switch (intent) {
    case 'billing': {
      const g = ctx.spendGuard;
      const lines = am
        ? [
            `የእርስዎ እቅድ **${ctx.planName}** ነው${ctx.planPriceEtb !== null ? ` (${etb(ctx.planPriceEtb)}/ወር)` : ''}።`,
            g.monthlyCapEtb === null
              ? 'Birr Spend Guard ገደብ አልተቀመጠም — ወጪዎን ለመገደብ በ Billing ገጽ ላይ ገደብ ያስቀምጡ።'
              : `Spend Guard ገደብዎ **${etb(g.monthlyCapEtb)}/ወር** ነው። በዚህ ወር ${etb(g.spentEtb)} ተጠቅሟል (${etb(g.paidEtb)} የተከፈለ${g.committedEtb ? ` + ${etb(g.committedEtb)} የታቀደ እድሳት` : ''})፣ ${etb(g.remainingEtb)} ቀርቷል። ሁኔታ: ${g.status === 'exceeded' ? 'ገደቡ ደርሷል — አዳዲስ የሚከፈልባቸው ግብዓቶች ቆመዋል፣ የሚሰሩ መተግበሪያዎችዎ ግን ይቀጥላሉ' : g.status === 'warning' ? 'ወደ ገደቡ እየቀረቡ ነው' : 'ከገደቡ በታች'}።`,
            'ከገደቡ በላይ Semay በፍጹም አይከፍልም።',
          ]
        : [
            `You are on the **${ctx.planName}** plan${ctx.planPriceEtb !== null ? ` (${etb(ctx.planPriceEtb)}/month)` : ''}${ctx.subscriptionStatus ? `, subscription ${ctx.subscriptionStatus.toLowerCase()}` : ''}${ctx.periodEnd ? `, current period ends ${ctx.periodEnd.slice(0, 10)}` : ''}.`,
            g.monthlyCapEtb === null
              ? 'No Birr Spend Guard cap is set yet — set one on the Billing page so a bill can never surprise you.'
              : `Your Spend Guard cap is **${etb(g.monthlyCapEtb)}/month**. This period ${etb(g.spentEtb)} counts against it (${etb(g.paidEtb)} paid${g.committedEtb ? ` + ${etb(g.committedEtb)} committed renewal` : ''}), leaving ${etb(g.remainingEtb)}. Status: ${g.status === 'exceeded' ? 'cap reached — new paid resources/checkouts pause, existing apps keep running' : g.status === 'warning' ? 'approaching the cap' : 'within cap'}.`,
            'Semay never charges past your cap.',
          ];
      return {
        text: lines.join('\n'),
        sources: [
          { label: am ? 'ክፍያ እና Spend Guard' : 'Billing & Spend Guard', href: '/billing', detail: ctx.planName },
        ],
        actions: [{ type: 'link', label: am ? 'ክፍያን ክፈት' : 'Open Billing', href: '/billing' }],
      };
    }
    case 'database': {
      const list = ctx.databases.length
        ? ctx.databases.map((d) => `- **${d.name}** (${d.type}, ${d.status})`).join('\n')
        : am
          ? 'እስካሁን ዳታቤዝ የለዎትም።'
          : 'You have no databases yet.';
      const steps = am
        ? 'ለመገናኘት: 1) በ Databases ገጽ ላይ ዳታቤዝ ይፍጠሩ። 2) በፕሮጀክትዎ Storage/Database ክፍል ውስጥ ያያይዙት — `DATABASE_URL` በራስ-ሰር ይገባል። 3) እንደገና ያሰማሩ። የይለፍ ቃል እዚህ በቻት ውስጥ በፍጹም አልሰጥም።'
        : 'To connect: 1) Create a database on the Databases page. 2) Attach it to your project — `DATABASE_URL` is injected automatically over the private network. 3) Redeploy. I never show passwords or connection strings in chat.';
      return {
        text: `${list}\n${steps}`,
        sources: [{ label: am ? 'ዳታቤዞች' : 'Databases', href: '/databases', detail: `${ctx.databases.length}` }],
        actions: [{ type: 'link', label: am ? 'ዳታቤዞችን ክፈት' : 'Open Databases', href: '/databases' }],
      };
    }
    case 'storage': {
      const list = ctx.buckets.length
        ? ctx.buckets
            .map((b) => `- **${b.name}** (${b.tier}, ${b.usedMb} / ${b.sizeMb} MB, ${b.isPublic ? 'public' : 'private'})`)
            .join('\n')
        : am
          ? 'እስካሁን የStorage ባኬት የለዎትም።'
          : 'You have no storage buckets yet.';
      return {
        text: `${list}\n${am ? 'ፋይሎች እንደገና ሲሰማሩ አይጠፉም። የባኬት ቁልፎች እዚህ አይታዩም።' : 'Files in buckets survive redeploys. Bucket secret keys are never shown in chat.'}`,
        sources: [{ label: am ? 'ማከማቻ' : 'Storage', href: '/storage', detail: `${ctx.buckets.length}` }],
        actions: [{ type: 'link', label: am ? 'ማከማቻን ክፈት' : 'Open Storage', href: '/storage' }],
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
        : am
          ? 'እስካሁን ብጁ ዶሜይን የለዎትም።'
          : 'You have no custom domains yet.';
      return {
        text: `${list}\n${am ? 'ዶሜይን ለመጨመር በ Domains ገጽ ላይ ያስገቡት፣ የDNS መዝገቡን ያስቀምጡ፣ ማረጋገጫውን ይጠብቁ — HTTPS በራስ-ሰር ይሰጣል።' : 'To add one: enter it on the Domains page, set the DNS record shown, wait for verification — HTTPS is issued automatically after that.'}`,
        sources: [{ label: am ? 'ዶሜይኖች' : 'Domains', href: '/domains', detail: `${domains.length}` }],
        actions: [{ type: 'link', label: am ? 'ዶሜይኖችን ክፈት' : 'Open Domains', href: '/domains' }],
      };
    }
    case 'projects': {
      const list = ctx.projects.length
        ? ctx.projects
            .slice(0, 10)
            .map((p) => `- **${p.name}** (${p.framework}, ${p.appType}, ${p.status})`)
            .join('\n')
        : am
          ? 'እስካሁን ፕሮጀክት የለዎትም።'
          : 'You have no projects yet.';
      const recent = ctx.deployments.slice(0, 5);
      const depText = recent.length
        ? `\n${am ? 'የቅርብ ጊዜ ማሰማራቶች' : 'Recent deployments'}:\n${recent.map((d) => `- ${d.projectName}: ${d.status}${d.branch ? ` (${d.branch})` : ''}`).join('\n')}`
        : '';
      return {
        text: `${am ? `በዚህ የስራ ቦታ ውስጥ ${ctx.projects.length} ፕሮጀክት አለዎት:` : `You have ${ctx.projects.length} project(s) in this workspace:`}\n${list}${depText}`,
        sources: [
          { label: am ? 'ፕሮጀክቶች' : 'Projects', href: '/projects', detail: `${ctx.projects.length}` },
          { label: am ? 'ማሰማራቶች' : 'Deployments', href: '/deployments' },
        ],
        actions: [{ type: 'link', label: am ? 'አዲስ ፕሮጀክት' : 'New project', href: '/new' }],
      };
    }
    case 'deploy-how': {
      return {
        text: am
          ? 'Semay frontend እና backend ሁለቱንም ያሰማራል: **Frontend** (React/Vite, Next.js, static)፣ **Backend** (NestJS/Express, Django/FastAPI, Docker)፣ ወይም **full-stack** — አንድ repo frontend + backend አገልግሎቶች ይሆናል (monorepo import)። ጀምር: New project → GitHub repo ይምረጡ ወይም ZIP ይስቀሉ → Semay ይገነባል እና HTTPS URL ይሰጣል።'
          : 'Semay deploys **both frontend and backend**: frontend (React/Vite, Next.js, static), backend (NestJS/Express, Django/FastAPI, any Docker service), or full-stack — one repo can import as frontend + backend services (monorepo import). Start: New project → pick a GitHub repo or upload a ZIP → Semay builds it and gives you an HTTPS URL.',
        sources: [{ label: am ? 'አዲስ ፕሮጀክት' : 'New project', href: '/new' }],
        actions: [{ type: 'link', label: am ? 'ማሰማራት ጀምር' : 'Start deploying', href: '/new' }],
      };
    }
    case 'support': {
      return {
        text: am
          ? 'ሰው እንዲረዳዎ በ Help Desk ላይ ትኬት ይክፈቱ — በአማርኛም በእንግሊዝኛም መጻፍ ይችላሉ። የድጋፍ ኢሜይል በዚያ ገጽ ላይ ይታያል።'
          : 'For a human, open a ticket on the Help Desk — you can write in Amharic or English. The support email is shown there.',
        sources: [{ label: am ? 'የእርዳታ ጠረጴዛ' : 'Help Desk', href: '/support' }],
        actions: [{ type: 'link', label: am ? 'Help Desk ክፈት' : 'Open Help Desk', href: '/support' }],
      };
    }
    default:
      return null;
  }
}
