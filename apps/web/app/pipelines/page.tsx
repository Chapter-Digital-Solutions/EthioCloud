"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  Download,
  FileText,
  GitMerge,
  Loader2,
  Rocket,
  RotateCw,
  Trash2,
  Webhook,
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
  jobType?: string;
  jobTypeLabel?: string;
  targetName?: string;
  recipientEmail?: string | null;
  notifyByEmail?: boolean;
  artifactAvailable?: boolean;
  artifactFilename?: string | null;
  artifactKind?: string | null;
  backupAvailable?: boolean;
  backupFilename?: string | null;
}

interface DbOption {
  id: string;
  name: string;
  type: string;
  status: string;
}

interface AppOption {
  id: string;
  name: string;
  status?: string;
}

type JobType = "db_backup" | "app_deploy" | "report_export" | "webhook_dispatch";

const JOB_TYPES: Array<{
  value: JobType;
  label: string;
  hint: string;
}> = [
  {
    value: "db_backup",
    label: "Database backup",
    hint: "Dump a managed database, verify the file, upload it to storage, then download it.",
  },
  {
    value: "app_deploy",
    label: "App deployment",
    hint: "Build and deploy an app from its source, or deploy a Docker image tag, then run a health check.",
  },
  {
    value: "report_export",
    label: "Report export",
    hint: "Export real workspace data as a CSV, JSON, or PDF file you can download.",
  },
  {
    value: "webhook_dispatch",
    label: "Webhook dispatch",
    hint: "Send a signed JSON payload to an HTTPS endpoint with retries, backoff, and an idempotency key.",
  },
];

const REPORT_SOURCES = [
  { value: "projects", label: "Apps" },
  { value: "deployments", label: "Deployments" },
  { value: "databases", label: "Databases" },
  { value: "backups", label: "Database backups" },
  { value: "audit_logs", label: "Audit logs" },
];

const ACTIVE_STATUSES = ["QUEUED", "RUNNING", "RETRYING"];

