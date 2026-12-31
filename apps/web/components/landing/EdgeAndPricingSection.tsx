"use client";

import { useState } from "react";
import Link from "next/link";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { KineticHeadline, Magnetic, ScrambleLabel } from "./KineticPrimitives";
import { useLanguage } from "../../lib/i18n";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

const PLANS = [
  {
    num: "01",
    id: "free",
    name: "Free",
    price: "0 ETB",
    period: "/mo",
    summary: "2 Services · 512 MB RAM · 1 DB · 1 GB S3",
    desc: "For students, personal prototypes, and small tests.",
    features: [
      "0.5 vCPU / 512 MB RAM per service",
      "2 services",
      "1 managed database",
      "1 GB S3 storage",
    ],
    cta: "Start Free",
  },
  {
    num: "02",
    id: "starter",
    name: "Starter",
    price: "450 ETB",
    period: "/mo",
    summary: "10 Services · 2 GB RAM · 5 DBs · 20 GB S3",
    desc: "For developers shipping production apps.",
    features: [
      "1 vCPU / 2 GB RAM per service",
      "10 services",
      "5 managed databases",
      "20 GB S3 storage",
    ],
    cta: "Deploy Starter",
  },
  {
    num: "03",
    id: "pro",
    name: "Pro",
    price: "1,800 ETB",
    period: "/mo",
    summary: "50 Services · 4 GB RAM · 20 DBs · 100 GB S3",
    desc: "For startups and teams scaling full-stack.",
    features: [
      "2 vCPU / 4 GB RAM per service",
      "50 services",
      "20 managed databases",
      "100 GB S3 storage",
    ],
    cta: "Go Pro",
  },
];

export function EdgeAndPricingSection() {
  const { t, lang } = useLanguage();
  const [expanded, setExpanded] = useState<number>(1);

  return (
    <>
      {/* ── SECTION 6: OPEN TYPOGRAPHIC PRICING LEDGER ─────────── */}
      <section id="ch-pricing" className="relative py-36 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto w-full space-y-14">
          <div className="grid grid-cols-12 gap-8 items-end">
            <div className="col-span-12 lg:col-span-8 space-y-3">
              <ScrambleLabel
                text="SECTION 08 · TRANSPARENT PRICING LEDGER"
                className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
              />
              <h2
                className="text-[var(--text-primary)] leading-[0.98]"
                style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
              >
                {lang === "am" ? (
                  t("pricing.title")
                ) : (
                  <KineticHeadline
                    words={["Predictable", "tiers", "in", "ETB."]}
                    italicWord="Predictable"
                  />
                )}
              </h2>
            </div>
            <p className="col-span-12 lg:col-span-4 text-sm text-[var(--text-muted)]">
              {t("pricing.sub")}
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
                    aria-expanded={isOpen}
                    aria-controls={`plan-panel-${plan.id}`}
                    onClick={() => setExpanded(isOpen ? -1 : idx)}
                    className="w-full min-h-11 py-7 text-left grid grid-cols-12 gap-4 items-center cursor-pointer group semay-focusable"
                  >
                    <div className="col-span-6 sm:col-span-3 flex items-baseline gap-4">
                      <span className="font-mono text-xs semay-accent-text">{plan.num}</span>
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
                          isOpen ? "rotate-180 semay-accent-text" : ""
                        }`}
                      />
                    </div>
                  </button>

                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        id={`plan-panel-${plan.id}`}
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
                                <Check className="w-3.5 h-3.5 semay-accent-text shrink-0" />
                                <span>{feat}</span>
                              </li>
                            ))}
                          </ul>
                          <div className="col-span-12 md:col-span-3 flex md:justify-end">
                            <Magnetic>
                              <Link
                                href={`/register?plan=${plan.id}`}
                                className="h-11 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold"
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
              <span className="font-mono text-xs uppercase tracking-[0.2em] semay-accent-text">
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
                About Semay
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
                <span className="font-serif italic text-sm semay-accent-text">ሰማይ</span> — one
                sky for Ethiopian developers&apos; stack, billed in Birr.
              </p>
              <a
                href={SUPPORT_MAILTO}
                className="inline-flex min-h-10 items-center font-mono text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline underline-offset-4 semay-focusable"
              >
                {SUPPORT_EMAIL}
              </a>
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md semay-surface font-mono text-[12px] text-[var(--text-primary)]">
                <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                <span>Built in Addis Ababa · ETB billing</span>
              </div>
            </div>

            <div className="space-y-1 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[12px]">
                Platform
              </p>
              <Link href="/#ch-tour" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Platform tour
              </Link>
              <Link href="/#ch-simulator" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Deploy walkthrough
              </Link>
              <Link href="/#ch-workbench" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Managed PostgreSQL
              </Link>
              <Link href="/#ch-workbench" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Databases &amp; MinIO S3
              </Link>
              <Link href="/#ch-security" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Security &amp; domains
              </Link>
            </div>

            <div className="space-y-1 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[12px]">
                Developers
              </p>
              <Link href="/about" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                About Semay
              </Link>
              <Link href="/login" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Console Login
              </Link>
              <Link href="/register" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Create Account
              </Link>
              <Link href="/contact" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Contact
              </Link>
            </div>

            <div className="space-y-1 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[12px]">
                Company &amp; Local
              </p>
              <Link href="/#ch-pricing" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Pricing (ETB)
              </Link>
              <Link href="/#ch-edge" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Chapa &amp; Telebirr billing
              </Link>
              <Link href="/#ch-why" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Birr Spend Guard
              </Link>
              <Link href="/contact" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Contact
              </Link>
            </div>

            <div className="space-y-1 font-mono">
              <p className="text-[var(--text-primary)] font-semibold uppercase tracking-wider text-[12px]">
                Legal
              </p>
              <Link href="/privacy" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Privacy Policy
              </Link>
              <Link href="/terms" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Terms of Service
              </Link>
              <Link href="/contact" className="flex min-h-10 items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Contact Support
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
