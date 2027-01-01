"use client";

import { useState } from "react";
import { Activity } from "lucide-react";
import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  loading: boolean;
  /** Label of the active range window, e.g. "7d" or "Dec 1 – Dec 14". */
  windowLabel?: string;
}

const TICK_COUNT = 24;

function TickMatrixMeter({
  label,
  percent,
  readout,
}: {
  label: string;
  percent: number;
  readout: string;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const filledTicks = Math.round((clamped / 100) * TICK_COUNT);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-[var(--text-muted)]">{label}</span>
        <span className="font-mono text-xs text-[var(--text-primary)] tabular-nums">
          {readout}
        </span>
      </div>
      <div
        className="flex items-center gap-[3px]"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(clamped)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {Array.from({ length: TICK_COUNT }).map((_, idx) => {
          const active = idx < filledTicks;
          return (
            <span
              key={idx}
              className={`w-[2px] h-3 transition-colors ${
                active
                  ? "bg-[#10B981]"
                  : "bg-black/[0.08] dark:bg-white/[0.08]"
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}

export function ResourceMetricsPanel({ metrics, loading, windowLabel }: Props) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const cpu = metrics?.resources.cpuPercent ?? 0;
  const mem = metrics?.resources.memoryPercent ?? 0;
  const activeContainers = metrics?.monitoring.activeContainers ?? 0;
  // Only API-reported figures — never fabricate limits or usage.
  const memUsed = metrics?.resources.memoryUsedMb ?? 0;
  const memLimit = metrics?.resources.memoryLimitMb ?? 0;
  const storageUsed = metrics?.resources.storageUsedMb ?? 0;
  const storageLimit = metrics?.resources.storageLimitMb ?? 0;
  const vcpuUsed = (metrics?.resources.vcpuUsed ?? 0).toFixed(2);
  const hasSamples = activeContainers > 0 && memLimit > 0;

  const activity = metrics?.deploymentActivity ?? [];
  const maxCount = Math.max(1, ...activity.map((a) => a.count ?? 0));
  const anyDeployments = activity.some((a) => (a.count ?? 0) > 0);

  const svgWidth = 280;
  const svgHeight = 76;
  const padX = 8;
  const padTop = 10;
  const padBottom = 10;
  const plotW = svgWidth - padX * 2;
  const plotH = svgHeight - padTop - padBottom;

  const coords = activity.map((pt, idx) => {
    const x =
      activity.length > 1
        ? padX + (idx / (activity.length - 1)) * plotW
        : padX + plotW / 2;
    const y = padTop + plotH - ((pt.count ?? 0) / maxCount) * plotH;
    return { x, y, ...pt };
  });

  const polylinePoints = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const areaPath =
    coords.length > 0
      ? `M ${coords[0].x},${padTop + plotH} ` +
        coords.map((c) => `L ${c.x},${c.y}`).join(" ") +
        ` L ${coords[coords.length - 1].x},${padTop + plotH} Z`
      : "";

  const hovered = hoverIdx !== null ? coords[hoverIdx] : null;

  // Keep the x-axis readable for hourly buckets: show at most ~8 labels.
  const labelStep = Math.max(1, Math.ceil(activity.length / 8));
  const visibleLabels = activity.filter((_, idx) => idx % labelStep === 0);

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            How much you are using
          </h2>
        </div>
        {windowLabel && (
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {windowLabel}
          </span>
        )}
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-6 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-6 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-4 rounded bg-[var(--bg-elevated)] animate-pulse" />
        </div>
      ) : metrics === null ? (
        <p role="alert" className="text-xs text-amber-400 py-3">
          Resource metrics could not be loaded from the API — no usage figures are shown rather than invented ones. Use Retry above.
        </p>
      ) : (
        <>
          <div className="space-y-3.5">
            {hasSamples ? (
              <>
                <TickMatrixMeter
                  label="CPU"
                  percent={cpu}
                  readout={`${cpu.toFixed(1)}% · ${vcpuUsed} vCPU`}
                />
                <TickMatrixMeter
                  label="Memory"
                  percent={mem}
                  readout={`${mem.toFixed(1)}% · ${memUsed.toFixed(1)} / ${memLimit} MB`}
                />
              </>
            ) : (
              <p className="text-xs text-[var(--text-muted)] py-1">
                No CPU/memory samples in this window. Apps running is live right now; usage samples only exist while an app runs inside the selected dates.
              </p>
            )}

            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-muted)]">Storage</span>
                <span className="font-mono text-xs text-[var(--text-primary)] tabular-nums">
                  {storageLimit > 0
                    ? `${storageUsed.toFixed(1)} MB / ${storageLimit.toLocaleString()} MB allocated`
                    : "No storage buckets allocated"}
                </span>
              </div>
              <div className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden">
                <div
                  className="h-full bg-[#10B981]"
                  style={{
                    width:
                      storageLimit > 0
                        ? `${Math.min(100, Math.max(0, (storageUsed / storageLimit) * 100))}%`
                        : "0%",
                  }}
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>
                Deployment activity{windowLabel ? ` (${windowLabel})` : ""}
              </span>
              <span
                className="font-mono text-xs text-[var(--text-primary)]"
                title="Running apps is a live count right now. It is not limited to the selected dates."
              >
                {hovered
                  ? hovered.count === null
                    ? `${hovered.day} · deployments unavailable`
                    : `${hovered.day} · ${hovered.count} deploy${hovered.count === 1 ? "" : "s"}`
                  : `${activeContainers} running now (live)`}
              </span>
            </div>

            {activity.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-3 text-center">
                No telemetry recorded yet.
              </p>
            ) : (
              <div className="space-y-1">
                <div className="relative">
                  <svg
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    className="w-full h-[76px] overflow-visible"
                    onMouseLeave={() => setHoverIdx(null)}
                  >
                    <defs>
                      <linearGradient id="semaySparkFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.16" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                      </linearGradient>
                    </defs>

                    {/* Dotted horizontal baseline guides */}
                    <line
                      x1={padX}
                      y1={padTop}
                      x2={svgWidth - padX}
                      y2={padTop}
                      stroke="currentColor"
                      className="text-[var(--border-hairline)]"
                      strokeWidth="1"
                      strokeDasharray="2 3"
                    />
                    <line
                      x1={padX}
                      y1={padTop + plotH / 2}
                      x2={svgWidth - padX}
                      y2={padTop + plotH / 2}
                      stroke="currentColor"
                      className="text-[var(--border-hairline)]"
                      strokeWidth="1"
                      strokeDasharray="2 3"
                    />
                    <line
                      x1={padX}
                      y1={padTop + plotH}
                      x2={svgWidth - padX}
                      y2={padTop + plotH}
                      stroke="currentColor"
                      className="text-[var(--border-hairline)]"
                      strokeWidth="1"
                      strokeDasharray="2 3"
                    />

                    {/* Area fill & 1.5px sparkline */}
                    {areaPath && <path d={areaPath} fill="url(#semaySparkFill)" />}
                    {coords.length > 1 && (
                      <polyline
                        fill="none"
                        stroke="#10B981"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        points={polylinePoints}
                      />
                    )}

                    {/* Hover crosshair */}
                    {hovered && (
                      <line
                        x1={hovered.x}
                        y1={padTop}
                        x2={hovered.x}
                        y2={padTop + plotH}
                        stroke="currentColor"
                        className="text-[var(--text-muted)]"
                        strokeWidth="1"
                      />
                    )}

                    {/* 3px point markers on non-zero buckets */}
                    {coords.map(
                      (c, idx) =>
                        (c.count ?? 0) > 0 && (
                          <circle
                            key={`pt-${idx}-${c.day}`}
                            cx={c.x}
                            cy={c.y}
                            r={hoverIdx === idx ? 4 : 3}
                            fill="#10B981"
                          />
                        ),
                    )}

                    {/* Invisible hover hit columns */}
                    {coords.map((c, idx) => {
                      const colW = plotW / Math.max(1, coords.length);
                      return (
                        <rect
                          key={`hit-${idx}-${c.day}`}
                          x={c.x - colW / 2}
                          y={0}
                          width={colW}
                          height={svgHeight}
                          fill="transparent"
                          className="cursor-crosshair"
                          onMouseEnter={() => setHoverIdx(idx)}
                        />
                      );
                    })}
                  </svg>
                </div>

                <div className="flex items-center justify-between gap-2 font-mono text-xs text-[var(--text-muted)] px-1 overflow-x-auto">
                  {visibleLabels.map((pt, idx) => (
                    <span key={`${idx}-${pt.day}`} className="shrink-0">
                      {pt.day}
                    </span>
                  ))}
                </div>

                {!anyDeployments && (
                  <p className="text-xs text-[var(--text-muted)] pt-1">
                    No deployments in this window, so the chart has no points.
                    {activeContainers > 0
                      ? ` ${activeContainers} app${activeContainers === 1 ? " is" : "s are"} running now — that is a live count, not tied to the dates.`
                      : ""}
                  </p>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
