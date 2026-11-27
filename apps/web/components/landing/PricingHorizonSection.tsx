import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";

const PLANS = [
  {
    name: "Hobby",
    price: "0 ETB",
    period: "/mo",
    desc: "For students, hackathons, and weekend prototypes.",
    features: [
      "2 Dockerized Services",
      "512 MB RAM / 0.5 vCPU",
      "1 GB MinIO S3 Storage",
      "Auto-SSL & *.semay.app Subdomain",
    ],
    cta: "Start Hobby",
    highlight: false,
  },
  {
    name: "Starter",
    price: "450 ETB",
    period: "/mo",
    desc: "For solo Ethiopian founders shipping production apps.",
    features: [
      "5 Always-On Services",
      "1 GB RAM / 1 vCPU per Container",
      "1 Managed PostgreSQL or MongoDB",
      "20 GB S3 Storage + Custom Domains",
    ],
    cta: "Deploy Starter",
    highlight: true,
  },
  {
    name: "Pro Team",
    price: "1,800 ETB",
    period: "/mo",
    desc: "For growing engineering teams scaling full-stack.",
    features: [
      "Unlimited Services & Team RBAC",
      "4 GB RAM / 2 vCPU per Container",
      "Automated Daily MinIO Backups",
      "100 GB S3 + Chapa/Telebirr Invoices",
    ],
    cta: "Go Pro Team",
    highlight: false,
  },
];

export function PricingHorizonSection() {
  return (
    <>
      {/* ── 7. ARCHITECTURAL PRICING GRID ─────────────────────── */}
      <section id="pricing" className="border-b border-[var(--border-hairline)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 border-x border-[var(--border-hairline)] py-20 sm:py-28">
          <div className="max-w-2xl mb-12">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F59E0B] mb-2">
              05 — Pricing
            </p>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)]">
              Transparent tiers in Ethiopian Birr.
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[var(--text-muted)]">
              Predictable local pricing with zero foreign exchange fees. Upgrade anytime via Chapa or Telebirr.
            </p>
          </div>

          <div className="grid md:grid-cols-3 border border-[var(--border-hairline)] rounded-md overflow-hidden bg-[var(--border-hairline)] gap-px">
            {PLANS.map((plan) => (
              <div
                key={plan.name}
                className="bg-[var(--bg-surface)] p-7 sm:p-8 flex flex-col justify-between space-y-8"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-base font-bold font-mono uppercase tracking-wider text-[var(--text-primary)]">
                      {plan.name}
                    </h3>
                    {plan.highlight && (
                      <span className="font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 rounded-sm bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/30">
                        Recommended
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5 mb-3">
                    <span className="text-4xl font-bold tracking-tight font-mono text-[var(--text-primary)]">
                      {plan.price}
                    </span>
                    <span className="text-xs font-mono text-[var(--text-muted)]">
                      {plan.period}
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm text-[var(--text-muted)] leading-relaxed mb-7">
                    {plan.desc}
                  </p>

                  <ul className="space-y-3 pt-5 border-t border-[var(--border-hairline)]">
                    {plan.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-start gap-2.5 text-xs sm:text-sm text-[var(--text-primary)]"
                      >
                        <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <Link
                  href="/register"
                  className={`h-10 px-5 rounded-md inline-flex items-center justify-center gap-2 text-xs font-semibold ${
                    plan.highlight ? "semay-btn-primary" : "semay-btn-secondary"
                  }`}
                >
                  <span>{plan.cta}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 8. FULL ARCHITECTURAL FOOTER ──────────────────────── */}
      <footer className="relative overflow-hidden bg-[var(--bg-canvas)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 border-x border-[var(--border-hairline)] pt-16 pb-12 relative z-10">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-8 pb-14 border-b border-[var(--border-hairline)]">
            <div className="col-span-2 md:col-span-1 space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-md bg-[#F59E0B] flex items-center justify-center font-mono font-bold text-xs text-[#0A0A0C]">
                  S
                </div>
                <span className="font-mono font-bold text-sm uppercase text-[var(--text-primary)]">
                  Semay
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                Ethiopian developer cloud for containers, managed databases, and ETB billing.
              </p>
            </div>

            <div className="space-y-2.5 font-mono text-xs">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Product
              </p>
              <Link href="/#platform" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Platform
              </Link>
              <Link href="/#architecture" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Architecture
              </Link>
              <Link href="/#pricing" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Pricing
              </Link>
            </div>

            <div className="space-y-2.5 font-mono text-xs">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Developers
              </p>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Documentation
              </Link>
              <Link href="/login" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Console Login
              </Link>
              <Link href="/register" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Deploy App
              </Link>
            </div>

            <div className="space-y-2.5 font-mono text-xs">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Infrastructure
              </p>
              <Link href="/#benchmarks" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Addis Edge
              </Link>
              <Link href="/databases" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Managed PG &amp; S3
              </Link>
              <Link href="/billing" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Chapa &amp; Telebirr
              </Link>
            </div>

            <div className="space-y-2.5 font-mono text-xs">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Legal
              </p>
              <Link href="/contact" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Contact Support
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Terms &amp; SLA
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Security Policy
              </Link>
            </div>
          </div>

          <div className="pt-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-mono text-xs">
            <div className="inline-flex items-center gap-2.5 text-[var(--text-primary)]">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
              <span>All Systems Operational — Addis Ababa Edge</span>
            </div>
            <span className="text-[var(--text-muted)]">
              &copy; {new Date().getFullYear()} Semay Cloud. Built in Addis Ababa.
            </span>
          </div>
        </div>

        {/* Oversized Background Typographic SEMAY Watermark */}
        <div
          aria-hidden="true"
          className="pointer-events-none select-none text-center font-mono font-black tracking-tighter leading-none text-[18vw] text-[var(--text-primary)] opacity-[0.03] -mb-6"
        >
          SEMAY
        </div>
      </footer>
    </>
  );
}
