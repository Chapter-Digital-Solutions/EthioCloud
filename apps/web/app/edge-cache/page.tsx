"use client";

import { useEffect, useState } from "react";
import { Globe, RefreshCw } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface EdgeCacheStats {
  hitRatioPercent: number;
  cacheHits: number;
  cacheMisses: number;
  note?: string;
  regions: Array<{
    code: string;
    city: string;
    latencyMs: number;
    sharePercent: number;
  }>;
}

export default function EdgeCachePage() {
  const { canMutate } = useOrgRole();
  const [stats, setStats] = useState<EdgeCacheStats | null>(null);
  const [purging, setPurging] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get<EdgeCacheStats>("/platform/edge-cache")
      .then((res) => setStats(res.data))
      .catch((err: unknown) => {
        setError(getApiErrorMessage(err, "Failed to load edge cache metrics."));
      });
  }, []);

  const handlePurge = async () => {
    setPurging(true);
    setMsg("");
    setError("");
    try {
      const res = await api.post("/platform/edge-cache/purge");
      setMsg(`Global edge cache purged at ${new Date(res.data.purgedAt).toLocaleTimeString()}.`);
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
          description="Global static asset caching, regional edge latency, and instant cache invalidation."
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Cache Hit Ratio</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-400">
              {stats?.hitRatioPercent ?? 0}%
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <p className="text-xs text-[var(--text-muted)]">Edge Cache Hits</p>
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
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-[#0EA5E9]" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Regional Edge Nodes
            </h2>
          </div>
          <div className="divide-y divide-[var(--border-hairline)]">
            {(stats?.regions || []).map((r) => (
              <div
                key={r.code}
                className="flex items-center justify-between py-2.5 text-xs"
              >
                <span className="font-medium text-[var(--text-primary)]">
                  {r.city} ({r.code})
                </span>
                <span className="font-mono text-[var(--text-muted)]">
                  {r.latencyMs}ms · {r.sharePercent}% traffic
                </span>
              </div>
            ))}
          </div>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
