"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Cpu,
  Globe,
  HardDrive,
  RefreshCw,
  Terminal,
  Timer,
  Zap,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
import { EmptyState } from "../../components/console/EmptyState";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";
import { maskLogLines } from "../../components/log-drains/log-mask";
import { ProjectAlertsPanel } from "../../components/analytics/ProjectAlertsPanel";
import { AnalyticsSnippetPanel } from "../../components/analytics/AnalyticsSnippetPanel";
import { LogDrainPanel } from "../../components/log-drains/LogDrainPanel";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface MetricPoint {
  cpuPercent: number;
  memoryMb: number;
  memoryLimitMb: number;
  createdAt: string;
}

interface ContainerRuntimeLogs {
  projectId: string;
  projectName: string;
  containerId: string;
  lines: string[];
}

interface DeploymentLogSummary {
  id: string;
  projectId: string;
  projectName: string;
  status: string;
  branch: string;
  environment: string;
  createdAt: string;
  tailLines: string[];
}

interface MetricsLogsPayload {
  containerLogs: ContainerRuntimeLogs[];
  deployments: DeploymentLogSummary[];
}

interface MonthlyUsage {
  avgCpuPercent: number;
  peakMemoryMb: number;
  ramMbHours: number;
  bandwidthMb: number;
  bandwidthGb: number;
  buildMinutes: number;
  deploymentsCount: number;
  plan: {
    id: string;
    name: string;
    priceEtb: number;
    billingStatus: string;
    maxMemoryMb: number;
    maxCpu: number;
    maxStorageMb: number;
    buildMinutesLimit: number;
    bandwidthGbLimit: number;
    nearLimit: boolean;
    atLimit: boolean;
  };
}

interface MetricsSummary {
  range: string;
  activeContainers: number;
  storageUsedMb: number;
  storageQuotaMb: number;
  projects: Array<{ id: string; name: string }>;
  series: MetricPoint[];
  deploymentActivity: Array<{ label: string; count: number }>;
  monthlyUsage?: MonthlyUsage;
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
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="w-full h-full overflow-visible"
        >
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
      <div className="flex justify-between font-mono text-xs text-[var(--text-muted)]">
        <span>{points[0]?.label || ""}</span>
        <span>{points[points.length - 1]?.label || ""}</span>
      </div>
    </div>
  );
}

