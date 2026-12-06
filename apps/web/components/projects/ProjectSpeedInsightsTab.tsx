"use client";

import { useCallback, useEffect, useState } from "react";
import { Gauge, Send } from "lucide-react";
import { api } from "../../lib/api";

interface SpeedInsightsData {
  range: string;
  sampleCount: number;
  score: number | null;
  lcpP75: number;
  clsP75: number;
  inpP75: number;
  fcpP75: number;
  ttfbP75: number;
  routes: Array<{
    path: string;
    samples: number;
    lcpP75: number;
    clsP75: number;
    inpP75: number;
  }>;
}

export function ProjectSpeedInsightsTab({
  projectId,
  canMutate,
}: {
  projectId: string;
  canMutate: boolean;
}) {
  const [range, setRange] = useState<"24h" | "7d" | "30d">("7d");
  const [data, setData] = useState<SpeedInsightsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<SpeedInsightsData>(
        `/projects/${projectId}/speed-insights?range=${range}`,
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

  const sendSample = async () => {
    setSending(true);
    try {
      await api.post(`/projects/${projectId}/analytics/test-event`);
      await load();
    } finally {
      setSending(false);
    }
  };

  const scoreColor =
    data?.score === null || data?.score === undefined
      ? "text-[var(--text-muted)]"
      : data.score >= 90
        ? "text-[#10B981]"
        : data.score >= 70
          ? "text-amber-400"
          : "text-rose-400";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Speed Insights (Real-User Core Web Vitals)
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            75th-percentile LCP, CLS, INP, FCP, and TTFB measured from visitors&apos; browsers.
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
              disabled={sending}
              onClick={sendSample}
              className="semay-btn-secondary h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3 h-3 text-[#0EA5E9]" />
              {sending ? "Recording..." : "Send sample"}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-6 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">RES Score</p>
          <p className={`font-mono text-xl font-semibold mt-1 ${scoreColor}`}>
            {loading ? "—" : data?.score !== null && data?.score !== undefined ? data.score : "N/A"}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">LCP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : `${Math.round(data?.lcpP75 ?? 0)} ms`}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">CLS (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : (data?.clsP75 ?? 0).toFixed(3)}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">INP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : `${Math.round(data?.inpP75 ?? 0)} ms`}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">FCP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : `${Math.round(data?.fcpP75 ?? 0)} ms`}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] text-[var(--text-muted)]">TTFB (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {loading ? "—" : `${Math.round(data?.ttfbP75 ?? 0)} ms`}
          </p>
        </div>
      </div>

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#0EA5E9]" />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Per-Route Web Vitals
            </span>
          </div>
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {data?.sampleCount ?? 0} samples
          </span>
        </div>
        {!data?.routes || data.routes.length === 0 ? (
          <p className="p-5 text-xs text-[var(--text-muted)]">
            No Core Web Vitals samples yet. POST metrics to <code className="font-mono">/api/v1/telemetry/vitals</code> or click &ldquo;Send sample&rdquo;.
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[10px] font-mono uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-2.5">Route</th>
                <th className="px-5 py-2.5">Samples</th>
                <th className="px-5 py-2.5">LCP</th>
                <th className="px-5 py-2.5">CLS</th>
                <th className="px-5 py-2.5">INP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] font-mono text-[11px]">
              {data.routes.map((r) => (
                <tr key={r.path}>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.path}</td>
                  <td className="px-5 py-2.5 text-[var(--text-muted)]">{r.samples}</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{Math.round(r.lcpP75)} ms</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.clsP75.toFixed(3)}</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{Math.round(r.inpP75)} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
