"use client";

import { useCallback, useEffect, useState } from "react";
import { Gauge } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { AnalyticsSnippetPanel } from "../analytics/AnalyticsSnippetPanel";

interface SpeedInsightsData {
  range: string;
  sampleCount: number;
  truncated?: boolean;
  metricSamples?: { lcp: number; cls: number; inp: number; fcp: number; ttfb: number };
  scoreNote?: string;
  score: number | null;
  lcpP75: number | null;
  clsP75: number | null;
  inpP75: number | null;
  fcpP75: number | null;
  ttfbP75: number | null;
  routes: Array<{
    path: string;
    samples: number;
    lcpP75: number | null;
    clsP75: number | null;
    inpP75: number | null;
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
  const [error, setError] = useState("");
  void canMutate;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<SpeedInsightsData>(
        `/projects/${projectId}/speed-insights?range=${range}`,
      );
      setData(res.data);
      setError("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load speed insights — the values below are not real data."));
    } finally {
      setLoading(false);
    }
  }, [projectId, range]);

  useEffect(() => {
    load();
  }, [load]);


  const vital = (
    value: number | null | undefined,
    format: (n: number) => string,
  ) => (loading || value === null || value === undefined ? "—" : format(value));
  const samplesNote = (n: number | undefined) =>
    loading || n === undefined ? "" : `${n} sample${n === 1 ? "" : "s"}`;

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

      <div className="grid grid-cols-2 md:grid-cols-6 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">Speed score</p>
          <p className={`font-mono text-xl font-semibold mt-1 ${scoreColor}`}>
            {loading ? "—" : data?.score !== null && data?.score !== undefined ? data.score : "N/A"}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
            {data?.score === null || data?.score === undefined
              ? "Needs LCP + CLS + INP samples"
              : "Composite vs CWV thresholds"}
          </p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">LCP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {vital(data?.lcpP75, (n) => `${Math.round(n)} ms`)}
          </p>
          <p className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5">{samplesNote(data?.metricSamples?.lcp)}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">CLS (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {vital(data?.clsP75, (n) => n.toFixed(3))}
          </p>
          <p className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5">{samplesNote(data?.metricSamples?.cls)}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">INP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {vital(data?.inpP75, (n) => `${Math.round(n)} ms`)}
          </p>
          <p className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5">{samplesNote(data?.metricSamples?.inp)}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">FCP (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {vital(data?.fcpP75, (n) => `${Math.round(n)} ms`)}
          </p>
          <p className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5">{samplesNote(data?.metricSamples?.fcp)}</p>
        </div>
        <div className="p-4">
          <p className="text-xs text-[var(--text-muted)]">TTFB (p75)</p>
          <p className="font-mono text-lg font-semibold text-[var(--text-primary)] mt-1">
            {vital(data?.ttfbP75, (n) => `${Math.round(n)} ms`)}
          </p>
          <p className="font-mono text-[11px] text-[var(--text-muted)] mt-0.5">{samplesNote(data?.metricSamples?.ttfb)}</p>
        </div>
      </div>

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#10B981]" />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Per-Route Web Vitals
            </span>
          </div>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {data?.sampleCount ?? 0} samples
            {data?.truncated ? " (most recent 1,000)" : ""}
          </span>
        </div>
        {!data?.routes || data.routes.length === 0 ? (
          <p className="p-5 text-xs text-[var(--text-muted)]">
            No Core Web Vitals samples in this period, so the metrics above
            show — rather than fake zeros. Install the snippet below (it
            sends both page views and vitals), redeploy, and visit your
            site; samples appear after the page is hidden or closed. INP
            only appears once a visitor interacts with the page.
          </p>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-xs font-mono uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-2.5">Page</th>
                <th className="px-5 py-2.5">Times measured</th>
                <th className="px-5 py-2.5">LCP</th>
                <th className="px-5 py-2.5">CLS</th>
                <th className="px-5 py-2.5">INP</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)] font-mono text-xs">
              {data.routes.map((r) => (
                <tr key={r.path}>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.path}</td>
                  <td className="px-5 py-2.5 text-[var(--text-muted)]">{r.samples}</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.lcpP75 === null ? "—" : `${Math.round(r.lcpP75)} ms`}</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.clsP75 === null ? "—" : r.clsP75.toFixed(3)}</td>
                  <td className="px-5 py-2.5 text-[var(--text-primary)]">{r.inpP75 === null ? "—" : `${Math.round(r.inpP75)} ms`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
      {data?.scoreNote && (
        <p className="text-xs text-[var(--text-muted)]">{data.scoreNote}</p>
      )}
      <AnalyticsSnippetPanel projectId={projectId} />
    </div>
  );
}
