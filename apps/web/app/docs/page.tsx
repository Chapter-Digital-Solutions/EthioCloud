import Link from "next/link";

const sections = [
  {
    title: "Deploy a frontend",
    body: "Put a website online: New project → paste your GitHub repo (React, Vite, Next.js) → Semay works out the framework, builds it, and gives you a live web address with HTTPS. Every push publishes a new version; pull requests get test links you can share before merging.",
  },
  {
    title: "Deploy a backend",
    body: "Put a server app online: NestJS, Express, Django, FastAPI or any Dockerfile. Semay builds it, adds your secret settings, checks it is healthy, and only sends visitors to the new version when it is ready. You can go back to any older version in one click.",
  },
  {
    title: "Frontend + backend together",
    body: "Website and server in one repo? Import once and Semay finds both. Link them in Env & Linking so the website learns the server address automatically — no hard-coded localhost, ever.",
  },
  {
    title: "Databases & storage",
    body: "Create a database (PostgreSQL, MySQL or MongoDB) or a file folder (bucket), then connect it to your project. Semay adds the connection settings for you when you deploy; secrets stay hidden from read-only members and never appear in logs.",
  },
  {
    title: "Custom domains & SSL",
    body: "Use your own web address: Project → Domains & SSL → add your domain. Semay shows the exact DNS record to copy at your registrar, checks it is yours, and turns on HTTPS (SSL) automatically once the record points to Semay.",
  },
  {
    title: "Billing & Birr Spend Guard",
    body: "Pay in Birr with Chapa or Telebirr. Set the most you will pay each month in Billing: Semay warns you at 80% and stops new paid purchases at your cap, while your running apps keep running. You can never be charged past your cap.",
  },
  {
    title: "Semay Copilot & Semay Bot",
    body: "Visitors: tap “Chat with us” on any public page — Semay Bot answers pricing, deploy steps and getting-started questions from public help knowledge, no login needed, and never sees private data. Logged in: ask Copilot “Why did my deploy fail?” or “How much will I pay this month?” — it answers from your real projects, logs and bill, labels where each answer came from, and never changes anything without your confirmation.",
  },
  {
    title: "Let an AI tool manage Semay (MCP)",
    body: "An AI assistant can check and deploy your projects for you. Create an API key (Settings → API Keys) and choose what it may do (read projects, deploy, or read billing), then point your MCP client at POST /api/v1/mcp with header Authorization: Bearer semay_…. Tools: list_projects, deploy_status, view_logs, trigger_redeploy, billing_status.",
  },
  {
    title: "Scheduled jobs & background tasks",
    body: "Semay runs jobs for you on a schedule in Addis Ababa time — nightly backups, reports, cleanups — and retries a failed step instead of starting over. See Scheduled jobs & pipelines in your console.",
  },
];

export default function DocsPage() {
  return (
    <main className="mx-auto min-h-screen max-w-4xl px-4 py-12 text-white">
      <h1 className="text-4xl font-bold">Semay docs</h1>
      <p className="mt-2 opacity-70">In short: Semay puts your app online from your code, gives it a database and storage if needed, and you pay in Birr. Start with “Deploy a frontend” or “Deploy a backend” below. Stuck? Tap “Chat with us” (Semay Bot, no login needed), ask Copilot in your console, or open Support.</p>
      <div className="mt-8 space-y-4">
        {sections.map((s) => (
          <section key={s.title} className="rounded-2xl border border-white/10 bg-white/[0.03] p-6">
            <h2 className="text-xl font-bold">{s.title}</h2>
            <p className="mt-2 leading-relaxed opacity-80">{s.body}</p>
          </section>
        ))}
      </div>
      <div className="mt-8 flex flex-wrap gap-3 text-sm">
        <Link className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-black" href="/register">Create free account</Link>
        <Link className="rounded-lg border border-white/20 px-4 py-2" href="/status">Is Semay working? Status</Link>
        <Link className="rounded-lg border border-white/20 px-4 py-2" href="/report-abuse">Report abuse</Link>
      </div>
    </main>
  );
}
