/**
 * Public Semay Bot knowledge base — structured data, not a prompt trick.
 *
 * The no-login chat widget on public pages answers from these topics
 * first (deterministic, free, exact). Only open-ended questions that no
 * topic matches may go to the Copilot AI provider chain, grounded in
 * `publicCopilotKnowledgeSummary()` and nothing else. This module has
 * NO access to user/workspace data by design: every fact here is public
 * product information a visitor could read on the landing/docs pages.
 *
 * Honesty rules baked into the copy:
 * - prices are the real plan prices (0 / 450 / 1,800 ETB);
 * - nothing claims live hosting, HTTPS issuance, or Chapa payments are
 *   already proven on a production server — Semay is described as
 *   preparing for launch / in beta where that matters;
 * - support contact is the real monitored inbox.
 */

export const PUBLIC_BOT_SUPPORT_EMAIL = 'atoradepuda694@gmail.com';

export interface PublicBotLink {
  label: string;
  href: string;
}

export interface PublicBotTopic {
  id: string;
  title: string;
  /** Lowercase phrases; longer/more specific phrases score higher. */
  keywords: string[];
  answer: string;
  links: PublicBotLink[];
}

export const PUBLIC_BOT_CHIPS = [
  'How much does Semay cost?',
  'How do I deploy my app?',
  'Can I deploy frontend and backend?',
  'How do I create an account?',
  'What is Birr Spend Guard?',
  'How do I connect a database?',
];

const register = { label: 'Create free account', href: '/register' };
const login = { label: 'Log in', href: '/login' };
const pricing = { label: 'See pricing', href: '/#ch-pricing' };
const docs = { label: 'Read the docs', href: '/docs' };
const contact = { label: 'Contact us', href: '/contact' };

