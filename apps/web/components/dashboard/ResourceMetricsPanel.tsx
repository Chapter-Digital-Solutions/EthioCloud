"use client";

import { useState } from "react";
import { Activity } from "lucide-react";
import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  loading: boolean;
}

export function ResourceMetricsPanel({ metrics, loading }: Props) {
  const [windowRange, setWindowRange] = useState<"1h" | "24h" | "7d">("7d");

  const cpu = metrics?.resources.cpuPercent ?? 0;
  const mem = metrics?.resources.memoryPercent ?? 0;
  const storage = metrics?.resources.storagePercent ?? 0;
  const activity = metrics?.deploymentActivity ?? [];
  const maxCount = Math.max(1, ...activity.map((a) => a.count));

  const bars = [
    { label: "CPU", value: cpu },
    { label: "Memory", value: mem },
    { label: "Storage", value: storage },
  ];

  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
            Resource Usage
          </h2>
        </div>

        <div className="inline-flex rounded border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-canvas)] font-mono text-[10px]">
          {(["1h", "24h", "7d"] as const).map((range) => (
            <button
              key={range}
              type="button"
              onClick={() => setWindowRange(range)}
              className={`px-2 py-0.5 rounded-xs cursor-pointer ${
                windowRange === range
                  ? "bg-[#10B981] text-black font-semibold"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {range}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-4 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-4 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-4 rounded bg-[var(--bg-elevated)] animate-pulse" />
        </div>
      ) : (
        <>
          <div className="space-y-3">
            {bars.map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="text-[var(--text-muted)]">{bar.label}</span>
                  <span className="text-[var(--text-primary)] font-semibold">
                    {bar.value > 0 ? `${bar.value}%` : "0% · Idle"}
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[var(--bg-canvas)] overflow-hidden border border-[var(--border-hairline)]">
                  <div
                    className="h-full bg-[#10B981] transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, bar.value))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <div className="flex items-center justify-between font-mono text-[10px] text-[var(--text-muted)]">
              <span>DEPLOYMENT ACTIVITY ({windowRange.toUpperCase()})</span>
              <span>{metrics?.monitoring.activeContainers ?? 0} active containers</span>
            </div>
            {activity.length === 0 ? (
              <p className="font-mono text-[11px] text-[var(--text-muted)] py-3 text-center">
                No telemetry recorded yet.
              </p>
            ) : (
              <div className="flex items-end gap-1.5 h-16 pt-2">
                {activity.map((pt) => (
                  <div
                    key={pt.day}
                    title={`${pt.day}: ${pt.count} deployments`}
                    className="flex-1 flex flex-col items-center gap-1"
                  >
                    <div className="w-full bg-[var(--bg-canvas)] rounded-xs h-12 flex items-end overflow-hidden">
                      <div
                        className="w-full bg-[#10B981]/80 rounded-xs"
                        style={{ height: `${Math.max(6, (pt.count / maxCount) * 100)}%` }}
                      />
                    </div>
                    <span className="font-mono text-[9px] text-[var(--text-muted)]">
                      {pt.day}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
