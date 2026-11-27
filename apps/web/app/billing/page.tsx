"use client";

import { useState, useEffect } from "react";
import { Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";

const PLANS = [
  {
    id: "free",
    name: "Free",
    priceEtb: 0,
    desc: "For students and personal prototypes.",
    features: [
      "2 Dockerized Services",
      "512 MB RAM / 0.5 vCPU",
      "1 GB MinIO S3 Storage",
      "*.semay.app Subdomain",
    ],
  },
  {
    id: "starter",
    name: "Starter",
    priceEtb: 450,
    desc: "For solo developers shipping production apps.",
    features: [
      "5 Always-On Services",
      "1 GB RAM / 1 vCPU",
      "1 Managed PostgreSQL or MongoDB",
      "20 GB S3 Storage + Custom Domains",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    priceEtb: 1800,
    desc: "For startups and teams scaling full-stack.",
    features: [
      "Unlimited Services & Team RBAC",
      "4 GB RAM / 2 vCPU",
      "Daily Automated MinIO Backups",
      "100 GB S3 Storage + Priority Support",
    ],
  },
] as const;

export default function BillingPage() {
  const [activePlan, setActivePlan] = useState("free");
  const [provider, setProvider] = useState<"chapa" | "telebirr">("chapa");
  const [checkoutMsg, setCheckoutMsg] = useState("");

  useEffect(() => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
    }
  }, []);

  const handleSelectPlan = (planId: string, priceEtb: number) => {
    setActivePlan(planId);
    if (priceEtb === 0) {
      setCheckoutMsg("Active plan set to Free (0 ETB/mo).");
      return;
    }
    setCheckoutMsg(
      `Ready for ${provider === "chapa" ? "Chapa" : "Telebirr"} checkout (${priceEtb.toLocaleString()} ETB/mo) — Merchant webhook integration activates live billing.`,
    );
  };

  return (
    <ConsoleShell breadcrumb="Billing (ETB)">
      <div className="space-y-8">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              LOCALIZED ETB SETTLEMENT
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Billing &amp;{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                ETB
              </span>{" "}
              Plans.
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Transparent Ethiopian Birr pricing settled via Chapa or Telebirr.
            </p>
          </div>

          {/* Payment Rail Selector */}
          <div className="inline-flex rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-surface)] shrink-0">
            {(
              [
                { id: "chapa", label: "Chapa Rail" },
                { id: "telebirr", label: "Telebirr" },
              ] as const
            ).map((rail) => (
              <button
                key={rail.id}
                type="button"
                onClick={() => setProvider(rail.id)}
                className={`px-3.5 py-1.5 rounded-sm font-mono text-xs transition-colors cursor-pointer ${
                  provider === rail.id
                    ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {rail.label}
              </button>
            ))}
          </div>
        </section>

        {checkoutMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
            {checkoutMsg}
          </div>
        )}

        {/* Sharp 3-Column Architectural Plan Table */}
        <section className="grid grid-cols-1 md:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
          {PLANS.map((plan) => {
            const isCurrent = activePlan === plan.id;
            return (
              <div
                key={plan.id}
                className="p-6 sm:p-7 flex flex-col justify-between gap-6"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-lg font-bold text-[var(--text-primary)]">
                      {plan.name}
                    </span>
                    {isCurrent && (
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                        CURRENT
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-bold text-[var(--text-primary)]">
                      {plan.priceEtb.toLocaleString()}
                    </span>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      ETB / mo
                    </span>
                  </div>

                  <p className="text-xs text-[var(--text-muted)]">{plan.desc}</p>

                  <ul className="space-y-2.5 pt-2 border-t border-[var(--border-hairline)]">
                    {plan.features.map((feat) => (
                      <li
                        key={feat}
                        className="flex items-center gap-2 text-xs text-[var(--text-primary)]"
                      >
                        <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => handleSelectPlan(plan.id, plan.priceEtb)}
                  className={`w-full h-10 rounded-md text-xs font-semibold cursor-pointer ${
                    isCurrent ? "semay-btn-secondary" : "semay-btn-primary"
                  }`}
                >
                  {isCurrent
                    ? "Selected Plan"
                    : plan.priceEtb === 0
                      ? "Switch to Free"
                      : `Upgrade via ${provider === "chapa" ? "Chapa" : "Telebirr"}`}
                </button>
              </div>
            );
          })}
        </section>
      </div>
    </ConsoleShell>
  );
}
