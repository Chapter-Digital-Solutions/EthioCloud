"use client";

import { useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { KineticHeadline, Magnetic, ScrambleLabel } from "./KineticPrimitives";

const PLANS = [
  {
    num: "01",
    name: "Free",
    price: "0 ETB",
    period: "/mo",
    summary: "2 Services · 512 MB RAM · 1 GB S3",
    desc: "For students, hackathons, and weekend prototypes.",
    features: [
      "0.5 vCPU / 512 MB RAM per Service",
      "2 Dockerized Services",
      "1 GB MinIO S3 Object Storage",
      "Auto-SSL & *.semay.app Subdomain",
    ],
    cta: "Start Free",
  },
  {
    num: "02",
    name: "Starter",
    price: "450 ETB",
    period: "/mo",
    summary: "5 Services · 1 GB RAM · Managed PG/Mongo · 20 GB S3",
    desc: "For solo Ethiopian founders shipping production apps.",
    features: [
      "1 vCPU / 1 GB RAM per Container",
      "5 Always-On Services",
      "1 Managed PostgreSQL 16 or MongoDB 7",
      "20 GB S3 Storage + Custom Domains",
    ],
    cta: "Deploy Starter",
  },
  {
    num: "03",
    name: "Pro Team",
    price: "1,800 ETB",
    period: "/mo",
    summary: "Unlimited Services · 4 GB RAM · Daily Backups · 100 GB S3",
    desc: "For growing teams scaling full-stack workloads.",
    features: [
      "2 vCPU / 4 GB RAM per Container",
      "Unlimited Services & Team RBAC",
      "Automated Daily MinIO Backups",
      "100 GB S3 + Chapa/Telebirr Invoices",
    ],
    cta: "Go Pro Team",
  },
];

export function EdgeAndPricingSection() {
  const [expanded, setExpanded] = useState<number>(1);

  return (
    <>
      {/* ── SECTION 6: OPEN TYPOGRAPHIC PRICING LEDGER ─────────── */}
      <section id="ch-pricing" className="relative py-36 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto w-full space-y-14">
          <div className="grid grid-cols-12 gap-8 items-end">
            <div className="col-span-12 lg:col-span-8 space-y-3">
              <ScrambleLabel
                text="SECTION 06 · TRANSPARENT PRICING LEDGER"
                className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
              />
              <h2
                className="text-[var(--text-primary)] leading-[0.98]"
                style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
              >
                <KineticHeadline
                  words={["Predictable", "tiers", "in", "ETB."]}
                  italicWord="Predictable"
                />
              </h2>
            </div>
            <p className="col-span-12 lg:col-span-4 text-sm text-[var(--text-muted)]">
              Select any tier row to inspect compute, database, and storage allocations. Settle anytime via Chapa or Telebirr.
            </p>
          </div>

          {/* Open Horizontal Ledger (No 3-column boxed cards) */}
          <div className="border-t border-[var(--border-hairline)]">
            {PLANS.map((plan, idx) => {
              const isOpen = expanded === idx;
              return (
                <div key={plan.name} className="border-b border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? -1 : idx)}
                    className="w-full py-7 text-left grid grid-cols-12 gap-4 items-center cursor-pointer group"
                  >
                    <div className="col-span-6 sm:col-span-3 flex items-baseline gap-4">
                      <span className="font-mono text-xs text-[#10B981]">{plan.num}</span>
                      <span className="font-display text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                        {plan.name}
                      </span>
                    </div>

                    <div className="hidden md:block md:col-span-5 font-mono text-xs text-[var(--text-muted)]">
                      {plan.summary}
                    </div>

                    <div className="col-span-6 sm:col-span-4 flex items-center justify-end gap-4">
                      <span className="font-mono text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
                        {plan.price}
                        <span className="text-xs font-normal text-[var(--text-muted)]">{plan.period}</span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${
                          isOpen ? "rotate-180 text-[#10B981]" : ""
                        }`}
                      />
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.24 }}
                        className="overflow-hidden"
                      >
                        <div className="pb-8 pt-2 grid grid-cols-12 gap-6 items-end">
                          <div className="col-span-12 md:col-span-4 space-y-2">
                            <p className="text-sm text-[var(--text-muted)] leading-relaxed">{plan.desc}</p>
                          </div>
                          <ul className="col-span-12 md:col-span-5 space-y-2 font-mono text-xs">
                            {plan.features.map((feat) => (
                              <li key={feat} className="flex items-center gap-2 text-[var(--text-primary)]">
                                <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="col-span-12 md:col-span-3 flex md:justify-end">
                            <Magnetic>
                              <Link
                                href="/register"
                                className="h-10 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold"
                              >
                                <span>{plan.cta}</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </Link>
                            </Magnetic>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ── SECTION 7: FULL-SCALE 5-COLUMN ARCHITECTURAL FOOTER ── */}
      <footer className="relative z-10 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] py-24 px-4 sm:px-6 lg:px-8 overflow-hidden">
        <div className="max-w-7xl mx-auto space-y-20 relative z-10">
          {/* Top Row: Final CTA Banner */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8 pb-16 border-b border-[var(--border-hairline)]">
            <div className="space-y-3 max-w-2xl">
              <span className="font-mono text-xs uppercase tracking-[0.2em] text-[#10B981]">
                Deploy Today
              </span>
              <h2
                className="font-display font-bold text-[var(--text-primary)] leading-[0.98]"
                style={{ fontSize: "clamp(2.2rem, 4.5vw, 3.6rem)", letterSpacing: "-0.04em" }}
              >
                Ready to deploy under one sky?
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Magnetic>
                <Link
                  href="/register"
                  className="h-12 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-sm font-semibold"
                >
                  <span>Start Building Free</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Magnetic>
              <Link
                href="/about"
                className="h-12 px-6 rounded-md semay-btn-secondary inline-flex items-center text-sm font-medium"
              >
                Read Documentation
              </Link>
            </div>
          </div>

          {/* Middle Row: 5-Column Sitemap Grid */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-10 text-xs">
            <div className="col-span-2 md:col-span-1 space-y-4">
              <Link href="/" className="inline-flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-xs">
                  S
                </div>
                <span className="font-display font-bold text-base text-[var(--text-primary)]">
                  Semay
                </span>
              </Link>
              <p className="text-[var(--text-muted)] leading-relaxed">
                Build. Deploy. Manage. Scale.
              </p>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md semay-surface font-mono text-[11px] text-[var(--text-primary)]">
                <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
                <span>All Systems Operational — Addis Ababa Edge</span>
              </div>
            </div>

            <div className="space-y-3 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Platform
              </p>
              <Link href="/#ch-tour" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Frontend Edge
              </Link>
              <Link href="/#ch-tour" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Backend Containers
              </Link>
              <Link href="/#ch-workbench" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Managed PostgreSQL
              </Link>
              <Link href="/#ch-workbench" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                MongoDB
              </Link>
              <Link href="/#ch-workbench" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                MinIO S3 Storage
              </Link>
            </div>

            <div className="space-y-3 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Developers
              </p>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Documentation
              </Link>
              <Link href="/#ch-simulator" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Quickstart Guides
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                API Reference
              </Link>
              <Link href="/#ch-horizon" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                CLI
              </Link>
              <Link href="/#ch-edge" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                System Status
              </Link>
            </div>

            <div className="space-y-3 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Company &amp; Local
              </p>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                About Semay
              </Link>
              <Link href="/#ch-pricing" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Pricing (ETB)
              </Link>
              <Link href="/billing" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Chapa &amp; Telebirr Billing
              </Link>
              <Link href="/#ch-security" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Security
              </Link>
              <Link href="/contact" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Contact
              </Link>
            </div>

            <div className="space-y-3 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[11px]">
                Legal
              </p>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Privacy Policy
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Terms of Service
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                SLA
              </Link>
              <Link href="/about" className="block text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                Acceptable Use
              </Link>
            </div>
          </div>

          <div className="pt-8 border-t border-[var(--border-hairline)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 font-mono text-xs text-[var(--text-muted)]">
            <span>&copy; 2026 Semay Cloud Technologies</span>
            <span>Addis Ababa, Ethiopia</span>
          </div>
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none select-none text-center font-display font-bold tracking-tighter leading-none text-[19vw] text-[var(--text-primary)] opacity-[0.035] mt-8 -mb-14"
        >
          SEMAY
        </div>
      </footer>
    </>
  );
}
