"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, MinusCircle, Play, XCircle } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import Link from "next/link";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

function formatDuration(ms: number) {
  if (!ms) return "0s";
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
}

interface CheckRun {
  id: string;
  projectName: string;
  branch: string;
  checkType: string;
  status: string;
  durationMs: number;
  summary: string;
  createdAt: string;
}

export default function QualityChecksPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [runs, setRuns] = useState<CheckRun[]>([]);
  const [projectId, setProjectId] = useState("");
  const [checkType, setCheckType] = useState("TYPECHECK");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "oldest" | "duration">("newest");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get("/platform/checks");
      const list = res.data?.projects || [];
      setProjects(list);
      setRuns(res.data?.runs || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
      setError("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load check history."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRun = async () => {
    if (!projectId) return;
    setRunning(true);
    setError("");
    try {
      await api.post("/platform/checks/run", { projectId, checkType });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "The check could not run."));
    } finally {
      setRunning(false);
    }
  };

  const visibleRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = runs.filter(
      (r) =>
        (statusFilter === "ALL" || r.status === statusFilter) &&
        (!q ||
          `${r.projectName} ${r.branch} ${r.checkType} ${r.summary}`
            .toLowerCase()
            .includes(q)),
    );
    return [...rows].sort((a, b) =>
      sort === "duration"
        ? b.durationMs - a.durationMs
        : sort === "oldest"
          ? +new Date(a.createdAt) - +new Date(b.createdAt)
          : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [runs, search, statusFilter, sort]);

  return (
    <ConsoleShell breadcrumb="Quality Checks">
      <PageContainer>
        <PageHeader
          title="Quality Checks"
          description="Check your code for errors before you deploy: Semay runs your type checks, lint and tests in a safe, separate container. First step: pick a project and run a check. Your secret settings are never shared with the check."
          action={
            canMutate ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Project to check"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  className="min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Check type"
                  value={checkType}
                  onChange={(e) => setCheckType(e.target.value)}
                  className="min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                >
                  <option value="TYPECHECK">TypeScript Check</option>
                  <option value="LINT">ESLint Audit</option>
                  <option value="UNIT_TESTS">Unit Test Suite</option>
                </select>
                <button
                  type="button"
                  disabled={running || !projectId}
                  onClick={handleRun}
                  className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{running ? "Running..." : "Run Check"}</span>
                </button>
              </div>
            ) : undefined
          }
        />

        {error && (
          <div className="mb-3 flex items-center gap-2 rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-2.5 text-xs text-[#EF4444]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">
              Retry
            </button>
          </div>
        )}

        {!loading && projects.length === 0 && !error && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">No projects yet. Create a project first, then run checks on its code here.</p>
            {canMutate && (
              <Link href="/new" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold">
                New project
              </Link>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search runs by project, branch or summary…"
            aria-label="Search check runs"
            className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All statuses</option>
            <option value="PASSED">Passed</option>
            <option value="FAILED">Failed</option>
            <option value="SKIPPED">Skipped</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort check runs"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="duration">Longest duration</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
          >
            Refresh
          </button>
          {!canMutate && (
            <span className="text-xs text-[var(--text-muted)]">
              Read-only viewer: runs are visible, running a check needs an Owner or Developer.
            </span>
          )}
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <div className="p-6 space-y-3" aria-label="Loading check history">
              <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
              <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
            </div>
          ) : visibleRuns.length === 0 ? (
            <p className="p-8 text-center text-sm text-[var(--text-muted)]">
              {error && runs.length === 0
                ? "Check history unavailable — this does not mean no checks ran. Use Retry above."
                : runs.length > 0
                  ? "No runs match the current search or filter."
                  : projects.length === 0
                    ? "No quality check runs yet."
                    : canMutate
                      ? "No checks yet. Pick a project above and run your first check."
                      : "No checks yet. An Owner or Developer can run the first one."}
            </p>
          ) : (
            visibleRuns.map((r) => (
              <div
                key={r.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    {r.status === "PASSED" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : r.status === "SKIPPED" ? (
                      <MinusCircle className="w-4 h-4 text-amber-400" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400" />
                    )}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.projectName}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-secondary)]">
                      {r.checkType}
                    </span>
                    <span className="text-[var(--text-muted)]">{r.branch}</span>
                  </div>
                  <p className="text-[var(--text-muted)] whitespace-pre-line break-words">
                    {r.summary}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[var(--text-muted)] shrink-0 font-mono">
                  <span>{formatDuration(r.durationMs)}</span>
                  <span>{formatRelativeTime(r.createdAt)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
