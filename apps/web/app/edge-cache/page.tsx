"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Globe, Loader2, RefreshCw } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface ProjectCacheStats {
  projectId: string;
  projectName: string;
  hits: number;
  misses: number;
  hitRatioPercent: number;
  entries: number;
  cachedBytes: number;
}

interface EdgeCacheStats {
  statsSince?: string;
  maxTtlSeconds?: number;
  cacheHits: number;
  cacheMisses: number;
  hitRatioPercent: number;
  entries: number;
  cachedBytes: number;
  bytesServed: number;
  projects: ProjectCacheStats[];
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function EdgeCachePage() {
  const { canMutate } = useOrgRole();
  const [stats, setStats] = useState<EdgeCacheStats | null>(null);
  const [purging, setPurging] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [purgePath, setPurgePath] = useState("");
  const [purgingProject, setPurgingProject] = useState("");
  const [sort, setSort] = useState<"hits" | "ratio" | "bytes" | "name">("hits");

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setError("");
      const res = await api.get<EdgeCacheStats>("/platform/edge-cache");
      setStats(res.data);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load edge cache metrics."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePurge = async () => {
    if (
      !window.confirm(
        "Clear every saved file copy for this workspace? Visitors will get fresh files from your apps on their next visit.",
      )
    )
      return;
    setPurging(true);
    setMsg("");
    setError("");
    try {
      const res = await api.post("/platform/edge-cache/purge");
      setMsg(
        `Purged ${res.data.entriesPurged ?? 0} cached file(s) at ${new Date(
          res.data.purgedAt,
        ).toLocaleTimeString()}.`,
      );
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to purge edge cache."));
    } finally {
      setPurging(false);
    }
  };

  const handleProjectPurge = async (projectId: string, projectName: string) => {
    const prefix = purgePath.trim();
    if (
      !window.confirm(
        prefix
          ? `Purge cached files for ${projectName} under ${prefix}?`
          : `Purge every cached file for ${projectName}?`,
      )
    )
      return;
    setPurgingProject(projectId);
    setMsg("");
    setError("");
    try {
      const res = await api.post(`/projects/${projectId}/edge-cache/purge`, {
        ...(prefix ? { path: prefix } : {}),
      });
      setMsg(
        `Purged ${res.data.entriesPurged ?? 0} cached file(s) for ${projectName}${prefix ? ` under ${prefix}` : ""}.`,
      );
      await load();
    } catch (err: unknown) {
      setError(
        getApiErrorMessage(err, "Failed to purge this project's cache."),
      );
    } finally {
      setPurgingProject("");
    }
  };

