"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Loader2, Plus } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";
import { maskPathQuery } from "../../components/log-drains/log-mask";

interface TraceSpan {
  name: string;
  durationMs: number;
  offsetMs: number;
}

interface TraceItem {
  id: string;
  projectName: string;
  traceId: string;
  method: string;
  path: string;
  statusCode: number;
  totalMs: number;
  spans: TraceSpan[];
  createdAt: string;
}

function statusTone(code: number) {
  if (code >= 500) return "bg-rose-500/15 text-rose-400";
  if (code >= 400) return "bg-amber-500/15 text-amber-400";
  if (code >= 300) return "bg-sky-500/15 text-sky-400";
  return "bg-emerald-500/15 text-emerald-400";
}

export default function RequestTracesPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [traces, setTraces] = useState<TraceItem[]>([]);
  const [projectId, setProjectId] = useState("");
  const [path, setPath] = useState("/");
  const [sampling, setSampling] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "slowest" | "fastest">("newest");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError("");
      const res = await api.get("/platform/traces");
      const list = res.data?.projects || [];
      setProjects(list);
      setTraces(res.data?.traces || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load request traces."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSample = async () => {
    if (!projectId) return;
    setSampling(true);
    setError("");
    try {
      const target = path.trim() || "/";
      await api.post("/platform/traces/sample", {
        projectId,
        path: target.startsWith("/") ? target : `/${target}`,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to capture trace."));
    } finally {
      setSampling(false);
    }
  };

  const visibleTraces = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = traces.filter(
      (t) =>
        (statusFilter === "ALL" ||
          (statusFilter === "2xx" && t.statusCode < 300) ||
          (statusFilter === "4xx" &&
            t.statusCode >= 400 &&
            t.statusCode < 500) ||
          (statusFilter === "5xx" && t.statusCode >= 500)) &&
        (!q ||
          `${t.projectName} ${t.path} ${t.traceId} ${t.method}`
            .toLowerCase()
            .includes(q)),
    );
    return [...rows].sort((a, b) =>
      sort === "slowest"
        ? b.totalMs - a.totalMs
        : sort === "fastest"
          ? a.totalMs - b.totalMs
          : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [traces, search, statusFilter, sort]);

  return (
    <ConsoleShell breadcrumb="Request Traces">
      <PageContainer>
        <PageHeader
          title="Request Traces"
          description="Manual probe timings: Semay sends one real GET/HEAD directly to your running container (bypassing your domain, TLS and the edge cache) and records connect, app response, and body-read time. This is not continuous tracing of visitor traffic."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              >
                {projects.length === 0 && <option value="">No projects</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                aria-label="Path to test"
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/"
                spellCheck={false}
                className="min-h-10 w-full sm:w-56 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={sampling || !projectId || !canMutate}
                title={
                  canMutate
                    ? undefined
                    : "Read-only viewers cannot capture traces"
                }
                onClick={handleSample}
                className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{sampling ? "Capturing..." : "Capture Trace"}</span>
              </button>
            </div>
          }
        />

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void load()}
              className="underline font-semibold cursor-pointer min-h-10 px-2"
            >
              Retry
            </button>
          </div>
        )}
        <p className="text-xs text-[var(--text-muted)]">
          Traces are captured only when someone clicks Capture Trace, are kept
          until deleted with the project, and store the path you typed — do not
          paste URLs containing tokens or secrets. Query values are masked in
          this view.
        </p>
        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only viewer: you can inspect traces, but capturing one needs an
            Owner or Developer.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search traces by project, path or trace id…"
            aria-label="Search traces"
            className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status class"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All statuses</option>
            <option value="2xx">2xx / 3xx</option>
            <option value="4xx">4xx</option>
            <option value="5xx">5xx</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort traces"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="newest">Newest first</option>
            <option value="slowest">Slowest first</option>
            <option value="fastest">Fastest first</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
          >
            Refresh
          </button>
        </div>

        {traces.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-x divide-[var(--border-hairline)] text-xs">
            {(() => {
              const sorted = [...traces]
                .map((t) => t.totalMs)
                .sort((a, b) => a - b);
              const pct = (q: number) =>
                sorted[
                  Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)
                ] ?? 0;
              const errors = traces.filter((t) => t.statusCode >= 500).length;
              return [
                ["Captured probes", String(traces.length)],
                ["Median total", `${pct(0.5)}ms`],
                ["p95 total", `${pct(0.95)}ms`],
                ["5xx probes", `${errors} of ${traces.length}`],
              ].map(([label, value]) => (
                <div key={label} className="p-4">
                  <p className="text-[var(--text-muted)]">{label}</p>
                  <p className="mt-1 font-mono text-lg font-semibold text-[var(--text-primary)]">
                    {value}
                  </p>
                </div>
              ));
            })()}
          </div>
        )}

        <div className="space-y-4">
          {loading ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading traces…
            </div>
          ) : visibleTraces.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)] space-y-3">
              <Activity className="w-6 h-6 mx-auto" />
              <p>
                {error && traces.length === 0
                  ? "Traces unavailable — this does not mean none were captured. Use Retry above."
                  : traces.length > 0
                    ? "No traces match the current search or filter."
                    : projects.length === 0
                      ? "No projects yet — traces measure a live request to a running app."
                      : "No request traces captured yet. Capture one above."}
              </p>
              {projects.length === 0 && canMutate && (
                <Link
                  href="/new"
                  className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold"
                >
                  New project
                </Link>
              )}
            </div>
          ) : (
            visibleTraces.map((t) => (
              <div
                key={t.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-mono">
                    <span
                      className={`px-2 py-0.5 rounded ${statusTone(t.statusCode)}`}
                    >
                      {t.method} {t.statusCode}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {maskPathQuery(t.path)}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      · {t.projectName} · {t.traceId}
                    </span>
                  </div>
                  <div className="font-mono text-[var(--text-primary)]">
                    Total: {t.totalMs}ms · {formatRelativeTime(t.createdAt)}
                  </div>
                </div>

                <div className="space-y-2">
                  {(Array.isArray(t.spans) ? t.spans : []).map((sp, i) => {
                    const leftPct = Math.min(
                      95,
                      (sp.offsetMs / Math.max(1, t.totalMs)) * 100,
                    );
                    const widthPct = Math.max(
                      4,
                      (sp.durationMs / Math.max(1, t.totalMs)) * 100,
                    );
                    return (
                      <div
                        key={i}
                        className="grid grid-cols-[minmax(0,1fr)_64px] sm:grid-cols-[180px_1fr_65px] items-center gap-3 text-xs"
                      >
                        <span className="truncate text-[var(--text-secondary)]">
                          {sp.name}
                        </span>
                        <div className="h-2.5 rounded bg-[var(--bg-canvas)] relative overflow-hidden col-span-2 order-3 sm:col-span-1 sm:order-none">
                          <div
                            className="h-full rounded bg-[#10B981] absolute top-0"
                            style={{
                              left: `${leftPct}%`,
                              width: `${widthPct}%`,
                            }}
                          />
                        </div>
                        <span className="text-right font-mono text-[var(--text-muted)]">
                          {sp.durationMs}ms
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
