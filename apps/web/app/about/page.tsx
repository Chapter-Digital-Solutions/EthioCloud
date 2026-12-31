import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

const values = [
  {
    title: "Local first",
    desc: "We solve problems Ethiopian developers face every day: paying in Birr without a USD card, capping spend before it surprises you, and working in Amharic or English.",
  },
  {
    title: "Simple tools",
    desc: "One console for apps, databases, storage, domains, and logs. No extra service to learn.",
  },
  {
    title: "Clear billing",
    desc: "Prices are in Ethiopian Birr, and the Birr Spend Guard lets you set a hard monthly cap with optional auto-pause.",
  },
  {
    title: "Honest claims",
    desc: "We only describe features that work. When something is still in progress, we say so — including on this page.",
  },
];

const capabilities = [
  {
    title: "Apps & containers",
    spec: "GitHub push · ZIP upload · Docker",
    desc: "Deploy from a connected GitHub repository or a ZIP archive, run Docker containers, and read build and runtime logs.",
  },
  {
    title: "Managed databases",
    spec: "PostgreSQL · MySQL · MongoDB · Redis",
    desc: "Create database instances next to your app, with backup and restore from the console.",
  },
  {
    title: "S3 storage",
    spec: "MinIO · presigned URLs · scoped keys",
    desc: "Create storage buckets, upload files, and control access with scoped keys.",
  },
  {
    title: "Monitoring",
    spec: "CPU · memory · network samples",
    desc: "Read samples from your running containers when the API reports them — no sample data, no invented charts.",
  },
  {
    title: "Security center",
    spec: "2FA · sessions · API keys · audit logs",
    desc: "Enable two-factor sign-in, manage sessions and API keys, and see who did what in your workspace.",
  },
  {
    title: "ETB billing",
    spec: "Chapa · Telebirr Direct · Birr Spend Guard",
    desc: "Choose a plan and pay in Ethiopian Birr. Set a hard monthly cap so a bill can never surprise you.",
  },
];

