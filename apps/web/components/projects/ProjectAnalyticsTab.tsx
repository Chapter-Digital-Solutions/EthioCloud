"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, Copy, Check, Send } from "lucide-react";
import { api } from "../../lib/api";

interface AnalyticsData {
  range: string;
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
  const [copied, setCopied] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<AnalyticsData>(
        `/projects/${projectId}/analytics?range=${range}`,
      );
      setData(res.data);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [projectId, range]);

  useEffect(() => {
    load();
  }, [load]);

  const sendTestEvent = async () => {
    setSendingTest(true);
    try {
      await api.post(`/projects/${projectId}/analytics/test-event`);
      await load();
    } finally {
      setSendingTest(false);
    }
  };

  const apiBase =
    process.env.NEXT_PUBLIC_API_URL || "http://localhost:3011/api/v1";
  const snippet = `<script>
fetch('${apiBase}/telemetry/pageview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({projectId:'${projectId}',path:location.pathname,referrer:document.referrer})});
</script>`;

  const copySnippet = () => {
    navigator.clipboard?.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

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
                className={`px-3 py-1 font-mono text-[11px] border-b-2 cursor-pointer ${
                  range === r
                    ? "border-[#0EA5E9] text-[var(--text-primary)] font-semibold"
                    : "border-transparent text-[var(--text-muted)]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>
          {canMutate && (
            <button
              type="button"
              disabled={sendingTest}
              onClick={sendTestEvent}
              className="semay-btn-secondary h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3 h-3 text-[#0EA5E9]" />
              {sendingTest ? "Recording..." : "Send test visit"}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">Page views</p>
          <p className="font-mono text-xl font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : (data?.totalPageViews ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">Unique visitors</p>
          <p className="font-mono text-xl font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : (data?.uniqueVisitors ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">Top page</p>
          <p className="font-mono text-sm font-medium text-[var(--text-primary)] mt-2 truncate">
            {loading ? "—" : data?.topPages?.[0]?.path || "No data"}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">Top country</p>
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
              <BarChart3 className="w-3.5 h-3.5 text-[#0EA5E9]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">{box.title}</span>
            </div>
            {box.rows.length === 0 ? (
              <p className="p-4 text-xs text-[var(--text-muted)]">No events in this period.</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {box.rows.map((row) => (
                  <div key={row.label} className="px-4 py-2 flex items-center justify-between text-xs">
                    <span className="font-mono text-[11px] text-[var(--text-primary)] truncate">
                      {row.label}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {row.views}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            Tracking Beacon Snippet
          </span>
          <button
            type="button"
            onClick={copySnippet}
            className="inline-flex items-center gap-1 text-xs text-[#0EA5E9] hover:underline cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
        <pre className="p-3 rounded bg-[var(--bg-canvas)] border border-[var(--border-hairline)] font-mono text-[11px] text-[var(--text-muted)] overflow-x-auto">
          {snippet}
        </pre>
      </div>
    </div>
  );
}
