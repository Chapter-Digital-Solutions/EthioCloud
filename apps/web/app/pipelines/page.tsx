"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  GitMerge,
  Loader2,
  Plus,
  RotateCw,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface PipelineStep {
  key: string;
  name: string;
  status: string;
  durationMs: number;
  error?: string;
}

interface PipelineRun {
  id: string;
  name: string;
  status: string;
  steps: PipelineStep[];
  log?: string;
  createdAt: string;
}

const STEP_CATALOG: Array<{ key: string; name: string; hint: string }> = [
  {
    key: "prepare",
    name: "Prepare Payload",
    hint: "Writes payload.json with the run name and the recipient.",
  },
  {
    key: "checkpoint",
    name: "Write Checkpoint",
    hint: "Saves how far the run got in checkpoint.json.",
  },
  {
    key: "result",
    name: "Save Result File",
    hint: "Writes result.json with the status of every step.",
  },
  {
    key: "notify",
    name: "Deliver Notification",
    hint: "Sends the result email to your account email.",
  },
];

const DEFAULT_STEPS = ["prepare", "checkpoint", "notify"];
const ACTIVE_STATUSES = ["QUEUED", "RUNNING", "RETRYING"];

export default function DurablePipelinesPage() {
  const { canMutate } = useOrgRole();
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [name, setName] = useState("");
  const [steps, setSteps] = useState<string[]>(DEFAULT_STEPS);
  const [simulateFail, setSimulateFail] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openLogs, setOpenLogs] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const res = await api.get<PipelineRun[]>("/platform/pipelines");
      setRuns(Array.isArray(res.data) ? res.data : []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load durable pipelines."));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      void load();
    }, 2500);
    return () => clearInterval(timer);
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy || steps.length === 0) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/platform/pipelines", {
        name: name.trim(),
        steps,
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

  const handleDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.delete(`/platform/pipelines/${id}`);
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to delete pipeline."));
    } finally {
      setBusy(false);
    }
  };

  const moveStep = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    [next[index], next[target]] = [next[target], next[index]];
    setSteps(next);
  };

  const addStep = (key: string) => {
    if (steps.includes(key)) return;
    setSteps([...steps, key]);
  };

  const removeStep = (key: string) => {
    setSteps(steps.filter((k) => k !== key));
  };

  const stepInfo = (key: string) => STEP_CATALOG.find((s) => s.key === key);
  const available = STEP_CATALOG.filter((s) => !steps.includes(s.key));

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
          description="Queued multi-step jobs. Every finished step is saved as a checkpoint. A failed step can be retried alone, and a run that was cut off by an API restart continues by itself from its first unfinished step."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <form
          onSubmit={handleCreate}
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              required
              maxLength={150}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Generate Invoice PDF -> Email"
              className="flex-1 min-w-[220px] h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <button
              type="submit"
              disabled={busy || steps.length === 0}
              className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
            >
              {busy ? "Queueing…" : "Queue Pipeline"}
            </button>
          </div>

          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Steps (run from top to bottom)
            </p>
            {steps.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Add at least one step.
              </p>
            ) : (
              <ol className="space-y-1.5">
                {steps.map((key, index) => {
                  const info = stepInfo(key);
                  return (
                    <li
                      key={key}
                      className="flex items-center gap-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                    >
                      <span className="h-5 w-5 rounded-full bg-sky-500/15 text-sky-400 text-[10px] font-semibold flex items-center justify-center shrink-0">
                        {index + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-[var(--text-primary)]">
                          {info?.name || key}
                        </p>
                        <p className="text-[10px] text-[var(--text-muted)] truncate">
                          {info?.hint}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Move ${info?.name} up`}
                        onClick={() => moveStep(index, -1)}
                        disabled={index === 0}
                        className="h-6 w-6 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move ${info?.name} down`}
                        onClick={() => moveStep(index, 1)}
                        disabled={index === steps.length - 1}
                        className="h-6 w-6 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${info?.name}`}
                        onClick={() => removeStep(key)}
                        className="h-6 w-6 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] hover:text-rose-400"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
            {available.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] text-[var(--text-muted)]">Add step:</span>
                {available.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => addStep(s.key)}
                    className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="w-3 h-3" />
                    {s.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Generate Invoice PDF -> Email"
              className="flex-1 min-w-[220px] h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <span>Make the last step fail on purpose (to test retry)</span>
          </label>
        </form>

        <div className="space-y-4">
          {runs.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)]">
              <GitMerge className="w-6 h-6 mx-auto mb-2" />
              No durable pipelines executed yet.
            </div>
          ) : (
            runs.map((r) => {
              const logOpen = Boolean(openLogs[r.id]);
              return (
                <div
                  key={r.id}
                  className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-sm text-[var(--text-primary)]">
                        {r.name}
                      </span>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        {new Date(r.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${statusClass(r.status)}`}
                      >
                        {ACTIVE_STATUSES.includes(r.status) && (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        )}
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
                      <button
                        type="button"
                        aria-label={`Delete run ${r.name}`}
                        onClick={() => handleDelete(r.id)}
                        disabled={busy || ACTIVE_STATUSES.includes(r.status)}
                        title={
                          ACTIVE_STATUSES.includes(r.status)
                            ? "Wait until the run is finished"
                            : "Delete this run and its files"
                        }
                        className="h-7 w-7 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] hover:text-rose-400 disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div
                    className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
                  >
                    {(Array.isArray(r.steps) ? r.steps : []).map((st, idx) => (
                      <div
                        key={idx}
                        className={`rounded border px-3 py-2 text-xs flex items-start justify-between gap-2 ${
                          st.status === "FAILED"
                            ? "border-rose-500/35 bg-rose-500/10"
                            : "border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-[10px] text-[var(--text-muted)]">
                            Step {idx + 1}
                          </p>
                          <p className="truncate">{st.name}</p>
                          <p
                            className={`text-[10px] ${
                              st.status === "FAILED"
                                ? "text-rose-400"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {st.status}
                            {st.status === "SUCCEEDED"
                              ? ` · ${st.durationMs} ms`
                              : ""}
                            {st.error ? ` · ${st.error}` : ""}
                          </p>
                        </div>
                        {st.status === "SUCCEEDED" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : st.status === "FAILED" ? (
                          <XCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                        ) : st.status === "RUNNING" ? (
                          <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenLogs((prev) => ({
                          ...prev,
                          [r.id]: !prev[r.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {logOpen ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                      {logOpen ? "Hide log" : "Show log"}
                    </button>
                    {logOpen && (
                      <pre className="mt-2 max-h-48 overflow-auto rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-[10px] leading-5 text-[var(--text-secondary)] whitespace-pre-wrap">
                        {r.log?.trim()
                          ? r.log
                          : "No log lines yet. The run is waiting in the queue."}
                      </pre>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