export default function About() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ── Masthead: editorial, left-aligned, no gradient blob ── */}
      <section className="px-4 sm:px-6 lg:px-8 pt-20 pb-16">
        <div className="max-w-7xl mx-auto">
          <p className="font-mono text-[12px] uppercase tracking-[0.22em] semay-accent-text">
            ሰማይ · About Semay · Addis Ababa
          </p>
          <h1
            className="font-display font-bold leading-[0.98] max-w-4xl mt-6"
            style={{ fontSize: "clamp(2.4rem, 5.5vw, 4.5rem)", letterSpacing: "-0.04em" }}
          >
            Cloud tools built for{" "}
            <span className="font-serif italic font-normal semay-accent-text">Ethiopian</span>{" "}
            developers.
          </h1>
          <div className="grid md:grid-cols-2 gap-8 mt-10 max-w-5xl">
            <p className="text-base sm:text-lg text-[var(--text-muted)] leading-relaxed">
              Semay — ሰማይ, “sky” — is a developer cloud platform built in
              Addis Ababa. It brings app hosting, managed databases, S3
              storage, and Ethiopian Birr billing into one console.
            </p>
            <p className="text-base text-[var(--text-muted)] leading-relaxed">
              Developers in Ethiopia often pay for foreign cloud services
              with cards that do not work locally, and wait for support in
              other time zones. Semay is the local option: deploy apps,
              create databases, store files, and pay in Birr through Chapa
              or Telebirr Direct.
            </p>
          </div>

          {/* Birr ledger strip — same real numbers as the pricing page */}
          <div className="border-y border-[var(--border-hairline)] py-4 mt-12 max-w-3xl">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 font-mono text-xs sm:grid-cols-4">
              <div>
                <dt className="uppercase tracking-wider text-[var(--text-muted)]">Free</dt>
                <dd className="mt-1 text-sm">0 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
              </div>
              <div>
                <dt className="uppercase tracking-wider text-[var(--text-muted)]">Starter</dt>
                <dd className="mt-1 text-sm">450 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
              </div>
              <div>
                <dt className="uppercase tracking-wider text-[var(--text-muted)]">Pro</dt>
                <dd className="mt-1 text-sm">1,800 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
              </div>
              <div>
                <dt className="uppercase tracking-wider text-[var(--text-muted)]">Spend cap</dt>
                <dd className="mt-1 text-sm">You set it, in Birr</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {/* ── Honest status ── */}
      <section className="px-4 sm:px-6 lg:px-8 pb-16">
        <div className="max-w-7xl mx-auto border-l-2 border-[#10B981] pl-5 sm:pl-8 max-w-3xl">
          <h2 className="font-display text-2xl font-bold">Where Semay stands today</h2>
          <p className="mt-3 text-[var(--text-muted)] leading-relaxed">
            The platform is under active development and runs on a single
            server today — there is no multi-region edge network yet, and we
            will not pretend otherwise. Every feature listed below is
            implemented in the current version; anything not yet built is
            labelled as planned, not presented as live. Keep your own
            off-host backups of anything you cannot lose.
          </p>
        </div>
      </section>

      {/* ── Capabilities as a ruled index, not identical cards ── */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 border-t border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto">
          <p className="font-mono text-[12px] uppercase tracking-[0.22em] semay-accent-text">
            The platform
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold mt-3 mb-10">
            What Semay does
          </h2>
          <div className="border-t border-[var(--border-hairline)]">
            {capabilities.map((c, idx) => (
              <div
                key={c.title}
                className="grid grid-cols-12 gap-3 sm:gap-6 items-baseline border-b border-[var(--border-hairline)] py-6"
              >
                <span className="col-span-2 sm:col-span-1 font-mono text-xs semay-accent-text">
                  {String(idx + 1).padStart(2, "0")} /
                </span>
                <h3 className="col-span-10 sm:col-span-3 font-display text-xl font-bold">
                  {c.title}
                </h3>
                <p className="col-span-12 sm:col-span-5 text-sm text-[var(--text-muted)] leading-relaxed">
                  {c.desc}
                </p>
                <p className="col-span-12 sm:col-span-3 font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)] sm:text-right">
                  {c.spec}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Values ── */}
      <section className="px-4 sm:px-6 lg:px-8 py-16 border-t border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto grid lg:grid-cols-12 gap-10">
          <div className="lg:col-span-4">
            <p className="font-mono text-[12px] uppercase tracking-[0.22em] semay-accent-text">
              Principles
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold mt-3">
              What we{" "}
              <span className="font-serif italic font-normal semay-accent-text">stand</span> for
            </h2>
          </div>
          <div className="lg:col-span-8 grid sm:grid-cols-2 gap-x-12 gap-y-10">
            {values.map((v, idx) => (
              <div key={v.title} className="border-t border-[var(--border-hairline)] pt-5 space-y-2">
                <p className="font-mono text-[12px] semay-accent-text">
                  {String(idx + 1).padStart(2, "0")} /
                </p>
                <h3 className="font-display text-lg font-semibold">{v.title}</h3>
                <p className="text-sm text-[var(--text-muted)] leading-relaxed">{v.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="px-4 sm:px-6 lg:px-8 py-20 border-t border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-end justify-between gap-8">
          <div className="space-y-3 max-w-2xl">
            <h2
              className="font-display font-bold leading-[0.98]"
              style={{ fontSize: "clamp(2rem, 4vw, 3.2rem)", letterSpacing: "-0.04em" }}
            >
              Try the console. Set your cap before you spend.
            </h2>
            <p className="text-[var(--text-muted)]">
              Create a free account, deploy a project, and watch it run.
              Questions first? Email{" "}
              <a href={SUPPORT_MAILTO} className="underline underline-offset-4 text-[var(--text-primary)] semay-focusable">
                {SUPPORT_EMAIL}
              </a>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/register"
              className="h-12 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-sm font-semibold"
            >
              <span>Create account</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/contact"
              className="h-12 px-6 rounded-md semay-btn-secondary inline-flex items-center text-sm font-semibold"
            >
              Contact us
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
