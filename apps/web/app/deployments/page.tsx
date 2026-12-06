"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { io } from "socket.io-client";
import {
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Plus,
  RefreshCw,
  Rocket,
  Search,
  XCircle,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { api } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL || "http://localhost:3011";

interface DeploymentOwner {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}

interface DeploymentProject {
  id: string;
  name: string;
  framework: string;
  appType: string;
  branch?: string | null;
  owner?: DeploymentOwner | null;
}

interface GlobalDeployment {
  id: string;
  projectId: string;
  status: string;
  commitHash?: string | null;
  commitMessage?: string | null;
  branch?: string | null;
  environment: string;
  prNumber?: number | null;
  failureReason?: string | null;
  duration?: number | null;
  url?: string | null;
  createdAt: string;
  updatedAt: string;
  project: DeploymentProject;
}

interface ProjectOption {
  id: string;
  name: string;
  framework: string;
}

type StatusFilter = "ALL" | "BUILDING" | "READY" | "FAILED";
type EnvFilter = "ALL" | "PRODUCTION" | "PREVIEW";

function formatRelativeTime(dateString: string): string {
  const diffMs = Date.now() - new Date(dateString).getTime();
  const secs = Math.max(0, Math.floor(diffMs / 1000));
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function getOwnerInitials(owner?: DeploymentOwner | null): string {
  if (!owner) return "EC";
  const first = owner.firstName?.[0] || "";
  const last = owner.lastName?.[0] || "";
  if (first || last) return `${first}${last}`.toUpperCase();
  return (owner.email?.[0] || "U").toUpperCase();
}

function isBuildingStatus(status: string): boolean {
  return status === "BUILDING" || status === "QUEUED";
}

function isFailedStatus(status: string): boolean {
  return status === "FAILED" || status === "ERROR";
}

function StatusBadge({
  status,
  duration,
}: {
  status: string;
  duration?: number | null;
}) {
  if (status === "BUILDING") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>Building...</span>
      </span>
    );
  }
  if (status === "QUEUED") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
        <Clock className="h-3.5 w-3.5 animate-pulse" />
        <span>Queued...</span>
      </span>
    );
  }
  if (status === "READY") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
        <span className="h-2 w-2 rounded-full bg-emerald-400" />
        <span>Ready</span>
        {typeof duration === "number" && (
          <span className="text-text-muted font-normal">{duration}s</span>
        )}
      </span>
    );
  }
  if (isFailedStatus(status)) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400">
        <span className="h-2 w-2 rounded-full bg-red-400" />
        <span>Failed</span>
        {typeof duration === "number" && (
          <span className="text-text-muted font-normal">{duration}s</span>
        )}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-muted">
      <span className="h-2 w-2 rounded-full bg-zinc-500" />
      <span className="capitalize">{status.toLowerCase()}</span>
    </span>
  );
}

