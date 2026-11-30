"use client";

import { useEffect, useState } from "react";
import { Activity } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface MetricPoint {
  cpuPercent: number;
  memoryMb: number;
  memoryLimitMb: number;
  createdAt: string;
}

interface MetricsSummary {
  range: string;
  activeContainers: number;
  storageUsedMb: number;
  storageQuotaMb: number;
  projects: Array<{ id: string; name: string }>;
  series: MetricPoint[];
  deploymentActivity: Array<{ label: string; count: number }>;
}

function SvgLineChart({
  title,
  unit,
  points,
  color,
  maxVal,
}: {
  title: string;
  unit: string;
  points: Array<{ value: number; label: string }>;
  color: string;
  maxVal: number;
}) {
  const safeMax = Math.max(1, maxVal);
  const coords = points.map((p, i) => {
    const x = points.length === 1 ? 50 : (i / (points.length - 1)) * 100;
    const y = 100 - Math.min(100, Math.max(0, (p.value / safeMax) * 100));
    return { x, y, ...p };
  });
  const polyline = coords.map((c) => `${c.x},${c.y}`).join(" ");
  const latest = points[points.length - 1]?.value ?? 0;

  return (
    <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          {title}
        </h3>
        <span className="font-mono text-xs text-[var(--text-primary)]">
          {latest} {unit}
        </span>
      </div>
      <div className="h-36 w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="w-full h-full overflow-visible">
          <polyline
            fill="none"
            stroke={color}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            points={polyline}
          />
          {coords.map((c, idx) => (
            <circle key={idx} cx={c.x} cy={c.y} r="1.5" fill={color}>
              <title>{`${c.value} ${unit} · ${c.label}`}</title>
            </circle>
          ))}
        </svg>
      </div>
      <div className="flex justify-between font-mono text-[10px] text-[var(--text-muted)]">
        <span>{points[0]?.label || ""}</span>
        <span>{points[points.length - 1]?.label || ""}</span>
      </div>
    </div>
  );
}

export default function MonitoringPage() {
  const [tab, setTab] = useState<"metrics" | "logs">("metrics");
  const [range, setRange] = useState<"1h" | "24h" | "7d">("24h");
  const [projectId, setProjectId] = useState<string>("all");
  const [summary, setSummary] = useState<MetricsSummary | null>(null);
  const [events, setEvents] = useState<Array<{ id: string; title: string; subtitle: string; createdAt: string }>>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    setLoading(true);
    Promise.all([
      api.get<MetricsSummary>(`/projects/metrics/summary?range=${range}&projectId=${encodeURIComponent(projectId)}`),
      api.get("/projects/metrics/overview").catch(() => ({ data: null })),
    ])
      .then(([sumRes, ovRes]) => {
        setSummary(sumRes.data);
        if (Array.isArray(ovRes.data?.recentActivity)) {
          setEvents(ovRes.data.recentActivity);
        }
      })
      .catch(() => { })
      .finally(() => setLoading(false));
  }, [range, projectId]);

  const series = summary?.series || [];
  const cpuPoints = series.map((s) => ({
    value: s.cpuPercent,
    label: formatRelativeTime(s.createdAt),
  }));
  const memPoints = series.map((s) => ({
    value: s.memoryMb,
    label: formatRelativeTime(s.createdAt),
  }));
  const maxMem = Math.max(512, ...series.map((s) => s.memoryLimitMb || 512));
  const activity = summary?.deploymentActivity || [];
  const maxDeployCount = Math.max(1, ...activity.map((a) => a.count));

  return (
    <ConsoleShell breadcrumb="Monitoring & Logs">
      <PageContainer>
        <PageHeader
          title="Monitoring & Logs"
          description="Container CPU, memory time-series, and recent build events."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              >
                <option value="all">All projects</option>
                {(summary?.projects || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-surface)]">
                {(["1h", "24h", "7d"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRange(r)}
                    className={`px-2.5 py-1 rounded-sm text-xs font-medium cursor-pointer ${range === r
                      ? "bg-[#0EA5E9] text-white font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                  >
                    {r}
                  </button>
                ))}
              </div>

              <div className="inline-flex rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-surface)]">
                {(
                  [
                    { id: "metrics", label: "Metrics" },
                    { id: "logs", label: "Live Logs" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTab(t.id)}
                    className={`px-3 py-1 rounded-sm text-xs font-medium cursor-pointer ${tab === t.id
                      ? "bg-[#0EA5E9] text-white font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          }
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
          <StatCard
            label="Active containers"
            value={summary?.activeContainers ?? 0}
            dotColor={(summary?.activeContainers ?? 0) > 0 ? "emerald" : "grey"}
            loading={loading}
          />
          <StatCard
            label="Storage usage"
            value={`${summary?.storageUsedMb ?? 0} MB`}
            sublabel={`of ${summary?.storageQuotaMb ?? 0} MB quota`}
            loading={loading}
          />
          <StatCard
            label="Samples collected"
            value={series.length}
            sublabel={`Last ${range}`}
            loading={loading}
          />
        </div>

        {tab === "metrics" ? (
          loading ? (
            <div className="h-48 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          ) : series.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <EmptyState
                icon={<Activity className="w-5 h-5" />}
                title="No container metrics yet"
                description="Metrics appear after your first successful deploy."
              />
            </div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <SvgLineChart
                  title="CPU utilization (%)"
                  unit="%"
                  points={cpuPoints}
                  color="#0EA5E9"
                  maxVal={100}
                />
                <SvgLineChart
                  title="Memory usage (MB)"
                  unit="MB"
                  points={memPoints}
                  color="#94A3B8"
                  maxVal={maxMem}
                />
              </div>

              <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Deployment activity ({range})
                  </h3>
                  <span className="text-xs text-[var(--text-muted)]">
                    {activity.reduce((s, a) => s + a.count, 0)} deployments
                  </span>
                </div>
                {activity.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                    No deployments in this window.
                  </p>
                ) : (
                  <div className="flex items-end gap-2 h-24 pt-2">
                    {activity.map((pt) => (
                      <div
                        key={pt.label}
                        title={`${pt.label}: ${pt.count} deployment${pt.count === 1 ? "" : "s"}`}
                        className="flex-1 flex flex-col items-center gap-1"
                      >
                        <div className="w-full bg-[var(--bg-canvas)] rounded-xs h-16 flex items-end overflow-hidden">
                          <div
                            className="w-full bg-[#0EA5E9] rounded-xs transition-all"
                            style={{
                              height: pt.count === 0 ? "0px" : `${(pt.count / maxDeployCount) * 100}%`,
                            }}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          {pt.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )
        ) : (
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Recent build &amp; runtime events
              </h2>
              <span className="text-xs text-[var(--text-muted)]">
                {events.length} events
              </span>
            </div>
            {loading ? (
              <div className="p-6 text-xs text-[var(--text-muted)]">Loading events...</div>
            ) : events.length === 0 ? (
              <EmptyState
                icon={<Activity className="w-5 h-5" />}
                title="No runtime events yet"
                description="Build and runtime logs appear here as deployments run."
              />
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] text-xs">
                {events.map((ev) => (
                  <div key={ev.id} className="px-5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="font-medium text-[var(--text-primary)]">{ev.title}</p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">{ev.subtitle}</p>
                    </div>
                    <span
                      className="text-xs text-[var(--text-muted)] shrink-0"
                      title={formatFullDate(ev.createdAt)}
                    >
                      {formatRelativeTime(ev.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
