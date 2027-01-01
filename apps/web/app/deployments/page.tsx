"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ChevronDown,
  Copy,
  Check,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Rocket,
  RotateCw,
  Search,
  XCircle,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";
import { copyTextWithFallback, COPY_FAILED_MESSAGE } from "../../components/console/clipboard";
import { downloadTextFile } from "../../components/dashboard/shared";
import {
  formatFrameworkLabel,
  formatFullDate,
  formatRelativeTime,
  formatStatusLabel,
} from "../../lib/format";

interface GlobalDeployment {
  id: string;
  projectId: string;
  status: string;
  branch?: string | null;
  commitHash?: string | null;
  commitMessage?: string | null;
  environment?: string | null;
  prNumber?: number | null;
  duration?: number | null;
  url?: string | null;
  failureReason?: string | null;
  createdAt: string;
  project?: {
    name: string;
    framework: string;
    branch?: string | null;
  } | null;
}

const STATUS_FILTERS = [
  { value: "ALL", label: "All statuses" },
  { value: "READY", label: "Live (READY)" },
  { value: "BUILDING", label: "Building / queued" },
  { value: "FAILED", label: "Failed" },
  { value: "CANCELLED", label: "Cancelled" },
] as const;

export default function GlobalDeploymentsPage() {
  const { canMutate } = useOrgRole();
  const [deployments, setDeployments] = useState<GlobalDeployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [envFilter, setEnvFilter] = useState<string>("ALL");
  const [projectFilter, setProjectFilter] = useState<string>("ALL");
  const [sortAsc, setSortAsc] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [logsById, setLogsById] = useState<Record<string, string>>({});
  const [logsLoadingId, setLogsLoadingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const searchRef = useRef(searchQuery);
  searchRef.current = searchQuery;

  const load = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      if (!localStorage.getItem("user")) {
        window.location.href = "/login";
        return;
      }
      if (opts.silent) setRefreshing(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams();
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        if (envFilter !== "ALL") params.set("environment", envFilter);
        if (projectFilter !== "ALL") params.set("projectId", projectFilter);
        if (searchRef.current.trim()) params.set("search", searchRef.current.trim());
        const qs = params.toString();
        const res = await api.get(`/deployments${qs ? `?${qs}` : ""}`);
        setDeployments(
          Array.isArray(res.data?.deployments) ? res.data.deployments : [],
        );
        setError("");
      } catch (err: unknown) {
        setError(getApiErrorMessage(err, "Could not load deployments."));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [statusFilter, envFilter, projectFilter],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Debounced server-side search.
  useEffect(() => {
    const t = setTimeout(() => void load({ silent: true }), 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  const hasInFlight = deployments.some((d) =>
    ["QUEUED", "BUILDING"].includes((d.status || "").toUpperCase()),
  );

  // Live-poll while builds are in flight; pause in hidden tabs.
  useEffect(() => {
    if (!hasInFlight) return;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load({ silent: true });
    }, 5000);
    return () => clearInterval(interval);
  }, [hasInFlight, load]);

  const projectOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of deployments) {
      if (d.project?.name) map.set(d.projectId, d.project.name);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [deployments]);

  const sorted = useMemo(
    () =>
      [...deployments].sort((a, b) =>
        sortAsc
          ? new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      ),
    [deployments, sortAsc],
  );

  const toggleLogs = async (dep: GlobalDeployment) => {
    if (expandedId === dep.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(dep.id);
    if (logsById[dep.id] !== undefined) return;
    setLogsLoadingId(dep.id);
    try {
      const res = await api.get(`/deployments/${dep.id}/logs`);
      setLogsById((prev) => ({
        ...prev,
        [dep.id]:
          typeof res.data?.logs === "string" && res.data.logs
            ? res.data.logs
            : "No build logs recorded for this deployment.",
      }));
    } catch (err) {
      setLogsById((prev) => ({
        ...prev,
        [dep.id]: getApiErrorMessage(err, "Build logs could not be loaded."),
      }));
    } finally {
      setLogsLoadingId(null);
    }
  };

  const runAction = async (
    dep: GlobalDeployment,
    action: "redeploy" | "cancel" | "rollback",
  ) => {
    if (busyId) return;
    const name = dep.project?.name || "this project";
    if (action === "cancel" && !confirm(`Cancel this deployment of ${name}? The build will be stopped.`)) return;
    if (action === "rollback" && !confirm(`Roll production of ${name} back to this deployment? The current live version will be replaced.`)) return;
    if (action === "redeploy" && !confirm(`Redeploy ${name} from this version? A new build will be queued.`)) return;
    setBusyId(dep.id);
    setActionMsg("");
    setError("");
    try {
      await api.post(`/deployments/${dep.id}/${action}`);
      setActionMsg(
        action === "cancel"
          ? "Deployment cancellation requested."
          : action === "rollback"
            ? "Rollback initiated — watch the new deployment's status."
            : "Redeployment queued.",
      );
      await load({ silent: true });
    } catch (err) {
      setError(getApiErrorMessage(err, `Failed to ${action} deployment.`));
    } finally {
      setBusyId(null);
    }
  };

  const copyLogs = async (dep: GlobalDeployment) => {
    const text = logsById[dep.id];
    if (!text) return;
    if (await copyTextWithFallback(text)) {
      setCopiedId(dep.id);
      setTimeout(() => setCopiedId(null), 1500);
    } else {
      setError(COPY_FAILED_MESSAGE);
    }
  };

  const hasFilters =
    statusFilter !== "ALL" || envFilter !== "ALL" || projectFilter !== "ALL" || searchQuery.trim() !== "";

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="p-6 space-y-3" aria-label="Loading deployments">
        <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
      </div>
    );
  } else if (error && deployments.length === 0) {
    body = (
      <div className="p-6 flex flex-wrap items-center gap-3 text-xs text-[#EF4444]">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{error}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center min-h-10 px-3 py-1.5 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#10B981] cursor-pointer"
        >
          Try again
        </button>
      </div>
    );
  } else if (deployments.length === 0 && !hasFilters) {
    body = (
      <EmptyState
        icon={<Rocket className="w-5 h-5" />}
        title="No deployments yet"
        description="Deploy a starter template or connect a Git repository to create your first build."
        action={
          canMutate ? (
            <span className="inline-flex flex-wrap justify-center gap-2">
              <Link href="/new" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold">
                New project
              </Link>
              <Link href="/templates" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold">
                Browse templates
              </Link>
            </span>
          ) : undefined
        }
      />
    );
  } else if (deployments.length === 0) {
    body = (
      <div className="p-6 text-sm text-[var(--text-muted)] flex flex-wrap items-center gap-3">
        <span>No deployments match the current filters.</span>
        <button
          type="button"
          onClick={() => {
            setSearchQuery("");
            setStatusFilter("ALL");
            setEnvFilter("ALL");
            setProjectFilter("ALL");
          }}
          className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
        >
          Clear filters
        </button>
      </div>
    );
  } else {
    body = (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--text-muted)]">
            <tr>
              <th className="px-5 py-3">App</th>
              <th className="px-5 py-3">Commit</th>
              <th className="px-5 py-3">Env</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3">
                <button
                  type="button"
                  onClick={() => setSortAsc((v) => !v)}
                  className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer min-h-8"
                  aria-label={`Sort by time, currently ${sortAsc ? "oldest first" : "newest first"}`}
                >
                  Deployed {sortAsc ? "↑" : "↓"}
                </button>
              </th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {sorted.map((dep) => {
              const raw = (dep.status || "").toUpperCase();
              const statusLabel = formatStatusLabel(dep.status);
              const isReady = raw === "READY";
              const isErr = raw === "ERROR" || raw === "FAILED";
              const isInFlight = raw === "QUEUED" || raw === "BUILDING";
              const expanded = expandedId === dep.id;
              return (
                <Fragment key={dep.id}>
                  <tr className="hover:bg-[var(--bg-elevated)]/40">
                    <td className="px-5 py-3.5">
                      <Link
                        href={`/projects/${dep.projectId}`}
                        className="font-display font-semibold text-[var(--text-primary)] hover:text-[#10B981]"
                      >
                        {dep.project?.name || "Unknown project"}
                      </Link>
                      <p className="text-[var(--text-muted)] mt-0.5">
                        {formatFrameworkLabel(dep.project?.framework)}
                        {dep.branch ? ` · ${dep.branch}` : ""}
                      </p>
                      {isReady && dep.url && (
                        <a
                          href={dep.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[#10B981] hover:underline inline-flex items-center gap-1 font-mono mt-0.5"
                        >
                          <span className="truncate max-w-[220px]">{dep.url}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      )}
                    </td>
                    <td className="px-5 py-3.5 max-w-[240px]">
                      <p className="truncate text-[var(--text-primary)]">
                        {dep.commitMessage || "Deployment"}
                      </p>
                      <p className="font-mono text-[var(--text-muted)]">
                        {dep.commitHash ? dep.commitHash.slice(0, 7) : dep.id.slice(0, 8)}
                        {dep.duration ? ` · ${dep.duration}s` : ""}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="font-mono px-2 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                        {(dep.environment || "PRODUCTION").toUpperCase()}
                        {dep.prNumber ? ` #${dep.prNumber}` : ""}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border ${
                          isReady
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : isErr
                              ? "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                              : isInFlight
                                ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                : "border-zinc-500/35 bg-zinc-500/10 text-zinc-400"
                        }`}
                      >
                        {isInFlight && <Loader2 className="w-3 h-3 animate-spin" />}
                        {statusLabel}
                      </span>
                      {isErr && dep.failureReason && (
                        <p className="text-xs text-[#EF4444] mt-1 max-w-[240px] truncate" title={dep.failureReason}>
                          {dep.failureReason}
                        </p>
                      )}
                    </td>
                    <td className="px-5 py-3 text-[var(--text-muted)] whitespace-nowrap" title={formatFullDate(dep.createdAt)}>
                      {formatRelativeTime(dep.createdAt)}
                    </td>
                    <td className="px-5 py-3 text-right whitespace-nowrap">
                      <span className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => void toggleLogs(dep)}
                          aria-expanded={expanded}
                          className="inline-flex items-center gap-1 min-h-10 px-2.5 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#10B981] cursor-pointer"
                        >
                          Logs
                          <ChevronDown className={`w-3 h-3 transition-transform ${expanded ? "rotate-180" : ""}`} />
                        </button>
                        {canMutate && isInFlight && (
                          <button
                            type="button"
                            disabled={busyId === dep.id}
                            onClick={() => void runAction(dep, "cancel")}
                            className="inline-flex items-center gap-1 min-h-10 px-2.5 rounded border border-rose-500/35 bg-rose-500/10 text-rose-400 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3 h-3" /> Cancel
                          </button>
                        )}
                        {canMutate && !isInFlight && (
                          <button
                            type="button"
                            disabled={busyId === dep.id}
                            onClick={() => void runAction(dep, "redeploy")}
                            className="inline-flex items-center gap-1 min-h-10 px-2.5 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#10B981] cursor-pointer disabled:opacity-50"
                            title="Queue a new build of this version"
                          >
                            <RotateCw className={`w-3 h-3 ${busyId === dep.id ? "animate-spin" : ""}`} />
                            {isErr ? "Retry" : "Redeploy"}
                          </button>
                        )}
                        {canMutate && isReady && (dep.environment || "PRODUCTION").toUpperCase() === "PRODUCTION" && (
                          <button
                            type="button"
                            disabled={busyId === dep.id}
                            onClick={() => void runAction(dep, "rollback")}
                            className="inline-flex items-center min-h-10 px-2.5 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-amber-500/60 cursor-pointer disabled:opacity-50"
                            title="Roll production back to this deployment's image"
                          >
                            Rollback
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                  {expanded && (
                    <tr key={`${dep.id}-logs`}>
                      <td colSpan={6} className="px-5 py-3 bg-[#070709]">
                        <div className="flex items-center justify-between gap-2 pb-2">
                          <span className="font-mono text-xs text-zinc-400">
                            Build logs · {dep.id.slice(0, 8)}
                          </span>
                          <span className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => void copyLogs(dep)}
                              className="inline-flex items-center gap-1 min-h-9 px-2 rounded border border-white/20 text-zinc-200 text-xs cursor-pointer"
                            >
                              {copiedId === dep.id ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                              {copiedId === dep.id ? "Copied" : "Copy"}
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadTextFile(`deployment-${dep.id.slice(0, 8)}.log`, logsById[dep.id] || "")}
                              className="inline-flex items-center gap-1 min-h-9 px-2 rounded border border-white/20 text-zinc-200 text-xs cursor-pointer"
                            >
                              <Download className="w-3 h-3" /> Download
                            </button>
                          </span>
                        </div>
                        <pre className="font-mono text-xs leading-relaxed max-h-72 overflow-y-auto whitespace-pre-wrap text-[#E2E8F0]">
                          {logsLoadingId === dep.id ? "Loading logs…" : logsById[dep.id] || ""}
                        </pre>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <ConsoleShell breadcrumb="Deployments">
      <PageContainer>
        <PageHeader
          title="Deployments"
          description="Every time Semay built and published one of your apps, newest first. This page updates itself while a build is running. Test links for pull requests and branches stop working after 7 days unless you deploy again; you can protect them with a password in the project settings."
        />

        {actionMsg && (
          <div role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
            {actionMsg}
          </div>
        )}
        {error && deployments.length > 0 && (
          <div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            {error}{" "}
            <button type="button" className="underline font-semibold cursor-pointer" onClick={() => void load({ silent: true })}>
              Retry
            </button>
          </div>
        )}
        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only VIEWER access: you can inspect builds and logs, but redeploy, cancel, and rollback need an Owner or Developer.
          </p>
        )}

        <section className="border-b border-[var(--border-hairline)] overflow-hidden">
          <div className="py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Application deployments
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                {loading
                  ? "Loading…"
                  : `${deployments.length} shown${deployments.length >= 100 ? " (API returns at most 100 — narrow with filters)" : ""}${hasInFlight ? " · live-updating" : ""}`}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="sr-only" htmlFor="dep-status">Status filter</label>
              <select
                id="dep-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer"
              >
                {STATUS_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
              <label className="sr-only" htmlFor="dep-env">Environment filter</label>
              <select
                id="dep-env"
                value={envFilter}
                onChange={(e) => setEnvFilter(e.target.value)}
                className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer"
              >
                <option value="ALL">All environments</option>
                <option value="PRODUCTION">Production</option>
                <option value="PREVIEW">Preview</option>
              </select>
              {projectOptions.length > 1 && (
                <>
                  <label className="sr-only" htmlFor="dep-project">Project filter</label>
                  <select
                    id="dep-project"
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer max-w-[180px]"
                  >
                    <option value="ALL">All projects</option>
                    {projectOptions.map(([id, name]) => (
                      <option key={id} value={id}>{name}</option>
                    ))}
                  </select>
                </>
              )}
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search commit, branch, project..."
                  aria-label="Search deployments"
                  className="h-10 w-full sm:w-64 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                />
              </div>
              <button
                type="button"
                onClick={() => void load({ silent: true })}
                disabled={refreshing || loading}
                className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>

          {body}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