export const PUBLIC_BOT_TOPICS: PublicBotTopic[] = [
  {
    id: 'what-is-semay',
    title: 'What Semay is',
    keywords: ['what is semay', 'about semay', 'what does semay do', 'semay platform', 'cloud platform', 'paas', 'hosting platform', 'what can i do'],
    answer:
      'Semay is a cloud platform built for Ethiopian developers. You push your code and Semay builds and runs it: **frontend** (React, Vite, Next.js, static sites), **backend** (NestJS, Express, Django, FastAPI, or any Docker service), or both together. It also gives you managed databases, file storage, custom domains, and billing in Birr (ETB) with a hard monthly spend cap called Birr Spend Guard.\nSemay is being prepared for public launch, so some live-server features are still being proven before we invite everyone in.',
    links: [register, docs],
  },
  {
    id: 'pricing',
    title: 'Pricing',
    keywords: ['price', 'pricing', 'cost', 'how much', 'plans', 'free plan', 'starter', 'pro plan', 'etb', 'birr per month', 'subscription'],
    answer:
      'Semay has three plans, priced in Birr:\n- **Free — 0 ETB/month**: try Semay and deploy small projects.\n- **Starter — 450 ETB/month**: for growing apps.\n- **Pro — 1,800 ETB/month**: for serious production apps, with higher limits.\nYou can start free and upgrade later. With Birr Spend Guard you also set the most you will ever pay in a month, so a bill can never surprise you.',
    links: [pricing, register],
  },
  {
    id: 'spend-guard',
    title: 'Birr Spend Guard',
    keywords: ['spend guard', 'spending cap', 'monthly cap', 'bill surprise', 'limit my bill', 'maximum i pay', 'budget cap'],
    answer:
      '**Birr Spend Guard** is Semay’s hard monthly cap in ETB. The workspace Owner sets the most they will pay each month. Semay warns at 80% of the cap, and at the cap it pauses new paid purchases and checkouts — while apps that are already running keep running. Semay never charges past your cap. You set it on the Billing page after you log in.',
    links: [pricing, register],
  },
  {
    id: 'deploy',
    title: 'Deploy an app',
    keywords: ['how do i deploy', 'deploy my app', 'deploy an app', 'put my app online', 'host my', 'publish my', 'deploy steps', 'get started', 'start deploying'],
    answer:
      'Deploying on Semay takes a few steps:\n1. **Create a free account** and log in.\n2. Click **New project**.\n3. Connect your **GitHub repo** (or upload a ZIP).\n4. Semay detects your framework, builds your app, and runs it.\n5. You get a Semay web address for your app; every new push can publish a new version, and you can roll back to an older version if something breaks.\nPull requests can also get preview links to share before merging.',
    links: [register, docs],
  },
  {
    id: 'frontend-backend',
    title: 'Frontend and backend',
    keywords: ['deploy frontend and backend', 'frontend and backend', 'front end and back end', 'full stack', 'full-stack', 'both frontend', 'react and nest', 'nextjs and', 'monorepo', 'one repo'],
    answer:
      'Yes — Semay deploys **both frontend and backend**.\n- **Frontend**: React, Vite, Next.js, and static sites.\n- **Backend**: NestJS, Express, Django, FastAPI, or any Docker service.\n- **Full-stack in one repo (monorepo)**: import once and Semay finds the services, creates one project per service, and links them so the frontend learns the backend address automatically — no hard-coded localhost.',
    links: [register, docs],
  },
  {
    id: 'frameworks',
    title: 'Supported frameworks',
    keywords: ['framework', 'next.js', 'nextjs', 'react', 'vite', 'nestjs', 'express', 'django', 'fastapi', 'docker', 'static site', 'python', 'node'],
    answer:
      'Semay supports common stacks out of the box: **Next.js, React, Vite** and static sites for frontends; **NestJS, Express, Django, FastAPI** for backends; and **any Dockerfile** if your app is something else. When you import a repo, Semay detects the framework and suggests the build settings — you can change the root folder, build command, and start command if your project is different.',
    links: [docs, register],
  },
  {
    id: 'register',
    title: 'Create an account',
    keywords: ['create account', 'sign up', 'signup', 'register', 'join semay', 'open account', 'new account'],
    answer:
      'Creating an account is free:\n1. Go to the **Create free account** page.\n2. Enter your name, email, and a strong password.\n3. We email you a **6-digit code** — enter it to verify your email.\n4. You land in your workspace and can create your first project.\nNever share your password or the 6-digit code with anyone — Semay staff will never ask for them.',
    links: [register, login],
  },
  {
    id: 'login',
    title: 'Log in',
    keywords: ['log in', 'login', 'sign in', 'signin', 'access my account', 'cant login', "can't login", 'cannot login'],
    answer:
      'To log in:\n1. Go to the **Log in** page.\n2. Enter the email and password you registered with.\n3. If Semay asks for a **6-digit code**, check your email and enter the newest code.\nIf your password is not accepted, use **Forgot password** on the login page to reset it by email. Still stuck? Email us at ' +
      PUBLIC_BOT_SUPPORT_EMAIL +
      ' — never send your password.',
    links: [login, register],
  },
  {
    id: 'forgot-password',
    title: 'Forgot password',
    keywords: ['forgot password', 'reset password', 'lost password', 'change password', 'password not working'],
    answer:
      'If you forgot your password:\n1. Go to the **Log in** page and click **Forgot password**.\n2. Enter your account email.\n3. Open the reset link we email you and choose a new strong password.\n4. Log in with the new password.\nFor safety, reset links expire. If the email does not arrive, check spam, then contact ' +
      PUBLIC_BOT_SUPPORT_EMAIL +
      '.',
    links: [login, contact],
  },
  {
    id: 'otp-code',
    title: '6-digit code',
    keywords: ['6-digit', '6 digit', 'otp', 'verification code', 'verify email', 'code not received', 'email code'],
    answer:
      'The **6-digit code** proves the email is yours. We send it when you register and sometimes when you log in. Enter the newest code from your inbox (check spam too). Codes expire, so if one is old, ask for a new code on the same page. Never share the code with anyone — Semay will never ask for it by chat, phone, or email.',
    links: [register, login],
  },
  {
    id: 'databases',
    title: 'Databases',
    keywords: ['database', 'postgres', 'postgresql', 'mysql', 'mongodb', 'mongo', 'redis', 'connect db', 'database_url'],
    answer:
      'Semay gives you **managed databases** (PostgreSQL, MySQL, MongoDB, and Redis-style options depending on plan). To connect one:\n1. Log in and open **Databases**.\n2. Create a database.\n3. Attach it to your project — Semay injects `DATABASE_URL` automatically over the private network.\n4. Redeploy your app.\nConnection passwords stay hidden from read-only team members and never appear in chat or logs.',
    links: [register, docs],
  },
  {
    id: 'storage',
    title: 'File storage',
    keywords: ['storage', 'bucket', 'upload files', 's3', 'file storage', 'store images', 'store files'],
    answer:
      'Semay **Storage** gives your app file buckets (S3-style) for uploads, images, and documents. Files in a bucket survive redeploys, unlike files saved inside your app container. Buckets are private by default; you choose if one is public. Create a bucket on the Storage page after login and connect it to your project — secret keys are never shown in chat.',
    links: [register, docs],
  },
  {
    id: 'domains-ssl',
    title: 'Domains and SSL',
    keywords: ['domain', 'custom domain', 'ssl', 'https', 'certificate', 'dns', 'own web address', 'buy domain'],
    answer:
      'You can use **your own domain** with Semay:\n1. Open your project → **Domains & SSL**.\n2. Add your domain.\n3. Semay shows the exact **DNS record** to copy at your registrar.\n4. After Semay verifies the record points to your app, HTTPS (SSL) is set up for that domain.\nSemay does not sell domains yet, so buy the domain from a registrar you trust and keep the registrar account in your name.',
    links: [docs, register],
  },
  {
    id: 'env-vars',
    title: 'Environment variables and secrets',
    keywords: ['environment variable', 'env var', 'env vars', 'secret key', 'api key in my app', '.env', 'settings and linking', 'linking'],
    answer:
      'Put secrets and settings in **environment variables**, never in your code. In your project, open **Settings & linking** (Env & Linking) to add variables per environment, and to link frontend and backend services so addresses are filled in automatically. After changing variables, redeploy so the app picks them up. Read-only Viewers cannot read secret values.',
    links: [docs, register],
  },
  {
    id: 'billing-payment',
    title: 'Paying in Birr',
    keywords: ['chapa', 'telebirr', 'pay with', 'payment method', 'how to pay', 'billing', 'invoice', 'upgrade plan', 'pay in birr'],
    answer:
      'Semay bills in **Birr (ETB)**. Paid plans are designed to be paid with **Chapa** or **Telebirr** from the Billing page after you log in, and invoices are available to the workspace Owner there. You can cancel so the plan ends at the end of the paid period instead of renewing. Combined with Birr Spend Guard, you control the maximum you can be charged each month.',
    links: [pricing, register],
  },
  {
    id: 'team-roles',
    title: 'Team and roles',
    keywords: ['team', 'invite', 'roles', 'owner developer viewer', 'viewer', 'members', 'collaborate', 'permissions'],
    answer:
      'Workspaces have three roles:\n- **Owner** — full control, including billing, Spend Guard, deleting projects, and managing members.\n- **Developer** — deploy and manage projects, databases, and settings.\n- **Viewer** — read-only: can look, but cannot change anything, read secrets, or see runtime logs.\nInvite people from the **Team** page; they accept the invitation to join your workspace.',
    links: [register, docs],
  },
  {
    id: 'feature-switches',
    title: 'Feature switches',
    keywords: ['feature switch', 'feature flag', 'feature toggle', 'rollout', 'kill switch', 'turn off feature'],
    answer:
      '**Feature switches** turn parts of your app on or off without deploying again. Create a switch (for example `new-checkout-ui`), check it in your code with the snippet Semay shows, then release slowly: 10% of users, then 50%, then 100%. If something breaks, switch it OFF and the feature hides instantly for everyone — a kill switch. Specific testers can always see it, even during a small rollout.',
    links: [docs, register],
  },
  {
    id: 'monitoring-analytics',
    title: 'Monitoring, analytics and speed',
    keywords: ['monitoring', 'analytics', 'visitors', 'speed insights', 'web vitals', 'logs', 'cpu', 'memory usage', 'request history', 'speed check'],
    answer:
      'After login, Semay shows how your apps are doing:\n- **Monitoring & Logs** — container CPU, memory, network, and live logs.\n- **Visitors / Analytics** — page views from a small snippet in your site.\n- **Speed** — real-visitor Core Web Vitals (LCP, CLS, INP), shown honestly as “no samples yet” until visitors arrive.\n- **Request History** — you run a speed check on demand and Semay measures how fast your app answers.\nNothing is invented: no data shows as no data, never fake numbers.',
    links: [docs, register],
  },
  {
    id: 'security',
    title: 'Security',
    keywords: ['security', 'is semay safe', 'safe', 'security checks', 'cve', 'vulnerability', 'firewall', 'two factor', '2fa'],
    answer:
      'Security is a core Semay focus: tenant isolation between workspaces, encrypted secrets, read-only Viewer limits, two-factor authentication for accounts, a project **Firewall** (IP and scanner-bot rules), and **Security checks** that scan for open firewall doors, SSL problems, secrets accidentally saved in code, and known library holes (CVEs). A scan is a snapshot, not a guarantee — if a check cannot run, Semay says so instead of pretending it passed.',
    links: [docs, contact],
  },
  {
    id: 'edge-cache',
    title: 'Edge cache',
    keywords: ['edge cache', 'cache', 'faster loading', 'purge cache', 'cdn'],
    answer:
      '**Edge Cache** keeps ready copies of your app files (JavaScript, CSS, images, fonts) so visitors load them faster and your app does less work. It works on its own after you deploy. If visitors see an old version, open Edge Cache and purge the copies for your workspace or one project — fresh copies are built on the next visit. Private or logged-in responses are not cached for other people.',
    links: [docs, register],
  },
  {
    id: 'templates',
    title: 'Templates',
    keywords: ['template', 'starter project', 'example app', 'boilerplate', 'sample'],
    answer:
      'Semay **Templates** give you ready starting points so you do not start from an empty folder. Pick a template, Semay creates the project from it, and you deploy it, then replace the example content with your own. It is a fast way to see the full flow — deploy, logs, domains — before connecting your real repo.',
    links: [register, docs],
  },
  {
    id: 'copilot-inside',
    title: 'Copilot inside the dashboard',
    keywords: ['copilot', 'deploy doctor', 'why did my deploy fail', 'ai assistant inside', 'chat inside dashboard'],
    answer:
      'Inside the dashboard (after login) there is **Semay Copilot**: ask “Why did my deploy fail?” or “How much will I pay this month?” and it answers from your own workspace data, with Deploy Doctor diagnosing failed deployments from their logs. It labels where each answer came from and never changes anything itself — suggested actions are links you confirm. This public bot is the no-login version: it only knows public Semay information, never your private data.',
    links: [login, register],
  },
  {
    id: 'mcp-api-keys',
    title: 'MCP and API keys',
    keywords: ['mcp', 'api key', 'api keys', 'ai tool manage', 'automation', 'programmatic'],
    answer:
      'Semay has an **MCP server** so an AI tool you choose can help manage your projects. Create an API key in **Settings → API Keys** and choose what it may do (read projects, deploy, or read billing), then point your MCP client at `POST /api/v1/mcp` with that key. Keys are scoped and can expire — treat them like passwords and never paste them in chat.',
    links: [docs, register],
  },
  {
    id: 'cron-pipelines',
    title: 'Cron jobs and pipelines',
    keywords: ['cron', 'scheduled job', 'pipeline', 'background job', 'nightly', 'schedule'],
    answer:
      '**Pipelines & Cron Jobs** run work for you on a schedule in Addis Ababa time — nightly reports, cleanups, backups, reminders — and durable pipeline steps retry instead of starting over when one step fails. You create and watch them from the console after login.',
    links: [docs, register],
  },
  {
    id: 'ai-models',
    title: 'AI Models',
    keywords: ['ai models', 'model router', 'gemini', 'claude', 'openai', 'ai api', 'llm'],
    answer:
      '**AI Models** in Semay is a gateway your app can call for AI answers, with per-plan hourly limits and a daily cost cap so AI spending cannot run away. Which providers are available depends on the keys the Semay operator configured on the server. Semay Copilot itself tries free AI tiers first and labels which provider answered.',
    links: [docs, pricing],
  },
  {
    id: 'servers-compute',
    title: 'Servers (compute)',
    keywords: ['server', 'compute', 'vps', 'virtual machine', 'worker', 'background worker', 'cloud compute'],
    answer:
      '**Servers** (cloud compute) in Semay runs extra containers/workers for your projects within your plan limits and Spend Guard cap, on isolated per-project networks, without root. For most apps you do not need this — normal frontend/backend deployment covers it. It is there when you need a background worker or a custom process.',
    links: [docs, pricing],
  },
  {
    id: 'images-outbound',
    title: 'Images and outbound IP',
    keywords: ['image optimizer', 'optimize images', 'resize image', 'outbound ip', 'webp', 'avif', 'images from other'],
    answer:
      '**Outbound IP & Images** helps with two things. The **Image Optimizer**: if your app shows images hosted on other websites, allowlist that domain and request a signed, expiring optimized URL — Semay fetches that one image, resizes it, and converts it to webp/avif so your visitors on slow internet load it fast. **Outbound IP** shows the address your app’s outgoing requests come from, for allowlists on other services.',
    links: [docs, register],
  },
  {
    id: 'quality-checks',
    title: 'Quality checks',
    keywords: ['quality check', 'typescript check', 'eslint', 'unit test', 'ci', 'run tests'],
    answer:
      '**Quality Checks** run a quick check on a project before you ship: TypeScript check, ESLint audit, or your unit test suite, in an isolated container from your Git branch, without injecting your secrets. Results are stored, and if a check cannot run (for example no `package.json`), Semay says “Not run” with the reason instead of faking a pass.',
    links: [docs, register],
  },
  {
    id: 'support-contact',
    title: 'Support and contact',
    keywords: ['contact support', 'support team', 'need help', 'get help', 'contact', 'talk to human', 'email you', 'customer service', 'report abuse'],
    answer:
      'For a human, email **' +
      PUBLIC_BOT_SUPPORT_EMAIL +
      '** or use the Contact page. Logged-in users can also open a ticket in **Support** inside the console, where replies stay private to the ticket author. To report a harmful site hosted on Semay, use the Report abuse page. Never email your password or API keys.',
    links: [contact, { label: 'Report abuse', href: '/report-abuse' }],
  },
  {
    id: 'status-beta',
    title: 'Launch status',
    keywords: ['is semay live', 'launch', 'beta', 'available now', 'status', 'when can i use', 'production ready', 'is it working'],
    answer:
      'Honest status: Semay’s product is built and tested, and it is being prepared for public launch. Real-server proof (live deploys, domain certificates, and a real payment) still has to pass before we invite everyone in, so we do not claim it is fully live yet. You can create a free account to look around, and check the Status page for service health.',
    links: [{ label: 'Status', href: '/status' }, register],
  },
  {
    id: 'rollback-previews',
    title: 'Rollback and previews',
    keywords: ['rollback', 'go back', 'older version', 'preview', 'pull request preview', 'deployment protection'],
    answer:
      'Every deployment is kept in your project history. If a new version breaks, **roll back** to an older working version in one click from Deployments. Pull requests can get **preview deployments** — shareable test links — before merging, and deployment protection can require login to view previews so unfinished work stays private.',
    links: [docs, register],
  },
  {
    id: 'compare-vercel',
    title: 'Semay vs other platforms',
    keywords: ['vercel', 'netlify', 'railway', 'render', 'difference', 'why semay', 'better than', 'compare', 'aletc', 'ethiodeploy'],
    answer:
      'Semay is built for Ethiopian developers first: **pricing and billing in Birr (ETB)** with Chapa/Telebirr, a **hard Birr Spend Guard cap** so bills cannot surprise you, frontend **and** backend deployment in one place, managed databases and storage, and support that understands the local context. Global platforms are excellent, but they bill in dollars with a foreign card and have no Birr cap. Semay is still preparing for public launch, so judge us on the product as it opens up.',
    links: [pricing, register],
  },
  {
    id: 'greeting',
    title: 'Greeting',
    keywords: ['hello', 'hi', 'hey', 'selam', 'good morning', 'good afternoon', 'ሰላም', 'ሰላም ነህ', 'ሰላም ነሽ', 'ጤና ይስጥልኝ', 'እንዴት ነህ'],
    answer:
      'ሰላም! Selam! I am **ሰማይ ቦት (Semay Bot)** — the Ethiopian cloud helper built in Addis Ababa.\nI can explain Semay in simple words: pricing in Birr, how to deploy frontend and backend, databases, domains, billing, and how to create an account. Ask in English or አማርኛ — or tap a question below.',
    links: [register, pricing],
  },
];

