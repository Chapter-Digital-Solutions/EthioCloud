"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, BellRing, CheckCircle2, RefreshCw } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";

interface ProjectAlert {
  severity: "critical" | "warning" | "info";
  kind: string;
  title: string;
  detail: string;
  evidence: string;
}

interface AlertsPayload {
  projectName: string;
  checkedAt: string;
  delivery: string;
  alerts: ProjectAlert[];
}

const tone: Record<ProjectAlert["severity"], string> = {
  critical: "border-rose-500/35 bg-rose-500/10 text-rose-300",
  warning: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  info: "border-sky-500/35 bg-sky-500/10 text-sky-300",
};

/**
 * On-demand project alerts derived from deployments, captured traces,
 * container metrics and web vitals. Honest scope: computed when opened,
 * no email/webhook paging yet (the API says so too).
 */
export function ProjectAlertsPanel({ projectId }: { projectId: string }) {
  const [data, setData] = useState<AlertsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<AlertsPayload>(`/projects/${projectId}/alerts`);
      setData(res.data);
      setError("");
    } catch (err) {
      setError(
        getApiErrorMessage(err, "Could not check alerts for this project."),
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BellRing className="w-4 h-4 text-[#10B981]" />
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Alerts{data ? ` — ${data.projectName}` : ""}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 min-h-10 px-2 text-xs font-semibold text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Re-check
        </button>
      </div>

      {error ? (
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
      ) : loading && !data ? (
        <div
          className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse"
          aria-label="Checking alerts"
        />
      ) : data && data.alerts.length === 0 ? (
        <p className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <CheckCircle2 className="w-4 h-4 text-[#10B981]" />
          No problems found in the last 24 hours of deployments, speed checks, measurements and
          vitals.
        </p>
      ) : (
        <div className="space-y-2">
          {(data?.alerts || []).map((alert) => (
            <div
              key={alert.kind}
              className={`rounded-md border px-4 py-3 text-xs ${tone[alert.severity]}`}
            >
              <p className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                {alert.title}
              </p>
              <p className="mt-1 opacity-90">{alert.detail}</p>
              <p className="mt-1 font-mono opacity-70">
                Evidence: {alert.evidence}
              </p>
            </div>
          ))}
        </div>
      )}
      <p className="text-xs text-[var(--text-muted)]">
        {data?.delivery ||
          "Alerts are computed when this page is opened; no email/webhook paging is wired yet."}
        {data
          ? ` Checked ${new Date(data.checkedAt).toLocaleTimeString()}.`
          : ""}
      </p>
    </section>
  );
}
