"use client";

import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  projectsCount: number;
  loading: boolean;
}

export function WorkspaceTelemetryStrip({ metrics, projectsCount, loading }: Props) {
  const totalApps = metrics?.counts.totalApplications ?? projectsCount;
  const running = metrics?.counts.runningDeployments ?? 0;
  const databases = metrics?.counts.databases ?? 0;
  const domains = metrics?.counts.domains ?? 0;

  const cards = [
    {
      label: "TOTAL APPLICATIONS",
      value: totalApps,
      sub: "Registered",
      accent: "text-[#10B981]",
    },
    {
      label: "RUNNING DEPLOYMENTS",
      value: running,
      sub: "LIVE",
      dot: true,
      accent: "text-[#10B981]",
    },
    {
      label: "DATABASES",
      value: databases,
      sub: "Managed",
      accent: "text-[var(--text-muted)]",
    },
    {
      label: "DOMAINS",
      value: domains,
      sub: "Caddy TLS 1.3",
      accent: "text-[#10B981]",
    },
  ];

  return (
    <section className="grid grid-cols-2 lg:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
      {cards.map((card) => (
        <div key={card.label} className="p-5 space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--text-muted)]">
            {card.label}
          </p>
          {loading ? (
            <div className="h-8 w-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
          ) : (
            <div className="flex items-baseline gap-2.5">
              {card.dot && (
                <span className="w-2 h-2 rounded-full bg-[#10B981] self-center" />
              )}
              <span className="font-mono text-2xl font-bold text-[var(--text-primary)]">
                {card.value}
              </span>
              <span className={`font-mono text-xs ${card.accent}`}>{card.sub}</span>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
