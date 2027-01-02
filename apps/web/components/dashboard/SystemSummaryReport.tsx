"use client";

import Link from "next/link";
import { Activity, Database, Globe, Rocket } from "lucide-react";
import { formatRelativeTime } from "../../lib/format";
import { StatCard } from "../console/StatCard";
import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  loading: boolean;
  windowLabel?: string;
}

export function SystemSummaryReport({ metrics, loading, windowLabel }: Props) {
  const mon = metrics?.monitoring;
  const recent = metrics?.recentActivity ?? [];
  const successRate = mon?.successRate ?? 0;
  const totalDeploys = mon?.totalDeployments ?? 0;
  const failedDeploys = mon?.failedDeployments ?? 0;
  const avgMem = mon?.avgMemoryMb ?? 0;

  // Only flag a low success rate when it actually crosses a threshold:
  // 80%+ is healthy (green), 50-79% needs a look (amber), under 50% is a problem (red).
  const successDot: "emerald" | "amber" | "red" | "grey" =
    totalDeploys > 0
      ? successRate >= 80
        ? "emerald"
        : successRate >= 50
          ? "amber"
          : "red"
      : "grey";

  return (
    <div className="space-y-8">
      {/* Header row: title + window label + link */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-baseline gap-2 flex-wrap">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Health &amp; deployments
          </h2>
          {windowLabel && (
            <span className="font-mono text-xs text-[var(--text-muted)]">
              {windowLabel}
            </span>
          )}
        </div>

        <Link
          href="/monitoring"
          className="text-xs text-[#10B981] hover:underline shrink-0"
        >
          Full telemetry &rarr;
        </Link>
      </div>

      {/* 4-stat strip */}
      <div
        className={[
          "grid grid-cols-2 lg:grid-cols-4 border-y border-[var(--border-hairline)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]",
          "transition-opacity duration-300",
          loading ? "opacity-40" : "opacity-100",
        ].join(" ")}
      >
        <StatCard
          label="Deploy success rate"
          value={metrics === null ? "—" : totalDeploys > 0 ? `${successRate}%` : "—"}
          dotColor={successDot}
          title="Build outcomes in the selected date range. Green 80% and above, amber 50–79%, red below 50%."
          sublabel={
            metrics === null
              ? "metrics unavailable"
              : totalDeploys > 0
                ? `${totalDeploys} builds in range`
                : "no builds in range"
          }
          loading={loading}
        />
        <StatCard
          label="Failed deployments"
          value={metrics === null ? "—" : failedDeploys}
          sublabel={
            metrics === null
              ? "metrics unavailable"
              : failedDeploys > 0
                ? "Needs attention"
                : totalDeploys > 0
                  ? "No failures in range"
                  : "No builds in range"
          }
          loading={loading}
        />
        <StatCard
          label="Apps running"
          value={metrics === null ? "—" : (mon?.activeContainers ?? 0)}
          dotColor={(mon?.activeContainers ?? 0) > 0 ? "emerald" : "grey"}
          title="Live count right now. This is point-in-time state, so it does not change with the selected date range."
          sublabel={metrics === null ? "metrics unavailable" : "Live now — ignores the date range"}
          loading={loading}
        />
        <StatCard
          label="Average app memory"
          value={
            metrics === null || (mon?.activeContainers ?? 0) === 0 ? "—" : `${avgMem} MB`
          }
          title="Average memory of apps running now, from samples in the selected date range."
          sublabel={
            metrics === null
              ? "metrics unavailable"
              : (mon?.activeContainers ?? 0) === 0
                ? "no running containers"
                : `Avg CPU ${mon?.avgCpuPercent ?? 0}%`
          }
          loading={loading}
        />
      </div>

      {/* Recent platform activity feed */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Recent platform activity
          </h2>
          <Link href="/audit-logs" className="text-xs text-[#10B981] hover:underline">
            Audit logs &rarr;
          </Link>
        </div>

        <div>
          {loading ? (
            <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
          ) : recent.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] py-3 border-y border-[var(--border-hairline)]">
              No deployments, databases, or domain events in this period.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
              {recent.map((item) => {
                const Icon =
                  item.type === "database"
                    ? Database
                    : item.type === "domain"
                      ? Globe
                      : item.title.toLowerCase().includes("fail")
                        ? Activity
                        : Rocket;
                return (
                  <div
                    key={item.id}
                    className="py-3 flex items-center justify-between gap-4 text-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Icon className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium text-[var(--text-primary)] truncate">
                          {item.title}
                        </p>
                        <p className="font-mono text-xs text-[var(--text-muted)] truncate">
                          {item.subtitle}
                        </p>
                      </div>
                    </div>
                    <span
                      className="font-mono text-xs text-[var(--text-muted)] shrink-0"
                      title={new Date(item.createdAt).toLocaleString()}
                    >
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
