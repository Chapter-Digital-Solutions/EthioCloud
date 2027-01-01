"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { ScrambleLabel } from "./KineticPrimitives";

/**
 * Honest positioning. Every row is a feature implemented in this codebase
 * (billing/spend-guard API, audit logs, secret masking, Copilot/Deploy
 * Doctor, reduced-motion/low-bandwidth landing). No competitor is named or shamed,
 * and no customer/uptime/latency figure is claimed.
 */
const ROWS = [
  {
    title: "A hard cap in Birr, not a draining wallet",
    desc: "Set a monthly Birr Spend Guard cap. Reach it and Semay can auto-pause paid resources instead of letting the bill grow. The worst case is the number you chose — in ETB, before the month starts.",
  },
  {
    title: "Pay locally, no USD card",
    desc: "Plans are priced in Ethiopian Birr and settled through Chapa or Telebirr. You do not need a foreign-currency card to deploy.",
  },
  {
    title: "Security you can verify yourself",
    desc: "Secrets are masked by default and only revealed on explicit action, destructive actions ask you to confirm, and workspace activity is recorded in audit logs you can read in the console.",
  },
  {
    title: "Copilot that answers from your data",
    desc: "Ask about your bill, your projects, or a failed deployment. Copilot answers from your own workspace data, labels where each answer came from, and Deploy Doctor diagnoses failed deploys — it never invents numbers.",
  },
  {
    title: "Built for real Ethiopian connections",
    desc: "The landing page respects reduced-motion and data-saver settings and skips its 3D stage entirely on constrained connections. The console shows honest loading and error states instead of sample data.",
  },
  {
    title: "Teams, not just solo deploys",
    desc: "Workspaces with owner/developer/viewer roles, invitations, API keys, and per-workspace billing — so a team can ship together without sharing one login.",
  },
];

export function WhySemaySection() {
  return (
    <section id="ch-why" className="relative py-36 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto w-full space-y-12">
        <div className="space-y-3 border-b border-[var(--border-hairline)] pb-8">
          <ScrambleLabel
            text="SECTION 07 · WHY SEMAY · FOR ETHIOPIAN DEVELOPERS"
            className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
          />
          <h2
            className="text-[var(--text-primary)] leading-[0.98] max-w-3xl"
            style={{ fontSize: "clamp(2.2rem, 4.4vw, 3.8rem)", letterSpacing: "-0.04em" }}
          >
            Git deploys and Birr billing are the starting point.{" "}
            <span className="font-serif italic font-normal semay-accent-text">Control</span> is
            the difference.
          </h2>
          <p className="text-base text-[var(--text-muted)] max-w-2xl leading-relaxed">
            Whether you are comparing Semay with a global platform that bills in dollars or
            another local option, judge it on what you can check: a spend cap you set, logs
            you can read, and prices in Birr with no card required.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-x-14 gap-y-10">
          {ROWS.map((row, idx) => (
            <div key={row.title} className="space-y-2 border-t border-[var(--border-hairline)] pt-5">
              <p className="font-mono text-[12px] semay-accent-text">
                {String(idx + 1).padStart(2, "0")} /
              </p>
              <h3 className="font-display text-lg font-semibold text-[var(--text-primary)]">
                {row.title}
              </h3>
              <p className="text-sm text-[var(--text-muted)] leading-relaxed">{row.desc}</p>
            </div>
          ))}
        </div>

        <Link
          href="/register"
          className="h-11 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-sm font-semibold"
        >
          <span>Start free — set your cap before you spend</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
}
