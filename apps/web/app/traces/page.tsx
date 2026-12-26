"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, Plus } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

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
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [traces, setTraces] = useState<TraceItem[]>([]);
  const [projectId, setProjectId] = useState("");
  const [path, setPath] = useState("/");
  const [sampling, setSampling] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/traces");
      const list = res.data?.projects || [];
      setProjects(list);
      setTraces(res.data?.traces || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load request traces."));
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

  return (
    <ConsoleShell breadcrumb="Request Traces">
      <PageContainer>
        <PageHeader
          title="Request Traces"
          description="Real timings of a live request to your running app: connect, app response, and body read."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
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
                className="h-9 w-56 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={sampling || !projectId}
                onClick={handleSample}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{sampling ? "Capturing..." : "Capture Trace"}</span>
              </button>
            </div>
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <div className="space-y-4">
          {traces.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)]">
              <Activity className="w-6 h-6 mx-auto mb-2" />
              No request traces captured yet.
            </div>
          ) : (
            traces.map((t) => (
              <div
                key={t.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-mono">
                    <span className={`px-2 py-0.5 rounded ${statusTone(t.statusCode)}`}>
                      {t.method} {t.statusCode}
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {t.path}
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
                    const leftPct = Math.min(95, (sp.offsetMs / Math.max(1, t.totalMs)) * 100);
                    const widthPct = Math.max(4, (sp.durationMs / Math.max(1, t.totalMs)) * 100);
                    return (
                      <div key={i} className="grid grid-cols-[180px_1fr_65px] items-center gap-3 text-[11px]">
                        <span className="truncate text-[var(--text-secondary)]">
                          {sp.name}
                        </span>
                        <div className="h-2.5 rounded bg-[var(--bg-canvas)] relative overflow-hidden">
                          <div
                            className="h-full rounded bg-[#0EA5E9] absolute top-0"
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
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
