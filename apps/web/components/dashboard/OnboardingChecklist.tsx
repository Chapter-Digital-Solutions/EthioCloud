"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";

export function OnboardingChecklist({
  hasApps,
  hasDbs,
  hasDomains,
  canMutate = true,
}: {
  hasApps: boolean;
  hasDbs: boolean;
  hasDomains: boolean;
  canMutate?: boolean;
}) {
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    setDismissed(localStorage.getItem("semay_onboarding_dismissed") === "true");
  }, []);

  if (!canMutate || dismissed || (hasApps && hasDbs && hasDomains)) return null;

  const dismiss = () => {
    localStorage.setItem("semay_onboarding_dismissed", "true");
    setDismissed(true);
  };

  const steps = [
    { num: "1", title: "Deploy an app", href: "/new", done: hasApps },
    { num: "2", title: "Add a database", href: "/databases/new", done: hasDbs },
    { num: "3", title: "Connect a domain", href: "/domains", done: hasDomains },
  ];

  const completed = steps.filter((s) => s.done).length;

  return (
    <section className="border-b border-[var(--border-hairline)] pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="text-xs font-medium text-[var(--text-primary)]">
          Setup ({completed}/3)
        </span>
        <div className="w-24 h-1.5 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
          <div
            className="h-full bg-[#10B981] transition-all"
            style={{ width: `${(completed / 3) * 100}%` }}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        {steps.map((s) => (
          <Link
            key={s.num}
            href={s.href}
            className="inline-flex items-center gap-1.5 min-h-10 text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <span
              className={`w-4 h-4 rounded-full font-mono text-xs font-semibold flex items-center justify-center ${
                s.done
                  ? "bg-[#10B981]/20 text-[#10B981]"
                  : "bg-[#10B981]/15 text-[#10B981]"
              }`}
            >
              {s.num}
            </span>
            <span className={s.done ? "line-through" : "text-[var(--text-primary)]"}>
              {s.title}
            </span>
            <ArrowRight className="w-3 h-3" />
          </Link>
        ))}

        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss onboarding checklist"
          className="w-10 h-10 rounded inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  );
}
