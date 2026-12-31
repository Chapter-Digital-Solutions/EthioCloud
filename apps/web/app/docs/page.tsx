import Link from "next/link";

const sections = [
  {
    title: "Deploy a frontend",
    body: "New project → paste your GitHub repo (React, Vite, Next.js static export) → Semay detects the framework, builds it, and gives you a live URL with HTTPS. Every push to your branch redeploys; pull requests get preview URLs you can share before merging.",
  },
  {
    title: "Deploy a backend",
    body: "NestJS, Express, Django, FastAPI or any Dockerfile. Semay builds the container, injects your environment variables, health-checks it, and only swaps traffic when the new version is ready. Roll back to any previous deployment in one click.",
  },
  {
    title: "Frontend + backend together",
    body: "Monorepo? Import once and Semay detects both services. Link them in Env & Linking so the frontend receives the backend URL automatically — no hard-coded localhost, ever.",
  },
  {
    title: "Databases & storage",
    body: "Create a managed PostgreSQL/MySQL/MongoDB or an S3-compatible bucket, then attach it to your project. Connection variables are injected at deploy time; secrets are masked for VIEWER members and never shown in logs.",
  },
  {
    title: "Custom domains & SSL",
    body: "Project → Domains & SSL → add your domain. Semay shows the exact CNAME (subdomain) or A record (apex) to create at your registrar, verifies ownership, and provisions HTTPS automatically once DNS points to Semay.",
  },
  {
    title: "Billing & Birr Spend Guard",
    body: "Pay in ETB with Chapa or Telebirr. Set a hard monthly Birr cap in Billing: Semay warns at 80% and pauses new paid checkouts at the cap while your running apps keep running. You can never be charged past your cap.",
  },
  {
    title: "Semay Copilot",
    body: "Ask in English or Amharic: “Why did my deploy fail?”, “How much will I pay this month?” Copilot answers from your real projects, logs and bill, labels where each answer came from, and never changes anything without your confirmation.",
  },
  {
    title: "MCP for AI agents",
    body: "Create an API key (Settings → API Keys) with projects:read, projects:deploy or billing:read scopes, then point your MCP client at POST /api/v1/mcp with header Authorization: Bearer semay_…. Tools: list_projects, deploy_status, view_logs, trigger_redeploy, billing_status.",
  },
  {
    title: "Cron jobs & workers",
    body: "Durable Pipelines run scheduled jobs in Africa/Addis_Ababa time — nightly backups, reports, cleanups — with run history and retries, next to your app instead of on your laptop.",
  },
];

export default function DocsPage() {
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-12 text-white">
      <h1 className="text-4xl font-bold">Semay docs</h1>
      <p className="mt-2 opacity-70">Short, honest guides that match what the platform actually does. Stuck? Ask Copilot in your console or open Help Desk.</p>
      <div className="mt-8 space-y-4">
        {sections.map((s) => (
          <section key={s.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <h2 className="text-xl font-bold">{s.title}</h2>
            <p className="mt-2 leading-relaxed opacity-80">{s.body}</p>
          </section>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap gap-3 text-sm">
        <Link className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-black" href="/register">Start deploying</Link>
        <Link className="rounded-lg border border-white/20 px-4 py-2" href="/status">Platform status</Link>
        <Link className="rounded-lg border border-white/20 px-4 py-2" href="/report-abuse">Report abuse</Link>
      </div>
    </main>
  );
}
