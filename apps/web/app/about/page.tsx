import Link from "next/link";
import {
  ArrowRight,
  Boxes,
  CreditCard,
  Database,
  Gauge,
  HardDrive,
  Shield,
} from "lucide-react";

const values = [
  {
    title: "Local first",
    desc: "We solve problems that Ethiopian developers face every day: local payments, local latency, and local support.",
  },
  {
    title: "Simple tools",
    desc: "One console for apps, databases, storage, domains, and logs. No extra service to learn.",
  },
  {
    title: "Clear billing",
    desc: "Plan limits and usage are visible in the console. Prices are in Ethiopian Birr.",
  },
  {
    title: "Honest claims",
    desc: "We only describe features that work. When something is still in progress, we say so.",
  },
];

const capabilities = [
  {
    icon: Boxes,
    title: "Apps & containers",
    desc: "Deploy from Git or a ZIP archive, run Docker containers, and see build logs and runtime logs.",
  },
  {
    icon: Database,
    title: "Managed databases",
    desc: "Create PostgreSQL, MySQL, MongoDB, or Redis instances with backup and restore.",
  },
  {
    icon: HardDrive,
    title: "S3 storage",
    desc: "Create storage buckets, upload files, and control access with scoped keys.",
  },
  {
    icon: Gauge,
    title: "Monitoring",
    desc: "Read CPU, memory, and network samples from your running containers.",
  },
  {
    icon: Shield,
    title: "Security center",
    desc: "Enable two-factor sign-in, manage sessions, API keys, and workspace roles.",
  },
  {
    icon: CreditCard,
    title: "ETB billing",
    desc: "Choose a plan and pay in Ethiopian Birr through Chapa or Telebirr Direct.",
  },
];

export default function About() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* ── Hero ── */}
      <section className="relative py-24 px-4 text-center overflow-hidden">
        <div
          className="pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[600px] h-[600px] rounded-full opacity-10"
          style={{ background: "radial-gradient(circle, #0EA5E9, #10B981)" }}
        />
        <div className="relative max-w-3xl mx-auto space-y-5">
          <span className="inline-flex items-center gap-2 bg-[#0EA5E9]/10 text-[#0EA5E9] border border-[#0EA5E9]/30 rounded-full px-4 py-1.5 text-sm font-semibold">
            Our Story
          </span>
          <h1 className="font-display text-4xl sm:text-5xl font-bold text-[var(--text-primary)] leading-tight tracking-tight">
            Cloud tools built for
            <br />
            <span className="text-[#10B981]">Ethiopian developers</span>
          </h1>
          <p className="text-lg sm:text-xl text-[var(--text-muted)] leading-relaxed">
            Semay is a developer cloud platform built in Addis Ababa. It brings app
            hosting, managed databases, S3 storage, and Ethiopian Birr billing into
            one console.
          </p>
        </div>
      </section>

      {/* ── Mission ── */}
      <section className="py-20 px-4 bg-[var(--bg-surface)] border-y border-[var(--border-hairline)]">
        <div className="max-w-3xl mx-auto space-y-5 text-center">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)]">
            Our mission
          </h2>
          <p className="text-[var(--text-muted)] leading-relaxed">
            Developers in Ethiopia often pay for foreign cloud services with cards
            that do not work locally, and they wait for support in other time zones.
            Semay gives them a local option: deploy apps, create databases, store
            files, and pay in Birr through Chapa or Telebirr Direct.
          </p>
          <p className="text-[var(--text-muted)] leading-relaxed">
            The platform is under active development. Every feature listed on this
            page is implemented in the current version.
          </p>
        </div>
      </section>

      {/* ── What the platform does ── */}
      <section className="py-24 px-4">
        <div className="max-w-5xl mx-auto">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)] text-center mb-12">
            What Semay does
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {capabilities.map((c) => {
              const Icon = c.icon;
              return (
                <div
                  key={c.title}
                  className="p-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-3"
                >
                  <span className="inline-flex w-10 h-10 rounded-lg bg-[#0EA5E9]/10 text-[#0EA5E9] items-center justify-center">
                    <Icon className="w-5 h-5" />
                  </span>
                  <h3 className="font-semibold text-[var(--text-primary)]">
                    {c.title}
                  </h3>
                  <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                    {c.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── Values ── */}
      <section className="py-24 px-4 bg-[var(--bg-surface)] border-y border-[var(--border-hairline)]">
        <div className="max-w-5xl mx-auto">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)] text-center mb-12">
            What we stand for
          </h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {values.map((v) => (
              <div
                key={v.title}
                className="p-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-2"
              >
                <h3 className="font-semibold text-[var(--text-primary)]">
                  {v.title}
                </h3>
                <p className="text-sm text-[var(--text-muted)] leading-relaxed">
                  {v.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="py-24 px-4">
        <div className="max-w-2xl mx-auto text-center space-y-6">
          <h2 className="font-display text-3xl font-bold text-[var(--text-primary)]">
            Try the console
          </h2>
          <p className="text-[var(--text-muted)]">
            Create an account, deploy a project, and watch it run.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/register"
              className="h-11 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-sm font-semibold"
            >
              <span>Create account</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/contact"
              className="h-11 px-6 rounded-md semay-btn-secondary inline-flex items-center gap-2 text-sm font-semibold"
            >
              Contact us
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