export default function DurablePipelinesPage() {
  const { canMutate } = useOrgRole();
  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [databases, setDatabases] = useState<DbOption[]>([]);
  const [projects, setProjects] = useState<AppOption[]>([]);
  const [jobType, setJobType] = useState<JobType>("db_backup");

  const [databaseId, setDatabaseId] = useState("");
  const [appId, setAppId] = useState("");
  const [imageTag, setImageTag] = useState("");
  const [reportSource, setReportSource] = useState("projects");
  const [reportFormat, setReportFormat] = useState("csv");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [payloadJson, setPayloadJson] = useState("");

  const [notifyByEmail, setNotifyByEmail] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openLogs, setOpenLogs] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    try {
      const res = await api.get<PipelineRun[]>("/platform/pipelines");
      setRuns(Array.isArray(res.data) ? res.data : []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load jobs."));
    }
  }, []);

  const loadTargets = useCallback(async () => {
    try {
      const res = await api.get("/databases");
      const list = Array.isArray(res.data)
        ? res.data
        : res.data?.databases || [];
      setDatabases(Array.isArray(list) ? list : []);
    } catch {
      // The form still renders with an empty database list.
    }
    try {
      const res = await api.get("/projects");
      const list = Array.isArray(res.data)
        ? res.data
        : res.data?.projects || [];
      setProjects(Array.isArray(list) ? list : []);
    } catch {
      // The form still renders with an empty app list.
    }
  }, []);

  useEffect(() => {
    void load();
    void loadTargets();
    const timer = setInterval(() => {
      void load();
    }, 2500);
    return () => clearInterval(timer);
  }, [load, loadTargets]);

  const jobHint = JOB_TYPES.find((j) => j.value === jobType)?.hint || "";
  const canSubmit =
    jobType === "db_backup"
      ? Boolean(databaseId)
      : jobType === "app_deploy"
        ? Boolean(appId)
        : jobType === "report_export"
          ? Boolean(reportSource && reportFormat)
          : Boolean(targetUrl.trim() && payloadJson.trim());

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit || busy) return;
    setBusy(true);
    setError("");
    try {
      const body: Record<string, unknown> = {
        jobType,
        notifyByEmail,
        recipientEmail: recipientEmail.trim() || undefined,
        webhookUrl: webhookUrl.trim() || undefined,
      };
      if (jobType === "db_backup") {
        body.databaseId = databaseId;
      } else if (jobType === "app_deploy") {
        body.appId = appId;
        body.imageTag = imageTag.trim() || undefined;
      } else if (jobType === "report_export") {
        body.source = reportSource;
        body.format = reportFormat;
        body.dateFrom = dateFrom || undefined;
        body.dateTo = dateTo || undefined;
      } else {
        body.targetUrl = targetUrl.trim();
        body.payloadJson = payloadJson.trim();
      }
      await api.post("/platform/pipelines", body);
      setDatabaseId("");
      setAppId("");
      setImageTag("");
      setTargetUrl("");
      setPayloadJson("");
      setDateFrom("");
      setDateTo("");
      setNotifyByEmail(false);
      setWebhookUrl("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to queue the job."));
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
      setError(getApiErrorMessage(err, "Failed to retry the job."));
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
      setError(getApiErrorMessage(err, "Failed to delete the job."));
    } finally {
      setBusy(false);
    }
  };

  const statusClass = (status: string) => {
    if (status === "SUCCEEDED") return "bg-emerald-500/15 text-emerald-400";
    if (status === "FAILED") return "bg-red-500/15 text-red-400";
    return "bg-sky-500/15 text-sky-400";
  };

  const QueueIcon =
    jobType === "app_deploy"
      ? Rocket
      : jobType === "report_export"
        ? FileText
        : jobType === "webhook_dispatch"
          ? Webhook
          : Database;

  const inputClass =
    "w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]";

  return (
    <ConsoleShell breadcrumb="Durable Pipelines">
      <PageContainer>
        <PageHeader
          title="Durable Pipelines"
          description="Queue background jobs and follow every step. Each job saves a checkpoint after every step, keeps plain-English errors on failed steps, retries only from the failed step, and continues from the first unfinished step after an API restart."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {canMutate ? (
          <form
            onSubmit={handleCreate}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-[var(--text-muted)]">
                  Job type
                </label>
                <select
                  value={jobType}
                  onChange={(e) => setJobType(e.target.value as JobType)}
                  className={inputClass}
                >
                  {JOB_TYPES.map((j) => (
                    <option key={j.value} value={j.value}>
                      {j.label}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[var(--text-muted)]">{jobHint}</p>
              </div>

              {jobType === "db_backup" && (
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    Database
                  </label>
                  <select
                    required
                    value={databaseId}
                    onChange={(e) => setDatabaseId(e.target.value)}
                    className={inputClass}
                  >
                    <option value="">
                      {databases.length === 0
                        ? "No databases yet"
                        : "Choose a database"}
                    </option>
                    {databases.map((db) => (
                      <option key={db.id} value={db.id}>
                        {db.name} ({db.type})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {jobType === "app_deploy" && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      App
                    </label>
                    <select
                      required
                      value={appId}
                      onChange={(e) => setAppId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">
                        {projects.length === 0
                          ? "No apps yet"
                          : "Choose an app"}
                      </option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      Docker image tag (optional)
                    </label>
                    <input
                      type="text"
                      value={imageTag}
                      onChange={(e) => setImageTag(e.target.value)}
                      placeholder="leave blank to build from source"
                      className={inputClass}
                    />
                  </div>
                </>
              )}

              {jobType === "report_export" && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      Data source
                    </label>
                    <select
                      value={reportSource}
                      onChange={(e) => setReportSource(e.target.value)}
                      className={inputClass}
                    >
                      {REPORT_SOURCES.map((s) => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      Format
                    </label>
                    <select
                      value={reportFormat}
                      onChange={(e) => setReportFormat(e.target.value)}
                      className={inputClass}
                    >
                      <option value="csv">CSV</option>
                      <option value="json">JSON</option>
                      <option value="pdf">PDF</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      From date (optional)
                    </label>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => setDateFrom(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      To date (optional)
                    </label>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => setDateTo(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                </>
              )}

              {jobType === "webhook_dispatch" && (
                <>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      Target URL (https only)
                    </label>
                    <input
                      type="url"
                      required
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://hooks.example.com/events"
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-3">
                    <label className="text-[11px] text-[var(--text-muted)]">
                      JSON payload
                    </label>
                    <textarea
                      required
                      value={payloadJson}
                      onChange={(e) => setPayloadJson(e.target.value)}
                      rows={4}
                      placeholder={'{\n  "event": "order.created",\n  "orderId": "1234"\n}'}
                      className="w-full px-3 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] font-mono"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[var(--border-hairline)] pt-3">
              <div className="flex flex-wrap items-start gap-4">
                <div className="space-y-1.5">
                  <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={notifyByEmail}
                      onChange={(e) => setNotifyByEmail(e.target.checked)}
                      className="h-4 w-4 rounded border border-[var(--border-hairline)]"
                    />
                    <span>Notify by email when done</span>
                  </label>
                  <p className="text-[11px] text-[var(--text-muted)] max-w-[320px]">
                    Alerts are off by default. Leave the recipient and webhook
                    blank for no notifications at all. A recipient or webhook
                    you give here also receives failure alerts.
                  </p>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    Recipient email (optional)
                  </label>
                  <input
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="defaults to your account email when email alerts are on"
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[var(--text-muted)]">
                    Alert webhook URL (optional, https only)
                  </label>
                  <input
                    type="url"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder="https://hooks.example.com/semay"
                    className={inputClass}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy || !canSubmit}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
              >
                {busy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <QueueIcon className="w-3.5 h-3.5" />
                )}
                {busy ? "Queueing…" : "Queue job"}
              </button>
            </div>
          </form>
        ) : (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
            Only Owners and Developers can queue, retry, or delete jobs.
          </div>
        )}

        <div className="space-y-4">
          {runs.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-xs text-[var(--text-muted)]">
              <GitMerge className="w-6 h-6 mx-auto mb-2" />
              No jobs yet. Choose a job type and queue one.
            </div>
          ) : (
            runs.map((r) => {
              const logOpen = Boolean(openLogs[r.id]);
              const failedStep = (Array.isArray(r.steps) ? r.steps : []).find(
                (s) => s.status === "FAILED",
              );
              const artifactReady = Boolean(
                r.artifactAvailable ?? r.backupAvailable,
              );
              const artifactKind = r.artifactKind || "backup";
              const artifactName = r.artifactFilename || r.backupFilename;
              const jobLabel =
                r.jobTypeLabel ||
                JOB_TYPES.find((j) => j.value === r.jobType)?.label ||
                "Job";
              return (
                <div
                  key={r.id}
                  className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className="font-semibold text-sm text-[var(--text-primary)]">
                        {r.name}
                      </span>
                      <p className="text-[10px] text-[var(--text-muted)]">
                        {jobLabel}
                        {r.targetName ? ` · ${r.targetName}` : ""} ·{" "}
                        {new Date(r.createdAt).toLocaleString()}
                      </p>
                      {r.recipientEmail && (
                        <p className="text-[10px] text-[var(--text-muted)]">
                          Alert email: {r.recipientEmail}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium ${statusClass(r.status)}`}
                        >
                          {ACTIVE_STATUSES.includes(r.status) && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          {r.status}
                        </span>
                        {r.status === "FAILED" && canMutate && (
                          <button
                            type="button"
                            onClick={() => handleRetry(r.id)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded semay-btn-primary text-[11px] font-semibold disabled:opacity-50"
                          >
                            <RotateCw className="w-3 h-3" />
                            <span>Retry from failed step</span>
                          </button>
                        )}
                        {artifactReady && (
                          <a
                            href={`/api/v1/platform/pipelines/${r.id}/artifact`}
                            download={artifactName || true}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded border border-[var(--border-hairline)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <Download className="w-3 h-3" />
                            <span>
                              {artifactKind === "report"
                                ? "Download Report"
                                : "Download Backup"}
                            </span>
                          </a>
                        )}
                        {canMutate && (
                          <button
                            type="button"
                            aria-label={`Delete job ${r.name}`}
                            onClick={() => handleDelete(r.id)}
                            disabled={busy || ACTIVE_STATUSES.includes(r.status)}
                            title={
                              ACTIVE_STATUSES.includes(r.status)
                                ? "Wait until the job is finished"
                                : "Delete this job and its files"
                            }
                            className="h-7 w-7 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] hover:text-rose-400 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {r.status === "FAILED" && failedStep?.error && (
                        <p className="text-[11px] text-rose-400 text-right max-w-[420px]">
                          {failedStep.error}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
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
                            className={`text-[10px] break-words ${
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
                          : "No log lines yet. The job is waiting in the queue."}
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
