"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { CheckCircle2, Clock, GitMerge, RotateCw, XCircle } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";

interface PipelineStep {
  name: string;
  status: string;
  durationMs: number;
}

interface PipelineRun {
  id: string;
  name: string;
  status: string;
  steps: PipelineStep[];
  createdAt: string;
}

export default function DurablePipelinesPage() {
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [name, setName] = useState("");
  const [simulateFail, setSimulateFail] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get<PipelineRun[]>("/platform/pipelines");
      setRuns(Array.isArray(res.data) ? res.data : []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load durable pipelines."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/platform/pipelines", {
        name: name.trim(),
        simulateFailStep3: simulateFail,
      });
      setName("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to run pipeline."));
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.post(`/platform/pipelines/${id}/retry`);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to retry pipeline."));
    } finally {
      setBusy(false);
    }
  };

  const statusClass = (status: string) => {
    if (status === "SUCCEEDED") return "bg-emerald-500/15 text-emerald-400";
    if (status === "FAILED") return "bg-red-500/15 text-red-400";
    return "bg-sky-500/15 text-sky-400";
  };

  return (
    <ConsoleShell breadcrumb="Durable Pipelines">
      <PageContainer>
        <PageHeader
          title="Durable Pipelines"
          description="Multi-step durable background jobs with automatic step checkpointing and selective retry. Step 3 sends the result email to your account email."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center gap-3"
        >
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Generate Invoice PDF -> Email"
            className="flex-1 min-w-[220px] h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          />
          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={simulateFail}
              onChange={(e) => setSimulateFail(e.target.checked)}
            />
            <span>Simulate Step 3 failure</span>
          </label>
          <button
            type="submit"
            disabled={busy}
            className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
          >
            {busy ? "Running…" : "Run Pipeline"}
          </button>
        </form>

        <div className="space-y-4">
          {runs.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)]">
              <GitMerge className="w-6 h-6 mx-auto mb-2" />
              No durable pipelines executed yet.
            </div>
          ) : (
            runs.map((r) => (
              <div
                key={r.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-[var(--text-primary)]">
                    {r.name}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${statusClass(r.status)}`}
                    >
                      {r.status}
                    </span>
                    {r.status === "FAILED" && (
                      <button
                        type="button"
                        onClick={() => handleRetry(r.id)}
                        disabled={busy}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded semay-btn-primary text-[11px] font-semibold disabled:opacity-50"
                      >
                        <RotateCw className="w-3 h-3" />
                        <span>Retry Failed Step</span>
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(Array.isArray(r.steps) ? r.steps : []).map((st, idx) => (
                    <div
                      key={idx}
                      className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs flex items-center justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate">{st.name}</p>
                        <p className="text-[10px] text-[var(--text-muted)]">
                          {st.status}
                          {st.status === "SUCCEEDED" ? ` · ${st.durationMs} ms` : ""}
                        </p>
                      </div>
                      {st.status === "SUCCEEDED" ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : st.status === "FAILED" ? (
                        <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