export default function GlobalDeploymentsPage() {
  const { canMutate } = useOrgRole();
  const [deployments, setDeployments] = useState<GlobalDeployment[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [envFilter, setEnvFilter] = useState<EnvFilter>("ALL");
  const [projectFilter, setProjectFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [wsConnected, setWsConnected] = useState(false);

  const fetchDeployments = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError("");

    try {
      const res = await api.get("/deployments");
      const data = res.data;
      setDeployments(Array.isArray(data?.deployments) ? data.deployments : []);
      setProjects(Array.isArray(data?.projects) ? data.projects : []);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Failed to load deployments.";
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchDeployments(false);
  }, [fetchDeployments]);

  // Active BUILDING / QUEUED deployment IDs
  const activeBuildIds = useMemo(
    () =>
      deployments
        .filter((d) => isBuildingStatus(d.status))
        .map((d) => d.id),
    [deployments],
  );

  // Open WebSocket listener whenever any deployment has status BUILDING or QUEUED
  useEffect(() => {
    if (activeBuildIds.length === 0) {
      setWsConnected(false);
      return;
    }

    const socket = io(`${WS_URL}/deployments`, {
      withCredentials: true,
    });

    socket.on("connect", () => {
      setWsConnected(true);
      for (const deploymentId of activeBuildIds) {
        socket.emit("join", { deploymentId });
      }
    });

    socket.on("disconnect", () => {
      setWsConnected(false);
    });

    socket.on(
      "deployment:status",
      (payload: { deploymentId: string; status: string; url?: string | null }) => {
        if (!payload?.deploymentId) return;
        setDeployments((prev) =>
          prev.map((d) =>
            d.id === payload.deploymentId
              ? {
                  ...d,
                  status: payload.status,
                  url: payload.url !== undefined ? payload.url : d.url,
                }
              : d,
          ),
        );

        // Refresh silently once a build completes so duration/failureReason sync
        if (!isBuildingStatus(payload.status)) {
          fetchDeployments(true);
        }
      },
    );

    return () => {
      setWsConnected(false);
      socket.disconnect();
    };
  }, [activeBuildIds.join(","), fetchDeployments]);

  const counts = useMemo(() => {
    let building = 0;
    let ready = 0;
    let failed = 0;
    for (const d of deployments) {
      if (isBuildingStatus(d.status)) building += 1;
      else if (d.status === "READY") ready += 1;
      else if (isFailedStatus(d.status)) failed += 1;
    }
    return { total: deployments.length, building, ready, failed };
  }, [deployments]);

  const filteredDeployments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return deployments.filter((d) => {
      if (statusFilter === "BUILDING" && !isBuildingStatus(d.status)) {
        return false;
      }
      if (statusFilter === "READY" && d.status !== "READY") {
        return false;
      }
      if (statusFilter === "FAILED" && !isFailedStatus(d.status)) {
        return false;
      }
      if (envFilter !== "ALL" && d.environment !== envFilter) {
        return false;
      }
      if (projectFilter !== "ALL" && d.projectId !== projectFilter) {
        return false;
      }
      if (q) {
        const hay = [
          d.project?.name,
          d.commitMessage,
          d.commitHash,
          d.branch,
          d.failureReason,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [deployments, statusFilter, envFilter, projectFilter, searchQuery]);

  return (
    <ConsoleShell breadcrumb="Deployments">
      <div className="mx-auto max-w-6xl space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-text-primary">
                Deployments
              </h1>
              {activeBuildIds.length > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-400">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {activeBuildIds.length} building
                  {wsConnected ? " · Live" : ""}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-text-secondary">
              Master build feed across all projects in your workspace, ordered
              newest to oldest.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => fetchDeployments(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-bg-secondary px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-border-strong hover:text-text-primary disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              />
              Refresh
            </button>
            {canMutate && (
              <Link
                href="/new"
                className="inline-flex items-center gap-1.5 rounded-lg bg-text-primary px-3 py-1.5 text-xs font-semibold text-bg-primary transition hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                Create New
              </Link>
            )}
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-bg-secondary/60 p-3 sm:flex-row sm:flex-wrap sm:items-center">
          {/* Status filter pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 inline-flex items-center gap-1 text-xs font-medium text-text-muted">
              <Filter className="h-3.5 w-3.5" />
              Status
            </span>
            {(
              [
                { key: "ALL", label: "All", count: counts.total },
                { key: "BUILDING", label: "Building", count: counts.building },
                { key: "READY", label: "Ready", count: counts.ready },
                { key: "FAILED", label: "Failed", count: counts.failed },
              ] as const
            ).map((item) => {
              const active = statusFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setStatusFilter(item.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? "border-text-primary/30 bg-bg-primary text-text-primary"
                      : "border-border-subtle bg-transparent text-text-secondary hover:text-text-primary"
                  }`}
                >
                  {item.key === "BUILDING" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  )}
                  {item.key === "READY" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  )}
                  {item.key === "FAILED" && (
                    <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
                  )}
                  <span>{item.label}</span>
                  <span className="text-[11px] text-text-muted">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="hidden h-4 w-px bg-border-subtle sm:block" />

          {/* Environment & Project dropdowns */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by environment"
              value={envFilter}
              onChange={(e) => setEnvFilter(e.target.value as EnvFilter)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1 text-xs font-medium text-text-primary outline-none focus:border-text-secondary"
            >
              <option value="ALL">All Environments</option>
              <option value="PRODUCTION">Production</option>
              <option value="PREVIEW">Preview</option>
            </select>

            <select
              aria-label="Filter by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded-lg border border-border-subtle bg-bg-primary px-2.5 py-1 text-xs font-medium text-text-primary outline-none focus:border-text-secondary"
            >
              <option value="ALL">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* Search */}
          <div className="relative flex-1 sm:min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search project, commit, branch..."
              className="w-full rounded-lg border border-border-subtle bg-bg-primary py-1 pl-8 pr-3 text-xs text-text-primary placeholder:text-text-muted outline-none focus:border-text-secondary"
            />
          </div>
        </div>

        {/* Error Banner */}
        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-400">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Deployments Feed */}
        <div className="overflow-hidden rounded-xl border border-border-subtle bg-bg-secondary/40">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-text-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Loading deployments across all projects...</span>
            </div>
          ) : filteredDeployments.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
              <Rocket className="h-8 w-8 text-text-muted" />
              <p className="text-sm font-medium text-text-primary">
                No deployments match the current filters
              </p>
              <p className="text-xs text-text-muted">
                Try clearing a status/project filter or trigger a new deployment.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border-subtle">
              {filteredDeployments.map((dep) => {
                const shortHash = dep.commitHash
                  ? dep.commitHash.slice(0, 7)
                  : dep.id.slice(0, 7);
                const commitMsg =
                  dep.commitMessage || "Manual deployment";
                const branch = dep.branch || dep.project?.branch || "main";
                const isProd = dep.environment === "PRODUCTION";

                return (
                  <div
                    key={dep.id}
                    className="grid grid-cols-1 items-center gap-3 px-4 py-3 transition hover:bg-bg-secondary/80 md:grid-cols-[minmax(160px,1.2fr)_minmax(180px,1.5fr)_130px_120px_minmax(130px,1fr)_auto]"
                  >
                    {/* Project */}
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-bg-primary text-[11px] font-bold uppercase text-text-primary">
                        {dep.project?.name?.slice(0, 2) || "EC"}
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={`/projects/${dep.projectId}`}
                          className="block truncate text-sm font-medium text-text-primary hover:underline"
                        >
                          {dep.project?.name || "Unknown Project"}
                        </Link>
                        <span className="block truncate text-[11px] text-text-muted">
                          {dep.project?.framework || "custom"}
                        </span>
                      </div>
                    </div>

                    {/* Commit / Failure reason */}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-text-primary">
                        {commitMsg}
                      </p>
                      {isFailedStatus(dep.status) && dep.failureReason && (
                        <p className="truncate text-[11px] text-red-400">
                          {dep.failureReason}
                        </p>
                      )}
                    </div>

                    {/* Status + Duration */}
                    <div>
                      <StatusBadge
                        status={dep.status}
                        duration={dep.duration}
                      />
                    </div>

                    {/* Environment pill */}
                    <div>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                          isProd
                            ? "border-sky-500/30 bg-sky-500/10 text-sky-400"
                            : "border-border-subtle bg-bg-primary text-text-secondary"
                        }`}
                      >
                        {isProd ? (
                          <ArrowUpCircle className="h-3 w-3" />
                        ) : (
                          <Eye className="h-3 w-3" />
                        )}
                        {isProd ? "Production" : "Preview"}
                      </span>
                    </div>

                    {/* Commit Hash & Branch */}
                    <div className="flex items-center gap-2 text-xs text-text-muted min-w-0">
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] text-text-secondary shrink-0">
                        <GitCommitHorizontal className="h-3.5 w-3.5" />
                        {shortHash}
                      </span>
                      <span className="inline-flex items-center gap-1 truncate text-[11px]">
                        <GitBranch className="h-3 w-3 shrink-0" />
                        <span className="truncate">{branch}</span>
                      </span>
                    </div>

                    {/* Timestamp, Owner & Actions */}
                    <div className="flex items-center justify-end gap-2.5">
                      <span className="text-[11px] text-text-muted whitespace-nowrap">
                        {formatRelativeTime(dep.createdAt)}
                      </span>
                      <span
                        title={
                          dep.project?.owner?.email || "Workspace owner"
                        }
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-subtle bg-bg-primary text-[10px] font-semibold text-text-secondary"
                      >
                        {getOwnerInitials(dep.project?.owner)}
                      </span>
                      {dep.url && dep.status === "READY" && (
                        <a
                          href={dep.url}
                          target="_blank"
                          rel="noreferrer"
                          title="Open live deployment"
                          className="rounded-md p-1 text-text-muted transition hover:bg-bg-primary hover:text-text-primary"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                      <Link
                        href={`/projects/${dep.projectId}`}
                        title="Inspect project & build logs"
                        className="rounded-md border border-border-subtle bg-bg-primary px-2 py-1 text-[11px] font-medium text-text-secondary transition hover:text-text-primary"
                      >
                        Inspect
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3 text-emerald-400" />
              Ready
            </span>
            <span className="inline-flex items-center gap-1">
              <Loader2 className="h-3 w-3 text-amber-400" />
              Building (auto-updates via WebSocket)
            </span>
            <span className="inline-flex items-center gap-1">
              <XCircle className="h-3 w-3 text-red-400" />
              Failed
            </span>
          </div>
          <span>
            Showing {filteredDeployments.length} of {deployments.length}{" "}
            deployments
          </span>
        </div>
      </div>
    </ConsoleShell>
  );
}
