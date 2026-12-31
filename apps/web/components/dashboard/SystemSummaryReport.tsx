"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { Activity, Database, Globe, Rocket } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { StatCard } from "../console/StatCard";
import type { OverviewMetrics } from "./types";

type Range = "today" | "yesterday" | "7d" | "30d";

const RANGES: { key: Range; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
];

interface Props {
  /** Initial metrics passed from the parent (used on first render) */
  metrics: OverviewMetrics | null;
  loading: boolean;
}

export function SystemSummaryReport({ metrics: initialMetrics, loading: initialLoading }: Props) {
  const [range, setRange] = useState<Range>("7d");
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(initialMetrics);
  const [loading, setLoading] = useState(initialLoading);
  const [transitioning, setTransitioning] = useState(false);
  const [rangeError, setRangeError] = useState("");

  // Sync when parent finishes its initial load (even if initialMetrics is null)
  useEffect(() => {
    if (!initialLoading) {
      setMetrics(initialMetrics);
      setLoading(false);
    }
  }, [initialMetrics, initialLoading]);

  const fetchRange = useCallback(
    async (r: Range) => {
      setTransitioning(true);
      setRangeError("");
      try {
        const res = await api.get<OverviewMetrics>(
          `/projects/metrics/overview?range=${r}`
        );
        if (res?.data) setMetrics(res.data);
      } catch (err) {
        setRangeError(getApiErrorMessage(err, "Could not refresh this report; showing the previous range."));
        throw err;
      } finally {
        setTransitioning(false);
      }
    },
    []
  );

  const handleRange = (r: Range) => {
    const previous = range;
    setRange(r);
    fetchRange(r).catch(() => setRange(previous));
  };

  const mon = metrics?.monitoring;
  const recent = metrics?.recentActivity ?? [];
  const successRate = mon?.successRate ?? 0;
  const totalDeploys = mon?.totalDeployments ?? 0;
  const failedDeploys = mon?.failedDeployments ?? 0;
  const avgMem = mon?.avgMemoryMb ?? 0;

  return (
    <div className="space-y-8">
      {/* Header row: title + range tabs + link */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          System health &amp; deployment report
        </h2>

        {/* Range tabs — matching ResourceMetricsPanel underline style */}
        <div className="flex items-center gap-0">
          {RANGES.map(({ key, label }) => {
            const active = range === key;
            return (
              <button
                key={key}
                onClick={() => handleRange(key)}
                aria-pressed={active}
                type="button"
                className={[
                  "px-3 py-2 min-h-10 font-mono text-xs transition-colors cursor-pointer",
                  "border-b-2",
                  active
                    ? "border-[#10B981] text-[var(--text-primary)] font-semibold"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
                ].join(" ")}
              >
                {label}
              </button>
            );
          })}
        </div>

        {rangeError && (
          <span role="alert" className="text-xs text-[#EF4444]">{rangeError}</span>
        )}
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
          transitioning || loading ? "opacity-40" : "opacity-100",
        ].join(" ")}
      >
        <StatCard
          label="Deploy success rate"
          value={metrics === null ? "—" : totalDeploys > 0 ? `${successRate}%` : "—"}
          dotColor={successRate >= 80 && totalDeploys > 0 ? "emerald" : "grey"}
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
          label="Active containers"
          value={metrics === null ? "—" : (mon?.activeContainers ?? 0)}
          dotColor={(mon?.activeContainers ?? 0) > 0 ? "emerald" : "grey"}
          sublabel={metrics === null ? "metrics unavailable" : "Running workloads"}
          loading={loading}
        />
        <StatCard
          label="Avg container memory"
          value={
            metrics === null || (mon?.activeContainers ?? 0) === 0 ? "—" : `${avgMem} MB`
          }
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

        <div
          className={[
            "transition-opacity duration-300",
            transitioning ? "opacity-40" : "opacity-100",
          ].join(" ")}
        >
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