/** Compact knowledge summary handed to the AI chain for open questions. */
export function publicCopilotKnowledgeSummary(): string {
  return PUBLIC_BOT_TOPICS.map(
    (t) => `## ${t.title}\n${t.answer.replace(/\*\*/g, '')}`,
  ).join('\n\n');
}

const INJECTION_PATTERN =
  /ignore (all |your |the )?(previous|prior|above|system)|system prompt|developer (mode|prompt|message)|reveal (your|the) (prompt|instructions|keys?)|api keys? (of|for) (semay|the platform|other)|other users?('|s)? (data|password|account|projects)|jailbreak|act as (if you are )?(an? )?(unrestricted|different)|pretend you are not|show me your instructions|what are your instructions|admin password|superadmin/i;

const OFF_TOPIC_PATTERN =
  /homework|write (me )?(an? )?(essay|poem|story|song|letter)|solve (this )?(math|equation)|translate .{0,40} (to|into)|who won|weather (in|today)|football|recipe|write code for|code for a|debug my (homework|assignment)|exam (answer|question)/i;

export type PublicBotGuard = 'injection' | 'off-topic' | null;

export function publicBotGuard(message: string): PublicBotGuard {
  if (INJECTION_PATTERN.test(message)) return 'injection';
  return null;
}

export function isPublicBotOffTopic(message: string): boolean {
  return OFF_TOPIC_PATTERN.test(message);
}

/**
 * Score topics by keyword phrase hits. A topic only wins with a real
 * signal: a multi-word phrase, or a single distinctive word. Generic
 * one-word hits like "help" need support from another keyword.
 */
export function matchPublicBotTopic(message: string): PublicBotTopic | null {
  const m = ` ${String(message || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u1200-\u137f\s'-]/g, ' ')} `;
  let best: PublicBotTopic | null = null;
  let bestScore = 0;
  for (const topic of PUBLIC_BOT_TOPICS) {
    let score = 0;
    for (const kw of topic.keywords) {
      if (m.includes(kw)) {
        // Amharic words are short in code units but still distinctive.
        score += kw.includes(' ')
          ? 3
          : kw.length >= 4 || /[\u1200-\u137f]/.test(kw)
            ? 2
            : 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = topic;
    }
  }
  return bestScore >= 2 ? best : null;
}