export default function MonitoringPage() {
  const { canMutate, loaded: roleLoaded } = useOrgRole();
  const [tab, setTab] = useState<"metrics" | "logs">("metrics");
  const [range, setRange] = useState<"1h" | "24h" | "7d">("24h");
  const [projectId, setProjectId] = useState<string>("all");
  const [summary, setSummary] = useState<MetricsSummary | null>(null);
  const [runtimeLogs, setRuntimeLogs] = useState<MetricsLogsPayload | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [logSearch, setLogSearch] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);

  const loadMonitoring = useCallback(
    async (showSpinner = false) => {
      if (!localStorage.getItem("user")) {
        window.location.href = "/login";
        return;
      }
      if (showSpinner) setLoading(true);
      setRefreshing(true);
      try {
        // Runtime/build logs are Owner/Developer only on the API; a VIEWER
        // must still get metrics, so fetch independently and never let a
        // logs 403 blank the whole page.
        const [sumRes, logsRes] = await Promise.allSettled([
          api.get<MetricsSummary>(
            `/projects/metrics/summary?range=${range}&projectId=${encodeURIComponent(projectId)}`,
          ),
          canMutate
            ? api.get<MetricsLogsPayload>(
                `/projects/metrics/logs?range=${range}&projectId=${encodeURIComponent(projectId)}`,
              )
            : Promise.resolve(null),
        ]);
        if (sumRes.status === "fulfilled") {
          setSummary(sumRes.value.data);
        }
        if (logsRes.status === "fulfilled" && logsRes.value) {
          setRuntimeLogs(logsRes.value.data);
        }
        const failures = [sumRes, logsRes].filter(
          (r): r is PromiseRejectedResult => r.status === "rejected",
        );
        setLoadError(
          failures.length > 0
            ? getApiErrorMessage(
                failures[0].reason,
                "Could not load all monitoring data. The numbers below may be stale or empty — check that the API is running, then refresh.",
              )
            : "",
        );
      } finally {
        if (showSpinner) setLoading(false);
        setRefreshing(false);
      }
    },
    [range, projectId, canMutate],
  );

  useEffect(() => {
    if (roleLoaded) loadMonitoring(true);
  }, [loadMonitoring, roleLoaded]);

  useEffect(() => {
    if (tab !== "logs" || !autoRefresh) return;
    const interval = setInterval(() => {
      loadMonitoring(false);
    }, 5000);
    return () => clearInterval(interval);
  }, [tab, loadMonitoring, autoRefresh]);

  const visibleContainerLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    const rows = runtimeLogs?.containerLogs || [];
    if (!q) return rows;
    return rows
      .map((cl) => ({
        ...cl,
        lines: cl.lines.filter((line) => line.toLowerCase().includes(q)),
      }))
      .filter(
        (cl) => cl.lines.length > 0 || cl.projectName.toLowerCase().includes(q),
      );
  }, [runtimeLogs?.containerLogs, logSearch]);
  const visibleDeployments = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    const rows = runtimeLogs?.deployments || [];
    if (!q) return rows;
    return rows.filter((dep) =>
      `${dep.projectName} ${dep.branch} ${dep.status} ${dep.tailLines.join(" ")}`
        .toLowerCase()
        .includes(q),
    );
  }, [runtimeLogs?.deployments, logSearch]);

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
          description="See if your apps are healthy: how much CPU and memory they use, and their latest logs. First step: look for apps using too much, then open their logs. Numbers are measured about every 30 seconds, so treat them as close estimates."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter by project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="min-h-10 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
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
                    aria-pressed={range === r}
                    className={`px-3 py-2 min-h-10 rounded-sm text-xs font-medium cursor-pointer ${
                      range === r
                        ? "bg-[#10B981] text-white font-semibold"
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
                    aria-pressed={tab === t.id}
                    className={`px-3 py-2 min-h-10 rounded-sm text-xs font-medium cursor-pointer ${
                      tab === t.id
                        ? "bg-[#10B981] text-white font-semibold"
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

        {loadError && (
          <div
            role="alert"
            className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2"
          >
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadMonitoring(true)}
              className="underline font-semibold cursor-pointer min-h-10 px-2"
            >
              Retry
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
          <StatCard
            label="Active containers"
            value={summary ? summary.activeContainers : "—"}
            dotColor={(summary?.activeContainers ?? 0) > 0 ? "emerald" : "grey"}
            loading={loading}
          />
          <StatCard
            label="Storage usage"
            value={summary ? `${summary.storageUsedMb} MB` : "—"}
            sublabel={
              summary
                ? `of ${summary.storageQuotaMb} MB plan quota`
                : "Unavailable — see error above"
            }
            loading={loading}
          />
          <StatCard
            label="Chart points shown"
            value={summary ? series.length : "—"}
            sublabel={`Last ${range} · latest 240 samples max`}
            loading={loading}
          />
        </div>

        {/* Monthly Usage & Billing Plan Limits */}
        {summary?.monthlyUsage && (
          <section className="space-y-3">
            {(summary.monthlyUsage.plan.atLimit ||
              summary.monthlyUsage.plan.nearLimit) && (
              <div
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border px-4 py-3 ${
                  summary.monthlyUsage.plan.atLimit
                    ? "border-red-500/40 bg-red-500/10 text-red-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-300"
                }`}
              >
                <div className="flex items-center gap-2 text-xs">
                  <Zap className="w-4 h-4 shrink-0" />
                  <span>
                    {summary.monthlyUsage.plan.atLimit
                      ? "You have reached your monthly plan limit."
                      : "You are approaching your monthly plan limit."}{" "}
                    Upgrade your plan to get higher limits.
                  </span>
                </div>
                <Link
                  href="/billing"
                  className="inline-flex items-center gap-1 rounded-md bg-[#10B981] px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 shrink-0"
                >
                  <span>Upgrade via Chapa</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>RAM usage (est., this month)</span>
                  <Cpu className="w-3.5 h-3.5 text-[#10B981]" />
                </div>
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {summary.monthlyUsage.ramMbHours >= 1024
                    ? `${(summary.monthlyUsage.ramMbHours / 1024).toFixed(2)} GB·h`
                    : `${summary.monthlyUsage.ramMbHours} MB·h`}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  Avg CPU {summary.monthlyUsage.avgCpuPercent}% · Peak RAM{" "}
                  {summary.monthlyUsage.peakMemoryMb} MB
                </p>
              </div>

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Bandwidth (est.)</span>
                  <Globe className="w-3.5 h-3.5 text-emerald-400" />
                </div>
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {summary.monthlyUsage.bandwidthGb >= 0.01
                    ? `${summary.monthlyUsage.bandwidthGb} GB`
                    : `${summary.monthlyUsage.bandwidthMb} MB`}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  of {summary.monthlyUsage.plan.bandwidthGbLimit} GB monthly
                  limit · from container network counters (resets on restart)
                </p>
              </div>

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Build Minutes</span>
                  <Timer className="w-3.5 h-3.5 text-amber-400" />
                </div>
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {summary.monthlyUsage.buildMinutes} min
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {summary.monthlyUsage.deploymentsCount} builds ·{" "}
                  {summary.monthlyUsage.plan.buildMinutesLimit} min limit
                </p>
              </div>

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>Plan &amp; Billing</span>
                  <HardDrive className="w-3.5 h-3.5 text-violet-400" />
                </div>
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {summary.monthlyUsage.plan.name} ·{" "}
                  {summary.monthlyUsage.plan.priceEtb} ETB/mo
                </p>
                <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                  <span>{summary.monthlyUsage.plan.billingStatus}</span>
                  <Link
                    href="/billing"
                    className="text-[#10B981] hover:underline font-medium"
                  >
                    Manage plan
                  </Link>
                </div>
              </div>
            </div>
          </section>
        )}

        {tab === "metrics" ? (
          loading ? (
            <div className="h-48 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          ) : series.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
              <EmptyState
                icon={<Activity className="w-5 h-5" />}
                title="No container metrics yet"
                description="Metrics appear after your first successful deploy."
                action={
                  <Link
                    href="/new"
                    className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold"
                  >
                    New project
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="space-y-8">
              <SvgLineChart
                title="CPU use (%)"
                unit="%"
                points={cpuPoints}
                color="#10B981"
                maxVal={100}
              />
              <SvgLineChart
                title="Memory usage (MB)"
                unit="MB"
                points={memPoints}
                color="#94A3B8"
                maxVal={maxMem}
              />

              <section className="border-t border-[var(--border-hairline)] pt-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Deployment activity ({range})
                  </h3>
                  <span className="font-mono text-xs text-[var(--text-muted)]">
                    {activity.reduce((s, a) => s + a.count, 0)} deployments
                  </span>
                </div>
                {activity.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                    No deployments in this window.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    <svg
                      viewBox="0 0 640 120"
                      className="w-full h-28 overflow-visible"
                    >
                      <defs>
                        <linearGradient
                          id="monDeployFill"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0%"
                            stopColor="#10B981"
                            stopOpacity="0.16"
                          />
                          <stop
                            offset="100%"
                            stopColor="#10B981"
                            stopOpacity="0"
                          />
                        </linearGradient>
                      </defs>
                      <line
                        x1="12"
                        y1="12"
                        x2="628"
                        y2="12"
                        stroke="currentColor"
                        className="text-[var(--border-hairline)]"
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                      <line
                        x1="12"
                        y1="60"
                        x2="628"
                        y2="60"
                        stroke="currentColor"
                        className="text-[var(--border-hairline)]"
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                      <line
                        x1="12"
                        y1="108"
                        x2="628"
                        y2="108"
                        stroke="currentColor"
                        className="text-[var(--border-hairline)]"
                        strokeWidth="1"
                        strokeDasharray="2 3"
                      />
                      {(() => {
                        const coords = activity.map((pt, idx) => {
                          const x =
                            activity.length > 1
                              ? 12 + (idx / (activity.length - 1)) * 616
                              : 320;
                          const y = 108 - (pt.count / maxDeployCount) * 96;
                          return { x, y, ...pt };
                        });
                        const poly = coords
                          .map((c) => `${c.x},${c.y}`)
                          .join(" ");
                        const area =
                          coords.length > 0
                            ? `M ${coords[0].x},108 ` +
                              coords.map((c) => `L ${c.x},${c.y}`).join(" ") +
                              ` L ${coords[coords.length - 1].x},108 Z`
                            : "";
                        return (
                          <>
                            {area && (
                              <path d={area} fill="url(#monDeployFill)" />
                            )}
                            {coords.length > 1 && (
                              <polyline
                                fill="none"
                                stroke="#10B981"
                                strokeWidth="1.5"
                                strokeLinejoin="round"
                                strokeLinecap="round"
                                points={poly}
                              />
                            )}
                            {coords.map(
                              (c) =>
                                c.count > 0 && (
                                  <circle
                                    key={c.label}
                                    cx={c.x}
                                    cy={c.y}
                                    r="3.5"
                                    fill="#10B981"
                                  >
                                    <title>{`${c.label}: ${c.count} deployment${c.count === 1 ? "" : "s"}`}</title>
                                  </circle>
                                ),
                            )}
                          </>
                        );
                      })()}
                    </svg>
                    <div className="flex items-center justify-between gap-2 overflow-x-auto font-mono text-xs text-[var(--text-muted)] px-1">
                      {activity.map((pt) => (
                        <span key={pt.label}>{pt.label}</span>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>
          )
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search log lines, projects or branches…"
                aria-label="Search logs"
                className="h-9 min-w-[220px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
              />
              <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#10B981]"
                />
                Auto-refresh every 5s
              </label>
              {logSearch && (
                <button
                  type="button"
                  onClick={() => setLogSearch("")}
                  className="min-h-9 px-2 text-xs text-[#10B981] underline cursor-pointer"
                >
                  Clear search
                </button>
              )}
            </div>

            {!canMutate && (
              <p className="text-xs text-[var(--text-muted)]">
                Read-only viewer: metrics are visible, but container and build
                logs need an Owner or Developer (logs can contain secrets your
                app printed).
              </p>
            )}
            <p className="text-xs text-[var(--text-muted)]">
              Showing at most 5 active projects, latest ~80 lines each,
              refreshed by polling — not a continuous stream. Secret-looking
              values are masked in this view; use a log drain below to ship logs
              to your own system.
            </p>
            {/* Live Container Stdout/Stderr Logs */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-[#10B981]" />
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    App logs (updated for you)
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => void loadMonitoring(false)}
                  disabled={refreshing}
                  className="min-h-10 px-3 rounded semay-btn-secondary font-mono text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                  />
                  <span>{refreshing ? "Refreshing…" : "Refresh"}</span>
                </button>
              </div>
              {loading ? (
                <div className="p-6 text-xs text-[var(--text-muted)]">
                  Loading runtime logs...
                </div>
              ) : visibleContainerLogs.length === 0 ? (
                <EmptyState
                  icon={<Terminal className="w-5 h-5" />}
                  title={
                    logSearch
                      ? "No log lines match your search"
                      : "No active containers streaming logs"
                  }
                  description={
                    logSearch
                      ? "Try a different word, or clear the search above."
                      : "Start or deploy an application to stream live container stdout/stderr logs here."
                  }
                  action={
                    <Link
                      href="/projects"
                      className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold"
                    >
                      View projects
                    </Link>
                  }
                />
              ) : (
                <div className="divide-y divide-[var(--border-hairline)]">
                  {visibleContainerLogs.map((cl) => (
                    <div key={cl.containerId} className="p-5 space-y-2">
                      <div className="flex items-center justify-between font-mono text-xs">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {cl.projectName}
                        </span>
                        <span className="text-xs text-[var(--text-muted)]">
                          container: {cl.containerId.slice(0, 12)}
                        </span>
                      </div>
                      <pre className="p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[#10B981] overflow-x-auto max-h-64 whitespace-pre-wrap">
                        {cl.lines.length > 0
                          ? cl.lines.join("\n")
                          : "No stdout/stderr output recorded yet."}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Filtered Deployment Build Logs */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Deployment build logs ({range})
                </h2>
                <span className="text-xs text-[var(--text-muted)]">
                  {visibleDeployments.length} of{" "}
                  {runtimeLogs?.deployments.length || 0} deployments
                </span>
              </div>
              {loading ? (
                <div className="p-6 text-xs text-[var(--text-muted)]">
                  Loading build logs...
                </div>
              ) : visibleDeployments.length === 0 ? (
                <EmptyState
                  icon={<Activity className="w-5 h-5" />}
                  title="No deployments in this window"
                  description="Deployment logs matching the selected project and time window appear here."
                />
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] text-xs">
                  {visibleDeployments.map((dep) => (
                    <div key={dep.id} className="p-5 space-y-2">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {dep.projectName}
                          </span>
                          <span className="text-xs text-[var(--text-muted)]">
                            ({dep.branch} · {dep.environment} · {dep.status})
                          </span>
                        </div>
                        <span
                          className="text-xs text-[var(--text-muted)] shrink-0"
                          title={formatFullDate(dep.createdAt)}
                        >
                          {formatRelativeTime(dep.createdAt)}
                        </span>
                      </div>
                      {dep.tailLines.length > 0 && (
                        <pre className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-muted)] overflow-x-auto max-h-40 whitespace-pre-wrap">
                          {maskLogLines(dep.tailLines).join("\n")}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
        {projectId !== "all" ? (
          <div className="space-y-4">
            <ProjectAlertsPanel projectId={projectId} />
            <LogDrainPanel projectId={projectId} canMutate={canMutate} />
            <AnalyticsSnippetPanel projectId={projectId} />
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            Select a specific project above to see its alerts, log drain and Web
            Analytics / Speed Insights snippet.
          </p>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