  const visibleProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = (stats?.projects || []).filter(
      (pr) => !q || pr.projectName.toLowerCase().includes(q),
    );
    return [...rows].sort((a, b) =>
      sort === "ratio"
        ? b.hitRatioPercent - a.hitRatioPercent
        : sort === "bytes"
          ? b.cachedBytes - a.cachedBytes
          : sort === "name"
            ? a.projectName.localeCompare(b.projectName)
            : b.hits - a.hits,
    );
  }, [stats?.projects, search, sort]);
  const statValue = (v: number | undefined, suffix = "") =>
    loading || !stats ? "—" : `${v ?? 0}${suffix}`;

  return (
    <ConsoleShell breadcrumb="Edge Cache">
      <PageContainer>
        <PageHeader
          title="Edge cache — faster file delivery"
          description="Semay keeps ready copies of your app files (JavaScript, CSS, images, fonts) so visitors load them faster. First step: just deploy — this works on its own. Clear the copies below only if visitors see an old version."
          action={
            canMutate ? (
              <button
                type="button"
                disabled={purging}
                onClick={handlePurge}
                className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${purging ? "animate-spin" : ""}`}
                />
                <span>{purging ? "Purging..." : "Purge My Cache"}</span>
              </button>
            ) : undefined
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

        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only viewer: cache stats are visible, purging needs an Owner or
            Developer.
          </p>
        )}

        {msg && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
            {msg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cache Hit Ratio</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-400">
              {statValue(stats?.hitRatioPercent, "%")}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cache Hits</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {statValue(stats?.cacheHits)}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">
              Origin Requests (misses)
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {statValue(stats?.cacheMisses)}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cached Files</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {statValue(stats?.entries)}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {stats
                ? `${formatBytes(stats.cachedBytes)} stored`
                : "Stored size unavailable"}
            </p>
          </div>
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Saved file copies by project
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 min-h-10 px-2 text-xs font-semibold text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
            >
              {refreshing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search projects…"
              aria-label="Search projects"
              className="h-9 min-w-[180px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
            />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              aria-label="Sort projects"
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="hits">Most hits</option>
              <option value="ratio">Best hit ratio</option>
              <option value="bytes">Largest cache</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          {loading ? (
            <div
              className="space-y-2 py-2"
              aria-label="Loading cache by project"
            >
              <div className="h-8 rounded bg-[var(--bg-elevated)] animate-pulse" />
              <div className="h-8 rounded bg-[var(--bg-elevated)] animate-pulse" />
            </div>
          ) : visibleProjects.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-sm text-[var(--text-muted)]">
                {error && !stats
                  ? "Cache stats unavailable — this does not mean the cache is empty. Use Retry above."
                  : (stats?.projects || []).length > 0
                    ? "No projects match your search."
                    : "No projects yet. Create and deploy a project first — its files will be copied here automatically."}
              </p>
              {canMutate && (
                <Link
                  href="/new"
                  className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold"
                >
                  New project
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {visibleProjects.map((p) => (
                <div
                  key={p.projectId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {p.projectName}
                  </span>
                  <span className="flex flex-wrap items-center gap-3">
                    <span className="font-mono text-[var(--text-muted)]">
                      {p.hits} hits · {p.misses} misses · {p.hitRatioPercent}%
                      hit ratio · {p.entries} cached file(s) (
                      {formatBytes(p.cachedBytes)})
                    </span>
                    {canMutate && (
                      <button
                        type="button"
                        disabled={purgingProject === p.projectId}
                        onClick={() =>
                          void handleProjectPurge(p.projectId, p.projectName)
                        }
                        className="min-h-10 px-2 text-xs font-semibold text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                      >
                        {purgingProject === p.projectId
                          ? "Purging…"
                          : "Purge project"}
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
          {canMutate && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={purgePath}
                onChange={(e) => setPurgePath(e.target.value)}
                placeholder="Optional path prefix for project purge, e.g. /assets/"
                aria-label="Path prefix for project cache purge"
                spellCheck={false}
                className="h-9 min-w-[260px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 font-mono text-xs text-[var(--text-primary)]"
              />
              {purgePath && (
                <button
                  type="button"
                  onClick={() => setPurgePath("")}
                  className="min-h-9 px-2 text-xs text-[#10B981] underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          )}
          <p className="text-xs text-[var(--text-muted)]">
            Counts are real requests through the cache proxy
            {stats?.statsSince
              ? ` since the API started (${new Date(stats.statsSince).toLocaleString()}); counters reset on restart`
              : " since the API started"}
            . A miss is any read forwarded to your app, including HTML and
            personalised responses that are never stored — so the hit ratio is
            hits ÷ all reads, not just cacheable files. Only successful static
            files (JS/CSS/images/fonts) without cookies or auth are stored,
            honouring your app&apos;s Cache-Control up to a{" "}
            {stats?.maxTtlSeconds
              ? `${Math.round(stats.maxTtlSeconds / 60)}-minute`
              : "60-minute"}{" "}
            cap.{" "}
            {stats
              ? `${formatBytes(stats.bytesServed)} served through the proxy. `
              : ""}
            Requests for single-instance apps go through the cache proxy;
            multi-instance apps still use direct load balancing.
          </p>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
