"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { AnalyticsSnippetPanel } from "../analytics/AnalyticsSnippetPanel";

interface AnalyticsData {
  range: string;
  truncated?: boolean;
  seriesGranularity?: "hour" | "day";
  uniqueVisitorsNote?: string;
  totalPageViews: number;
  uniqueVisitors: number;
  topPages: Array<{ path: string; views: number }>;
  countries: Array<{ country: string; views: number }>;
  referrers: Array<{ referrer: string; views: number }>;
  dailySeries: Array<{ day: string; views: number; visitors: number }>;
}

export function ProjectAnalyticsTab({
  projectId,
  canMutate,
}: {
  projectId: string;
  canMutate: boolean;
}) {
  const [range, setRange] = useState<"24h" | "7d" | "30d">("7d");
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  void canMutate; // snippet copy is read-only; range switching is a read

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<AnalyticsData>(
        `/projects/${projectId}/analytics?range=${range}`,
      );
      setData(res.data);
      setError("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load analytics — the zeros below are not real data."));
    } finally {
      setLoading(false);
    }
  }, [projectId, range]);

  useEffect(() => {
    load();
  }, [load]);



  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Cookie-Free Web Analytics
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            Privacy-first visitor metrics using daily-rotating anonymous hashes (zero cookies or PII).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center border-b border-[var(--border-hairline)]">
            {(["24h", "7d", "30d"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                aria-pressed={range === r}
                className={`px-3 py-2 min-h-10 font-mono text-xs border-b-2 cursor-pointer ${
                  range === r
                    ? "border-[#10B981] text-[var(--text-primary)] font-semibold"
                    : "border-transparent text-[var(--text-muted)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
        </div>
      )}

      {!loading && !error && data && data.totalPageViews === 0 && (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
          No page views recorded in this period. If you have not installed
          the snippet yet, copy it below, paste it before{" "}
          <code className="font-mono">&lt;/body&gt;</code> (or into your root
          layout), redeploy, and visit your site — counts appear here within
          a minute. Visitors with Do-Not-Track / Global Privacy Control and
          known bots are intentionally not counted.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">Page views</p>
          <p className="font-mono text-xl font-semibold text-[var(--text-primary)] mt-1">
            {loading || !data ? "—" : data.totalPageViews.toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">Unique visitors</p>
          <p className="font-mono text-xl font-semibold text-[var(--text-primary)] mt-1">
            {loading || !data ? "—" : data.uniqueVisitors.toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">Top page</p>
          <p className="font-mono text-sm font-medium text-[var(--text-primary)] mt-2 truncate">
            {loading ? "—" : data?.topPages?.[0]?.path || "No data"}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">Top country</p>
          <p className="font-mono text-sm font-medium text-[var(--text-primary)] mt-2">
            {loading ? "—" : data?.countries?.[0]?.country || "No data"}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { title: "Top Pages", rows: data?.topPages?.map((p) => ({ label: p.path, views: p.views })) || [] },
          { title: "Countries", rows: data?.countries?.map((c) => ({ label: c.country, views: c.views })) || [] },
          { title: "Referrers", rows: data?.referrers?.map((r) => ({ label: r.referrer, views: r.views })) || [] },
        ].map((box) => (
          <div
            key={box.title}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden"
          >
            <div className="px-4 py-2.5 border-b border-[var(--border-hairline)] flex items-center gap-2">
              <BarChart3 className="w-3.5 h-3.5 text-[#10B981]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">{box.title}</span>
            </div>
            {box.rows.length === 0 ? (
              <p className="p-4 text-xs text-[var(--text-muted)]">No events in this period.</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {box.rows.map((row) => (
                  <div key={row.label} className="px-4 py-2 flex items-center justify-between text-xs">
                    <span className="font-mono text-xs text-[var(--text-primary)] truncate">
                      {row.label}
                    </span>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      {row.views}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {data && data.dailySeries.length > 0 && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {data.seriesGranularity === "hour" ? "Hourly" : "Daily"} page views ({range}, UTC)
          </span>
          <div className="flex items-end gap-1 h-20" role="img" aria-label={`Page views: ${data.dailySeries.map((d) => `${d.day} ${d.views}`).join(", ")}`}>
            {data.dailySeries.map((d) => {
              const max = Math.max(1, ...data.dailySeries.map((x) => x.views));
              return (
                <div key={d.day} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">{d.views}</span>
                  <div
                    className="w-full bg-[#10B981]/70 rounded-t"
                    style={{ height: `${Math.max(2, (d.views / max) * 48)}px` }}
                    title={`${d.day}: ${d.views} views, ${d.visitors} visitors`}
                  />
                  <span className="font-mono text-[11px] text-[var(--text-muted)] truncate w-full text-center">{d.day}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {data && (
        <p className="text-xs text-[var(--text-muted)]">
          {data.uniqueVisitorsNote ||
            "Unique visitors use daily-rotating hashes."}{" "}
          Anyone who knows this project&apos;s id can submit events for it,
          so treat counts as directional, not billing-grade.
          {data.truncated &&
            " This range hit the 50,000-event read cap, so totals cover only the most recent events."}
        </p>
      )}

      <AnalyticsSnippetPanel projectId={projectId} />
    </div>
  );
}
