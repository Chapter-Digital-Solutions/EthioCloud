"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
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
  scheduleCron?: string | null;
  nextRunAt?: string | null;
  lastRunAt?: string | null;
  scheduleTimezone?: string;
}

const SCHEDULE_PRESETS: Array<{ value: string; label: string }> = [
  { value: "", label: "Run once (no schedule)" },
  { value: "0 2 * * *", label: "Nightly at 02:00 (Addis Ababa)" },
  { value: "0 3 * * 0", label: "Weekly, Sunday 03:00" },
  { value: "0 4 1 * *", label: "Monthly, 1st at 04:00" },
  { value: "0 */6 * * *", label: "Every 6 hours" },
  { value: "custom", label: "Custom cron…" },
];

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
  const [schedulePreset, setSchedulePreset] = useState("");
  const [customCron, setCustomCron] = useState("");
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [openLogs, setOpenLogs] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [targetsError, setTargetsError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  const load = useCallback(async () => {
    try {
      const res = await api.get<PipelineRun[]>("/platform/pipelines");
      setRuns(Array.isArray(res.data) ? res.data : []);
      setError((prev) => (prev.startsWith("Failed to load jobs") ? "" : prev));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load jobs."));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadTargets = useCallback(async () => {
    try {
      const res = await api.get("/databases");
      const list = Array.isArray(res.data)
        ? res.data
        : res.data?.databases || [];
      setDatabases(Array.isArray(list) ? list : []);
    } catch (err) {
      setTargetsError(getApiErrorMessage(err, "Could not load databases — the list below may be incomplete, not empty."));
    }
    try {
      const res = await api.get("/projects");
      const list = Array.isArray(res.data)
        ? res.data
        : res.data?.projects || [];
      setProjects(Array.isArray(list) ? list : []);
    } catch (err) {
      setTargetsError(getApiErrorMessage(err, "Could not load apps — the list below may be incomplete, not empty."));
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
    if (busy) return;
    if (!canSubmit) {
      setError(
        jobType === "db_backup"
          ? "Choose a database to back up."
          : jobType === "app_deploy"
            ? "Choose an app to deploy."
            : "Fill in the required fields for this job.",
      );
      return;
    }
    if (jobType === "webhook_dispatch") {
      try {
        JSON.parse(payloadJson);
      } catch {
        setError("The webhook payload is not valid JSON. Fix it and queue again.");
        return;
      }
      if (!targetUrl.trim().startsWith("https://")) {
        setError("Webhook target must be an https:// URL.");
        return;
      }
    }
    if (jobType === "report_export" && dateFrom && dateTo && dateFrom > dateTo) {
      setError("The report start date is after the end date.");
      return;
    }
    if (notifyByEmail && recipientEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail.trim())) {
      setError("That recipient email does not look valid.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const body: Record<string, unknown> = {
        jobType,
        notifyByEmail,
        recipientEmail: recipientEmail.trim() || undefined,
        webhookUrl: webhookUrl.trim() || undefined,
        scheduleCron:
          schedulePreset === "custom"
            ? customCron.trim() || undefined
            : schedulePreset || undefined,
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
      setRecipientEmail("");
      setWebhookUrl("");
      setSchedulePreset("");
      setCustomCron("");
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

  const handleSchedule = async (id: string, cron: string | null) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api.patch(`/platform/pipelines/${id}/schedule`, {
        scheduleCron: cron,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update the schedule."));
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (busy) return;
    if (!window.confirm(`Delete job "${name}" and its artifact files? This cannot be undone.`)) return;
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

  const visibleRuns = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = runs.filter(
      (r) =>
        (statusFilter === "ALL" ||
          (statusFilter === "ACTIVE"
            ? ACTIVE_STATUSES.includes(r.status)
            : r.status === statusFilter)) &&
        (!q ||
          `${r.name} ${r.jobType} ${r.targetName || ""} ${r.status}`
            .toLowerCase()
            .includes(q)),
    );
    return [...rows].sort((a, b) =>
      sort === "oldest"
        ? +new Date(a.createdAt) - +new Date(b.createdAt)
        : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [runs, search, statusFilter, sort]);

  return (
    <ConsoleShell breadcrumb="Durable Pipelines">
      <PageContainer>
        <PageHeader
          title="Scheduled Jobs & Pipelines"
          description="Run database backups, report exports, webhook dispatches, and app deployments — once, or on a real cron schedule (Africa/Addis_Ababa time). Jobs without a schedule run only when you queue them. Each run checkpoints after every step and retries from the failed step. Finished runs are kept for 30 days (newest 50 per workspace)."
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => { setError(""); void load(); void loadTargets(); }} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}
        {targetsError && (
          <div role="alert" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex flex-wrap items-center gap-2">
            <span>{targetsError}</span>
            <button type="button" onClick={() => { setTargetsError(""); void loadTargets(); }} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}

        {canMutate ? (
          <form
            onSubmit={handleCreate}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="text-xs text-[var(--text-muted)]">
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
                <p className="text-xs text-[var(--text-muted)]">{jobHint}</p>
              </div>

              {jobType === "db_backup" && (
                <div className="space-y-1">
                  <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                    <label className="text-xs text-[var(--text-muted)]">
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
                  <p className="text-xs text-[var(--text-muted)] max-w-[320px]">
                    Alerts are off by default. Leave the recipient and webhook
                    blank for no notifications at all. A recipient or webhook
                    you give here also receives failure alerts.
                  </p>
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-[var(--text-muted)]">
                    Recipient email (optional)
                  </label>
                  <input
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="your account email (alerts only go to your own email)"
                    className={inputClass}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-[var(--text-muted)]">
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
                <div className="space-y-1">
                  <label className="text-xs text-[var(--text-muted)]">
                    Schedule (cron, Africa/Addis_Ababa)
                  </label>
                  <select
                    value={schedulePreset}
                    onChange={(e) => setSchedulePreset(e.target.value)}
                    className={inputClass}
                    aria-label="Schedule preset"
                  >
                    {SCHEDULE_PRESETS.map((preset) => (
                      <option key={preset.label} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                  {schedulePreset === "custom" && (
                    <input
                      type="text"
                      value={customCron}
                      onChange={(e) => setCustomCron(e.target.value)}
                      placeholder="0 2 * * *  (minute hour day month weekday)"
                      className={`${inputClass} font-mono`}
                      aria-label="Custom cron expression"
                    />
                  )}
                  <p className="text-xs text-[var(--text-muted)] max-w-[320px]">
                    {schedulePreset
                      ? "This job runs now, then again on the schedule. Each scheduled run appears as its own job below."
                      : "No schedule: this job runs once, when you queue it. Nothing runs automatically."}
                  </p>
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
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

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search jobs by name, type or target…"
            aria-label="Search jobs"
            className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter jobs by status"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All statuses</option>
            <option value="ACTIVE">Queued / running</option>
            <option value="SUCCEEDED">Succeeded</option>
            <option value="FAILED">Failed</option>
          </select>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort jobs"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <button
            type="button"
            onClick={() => { void load(); void loadTargets(); }}
            className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
          >
            Refresh
          </button>
          <span className="text-xs text-[var(--text-muted)]">
            {visibleRuns.length} of {runs.length} jobs
          </span>
        </div>

        <div className="space-y-4">
          {loading ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-3" aria-label="Loading jobs">
              <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
              <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
            </div>
          ) : visibleRuns.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm text-[var(--text-muted)]">
              <GitMerge className="w-6 h-6 mx-auto mb-2" />
              {error && runs.length === 0
                ? "Jobs unavailable — this does not mean none exist. Use Retry above."
                : runs.length > 0
                  ? "No jobs match the current search or filter."
                  : canMutate
                    ? "No jobs yet. Choose a job type above and queue one."
                    : "No jobs yet."}
            </div>
          ) : (
            visibleRuns.map((r) => {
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
                      <p className="text-xs text-[var(--text-muted)]">
                        {jobLabel}
                        {r.targetName ? ` · ${r.targetName}` : ""} ·{" "}
                        {new Date(r.createdAt).toLocaleString()}
                      </p>
                      {r.recipientEmail && (
                        <p className="text-xs text-[var(--text-muted)]">
                          Alert email: {r.recipientEmail}
                        </p>
                      )}
                      {r.scheduleCron ? (
                        <p className="text-xs text-sky-400">
                          Scheduled: <span className="font-mono">{r.scheduleCron}</span>{" "}
                          ({r.scheduleTimezone || "Africa/Addis_Ababa"})
                          {r.nextRunAt
                            ? ` · next run ${new Date(r.nextRunAt).toLocaleString()}`
                            : ""}
                          {r.lastRunAt
                            ? ` · last fired ${new Date(r.lastRunAt).toLocaleString()}`
                            : ""}
                        </p>
                      ) : (
                        <p className="text-xs text-[var(--text-muted)]">
                          Not scheduled — runs only when queued manually.
                        </p>
                      )}
                      {canMutate && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <select
                            aria-label={`Schedule for ${r.name}`}
                            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
                            value={scheduleDrafts[r.id] ?? r.scheduleCron ?? ""}
                            onChange={(e) =>
                              setScheduleDrafts((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                          >
                            {SCHEDULE_PRESETS.filter((preset) => preset.value !== "custom").map(
                              (preset) => (
                                <option key={preset.label} value={preset.value}>
                                  {preset.value === "" ? "No schedule" : preset.label}
                                </option>
                              ),
                            )}
                            {r.scheduleCron &&
                              !SCHEDULE_PRESETS.some((preset) => preset.value === r.scheduleCron) && (
                                <option value={r.scheduleCron}>
                                  Custom: {r.scheduleCron}
                                </option>
                              )}
                          </select>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleSchedule(
                                r.id,
                                (scheduleDrafts[r.id] ?? r.scheduleCron ?? "") || null,
                              )
                            }
                            className="h-9 px-3 rounded-md border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                          >
                            {(scheduleDrafts[r.id] ?? r.scheduleCron ?? "")
                              ? "Save schedule"
                              : "Clear schedule"}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${statusClass(r.status)}`}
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
                            className="inline-flex items-center gap-1 min-h-10 px-3 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
                          >
                            <RotateCw className="w-3 h-3" />
                            <span>Retry from failed step</span>
                          </button>
                        )}
                        {artifactReady && (
                          <a
                            href={`${process.env.NEXT_PUBLIC_API_URL || "/api/v1"}/platform/pipelines/${r.id}/artifact`}
                            download={artifactName || true}
                            className="inline-flex items-center gap-1 min-h-10 px-3 rounded border border-[var(--border-hairline)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                            onClick={() => handleDelete(r.id, r.name)}
                            disabled={busy || ACTIVE_STATUSES.includes(r.status)}
                            title={
                              ACTIVE_STATUSES.includes(r.status)
                                ? "Wait until the job is finished"
                                : "Delete this job and its files"
                            }
                            className="min-h-10 min-w-10 rounded border border-[var(--border-hairline)] flex items-center justify-center text-[var(--text-secondary)] hover:text-rose-400 disabled:opacity-30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {r.status === "FAILED" && failedStep?.error && (
                        <p className="text-xs text-rose-400 text-right max-w-[420px]">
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
                          <p className="text-xs text-[var(--text-muted)]">
                            Step {idx + 1}
                          </p>
                          <p className="truncate">{st.name}</p>
                          <p
                            className={`text-xs break-words ${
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
                      className="inline-flex items-center gap-1 min-h-10 px-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {logOpen ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                      {logOpen ? "Hide log" : "Show log"}
                    </button>
                    {logOpen && (
                      <pre className="mt-2 max-h-48 overflow-auto rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 text-xs leading-5 text-[var(--text-secondary)] whitespace-pre-wrap">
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
