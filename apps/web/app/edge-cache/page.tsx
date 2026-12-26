"use client";

import { useCallback, useEffect, useState } from "react";
import { Globe, RefreshCw } from "lucide-react";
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

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get<EdgeCacheStats>("/platform/edge-cache");
      setStats(res.data);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load edge cache metrics."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handlePurge = async () => {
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

  return (
    <ConsoleShell breadcrumb="Edge Cache">
      <PageContainer>
        <PageHeader
          title="Edge Cache & Delivery"
          description="Static files (JavaScript, CSS, images and fonts) from your running apps are cached at the edge. Repeat requests are served from cache until the file expires or you purge it."
          action={
            canMutate ? (
              <button
                type="button"
                disabled={purging}
                onClick={handlePurge}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${purging ? "animate-spin" : ""}`} />
                <span>{purging ? "Purging..." : "Purge Cache"}</span>
              </button>
            ) : undefined
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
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
              {stats?.hitRatioPercent ?? 0}%
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cache Hits</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {stats?.cacheHits ?? 0}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Origin Misses</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {stats?.cacheMisses ?? 0}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cached Files</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-[var(--text-primary)]">
              {stats?.entries ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
              {formatBytes(stats?.cachedBytes ?? 0)} stored
            </p>
          </div>
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Cache by Project
              </h2>
            </div>
            <button
              type="button"
              onClick={() => void load()}
              className="text-xs text-[#0EA5E9] hover:underline"
            >
              Refresh
            </button>
          </div>
          {(stats?.projects || []).length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-muted)]">
              No projects in this workspace yet.
            </p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {(stats?.projects || []).map((p) => (
                <div
                  key={p.projectId}
                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {p.projectName}
                  </span>
                  <span className="font-mono text-[var(--text-muted)]">
                    {p.hits} hits · {p.misses} misses · {p.hitRatioPercent}% hit
                    ratio · {p.entries} cached file(s) ({formatBytes(p.cachedBytes)})
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="text-[11px] text-[var(--text-muted)]">
            Counts are real requests served by the edge cache since the API
            started. Requests for single-instance apps go through the cache
            proxy. Multi-instance apps still use direct load balancing.
          </p>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
