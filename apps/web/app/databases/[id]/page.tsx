"use client";

import { useEffect, useState, use, useCallback, useRef } from "react";
import Link from "next/link";
import {
  Copy,
  Check,
  Eye,
  EyeOff,
  Play,
  Square,
  RotateCw,
  Trash2,
  HardDriveDownload,
  AlertCircle,
  Cpu,
  Activity,
  Shield,
  Save,
  RotateCcw,
} from "lucide-react";
import { api, getApiErrorMessage } from "../../../lib/api";
import { PageContainer } from "../../../components/console/PageContainer";
import { useOrgRole } from "../../../hooks/useOrgRole";
import { maskConnectionUri } from "../../../components/dashboard/shared";
import { formatRelativeTime } from "../../../lib/format";

interface DatabaseBackupItem {
  id: string;
  storageKey: string;
  sizeMb: number;
  kind?: "manual" | "scheduled" | string;
  status?: string;
  createdAt: string;
}

interface BackupPolicy {
  autoBackupEnabled: boolean;
  checkIntervalMinutes: number;
  staleAfterHours: number;
  scheduledRetention: number;
  manualSnapshotsAutoDeleted: boolean;
}

interface DatabaseInstance {
  id: string;
  name: string;
  type: string;
  engineVersion?: string;
  region?: string;
  status: string;
  publicAccess?: boolean;
  host: string;
  port: number | null;
  internalHost?: string;
  internalPort?: number;
  dbName: string;
  username: string;
  password: string;
  connectionString: string;
  internalConnectionString?: string;
  externalConnectionString?: string | null;
  cpuLimit?: number;
  memoryLimitMb?: number;
  storageUsedMb?: number | null;
  backupPolicy?: BackupPolicy;
  ipWhitelist?: string;
  accessEnforced?: boolean;
  credentialsRedacted?: boolean;
  lastBackupAt?: string;
  backups?: DatabaseBackupItem[];
  createdAt: string;
}

interface DatabaseMetrics {
  available: boolean;
  status: string;
  cpuPerc: string | null;
  memUsage: string | null;
  memPerc: string | null;
  netIO: string | null;
  blockIO: string | null;
  pids: number | null;
  storageUsedMb?: number | null;
}

interface Project {
  id: string;
  name: string;
}

export default function DatabaseConsole({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const { canMutate } = useOrgRole();
  const [db, setDb] = useState<DatabaseInstance | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [metrics, setMetrics] = useState<DatabaseMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const [showSecrets, setShowSecrets] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [controlling, setControlling] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingBackupId, setDeletingBackupId] = useState<string | null>(null);

  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [detaching, setDetaching] = useState(false);
  const [projectsError, setProjectsError] = useState("");
  const [metricsUnavailable, setMetricsUnavailable] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Access & Resources state
  const [publicAccessInput, setPublicAccessInput] = useState(false);
  const [ipWhitelistInput, setIpWhitelistInput] = useState("");
  const [savingAccess, setSavingAccess] = useState(false);
  const [cpuLimitInput, setCpuLimitInput] = useState(0.5);
  const [memoryLimitMbInput, setMemoryLimitMbInput] = useState(512);
  const [savingResources, setSavingResources] = useState(false);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accessDirtyRef = useRef(false);
  const resourcesDirtyRef = useRef(false);

  const showSaved = (key: string) => {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    setSavedNote(key);
    savedTimerRef.current = setTimeout(() => setSavedNote(null), 3000);
  };

  const fetchData = useCallback(async () => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    try {
      const [dbRes, projRes, metricsRes] = await Promise.all([
        api.get(`/databases/${resolvedParams.id}`),
        api.get("/projects").catch((err: unknown) => {
          setProjectsError(
            getApiErrorMessage(err, "Projects could not be loaded."),
          );
          return { data: null };
        }),
        api
          .get(`/databases/${resolvedParams.id}/metrics`)
          .then((res) => {
            // available:false means no live stats (stopped/unreachable):
            // show '—', never the placeholder zeros as live values.
            setMetricsUnavailable(res.data?.available === false);
            return res;
          })
          .catch(() => {
            setMetricsUnavailable(true);
            return { data: null };
          }),
      ]);
      setError("");
      const data: DatabaseInstance = dbRes.data;
      setDb(data);
      if (!accessDirtyRef.current) {
        setPublicAccessInput(Boolean(data.publicAccess));
        setIpWhitelistInput(data.ipWhitelist || "");
      }
      if (!resourcesDirtyRef.current) {
        setCpuLimitInput(data.cpuLimit || 0.5);
        setMemoryLimitMbInput(data.memoryLimitMb || 512);
      }

      if (metricsRes?.data) {
        setMetrics(metricsRes.data);
      }

      if (Array.isArray(projRes.data)) {
        setProjectsError("");
        setProjects(projRes.data);
        if (projRes.data.length > 0 && !selectedProjectId) {
          setSelectedProjectId(projRes.data[0].id);
        }
      }
    } catch (err: unknown) {
      const e = err as { response?: { status?: number } };
      if (e.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      setError(getApiErrorMessage(err, "Failed to load database instance."));
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id, selectedProjectId]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void fetchData();
    }, 6000);
    return () => clearInterval(interval);
  }, [fetchData]);

  const copyText = async (val: string, field: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setError("Could not copy automatically — reveal the secret and copy it manually.");
    }
  };

  const handleControl = async (action: "start" | "stop" | "restart") => {
    if (!db || controlling) return;
    if (
      action !== "start" &&
      !window.confirm(
        action === "stop"
          ? `Stop database '${db.name}'? Attached apps will lose database access until you start it again.`
          : `Restart database '${db.name}'? Attached apps will briefly lose database access.`,
      )
    ) {
      return;
    }
    setControlling(true);
    setError("");
    setMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/${action}`);
      setMsg(
        res.data?.message ||
          (action === "stop"
            ? "Stop requested — status above updates when the container actually stops."
            : action === "start"
              ? "Start requested — the database is connectable once status shows ACTIVE."
              : "Restart requested — attached apps may briefly lose access."),
      );
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, `Failed to ${action} database.`));
    } finally {
      setControlling(false);
    }
  };

  const handleBackup = async () => {
    if (!db) return;
    setBackingUp(true);
    setError("");
    setMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/backup`);
      setMsg(res.data?.message || "Backup snapshot created and listed below.");
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Backup failed."));
    } finally {
      setBackingUp(false);
    }
  };

  const handleRestoreBackup = async (backupId: string, storageKey: string) => {
    if (!db) return;
    const confirmRestore = confirm(
      `Restore database '${db.name}' from snapshot '${storageKey}'?\n\nThis OVERWRITES all current data in '${db.name}' with the snapshot contents. Data written since the snapshot will be lost, and attached apps may error during the restore. This cannot be undone.`,
    );
    if (!confirmRestore) return;

    setRestoringId(backupId);
    setError("");
    setMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/backups/${backupId}/restore`);
      setMsg(res.data?.message || "Backup restored successfully.");
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to restore backup snapshot."));
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteBackup = async (backupId: string) => {
    if (!db) return;
    if (!confirm("Permanently delete this backup snapshot?")) return;
    setDeletingBackupId(backupId);
    setError("");
    try {
      await api.delete(`/databases/${db.id}/backups/${backupId}`);
      setMsg("Backup snapshot deleted.");
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to delete backup."));
    } finally {
      setDeletingBackupId(null);
    }
  };

  const handleSaveAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!db) return;
    setSavingAccess(true);
    setError("");
    setMsg("");
    try {
      await api.patch(`/databases/${db.id}/access`, {
        publicAccess: publicAccessInput,
        ipWhitelist: publicAccessInput ? ipWhitelistInput.trim() : "",
      });
      accessDirtyRef.current = false;
      setMsg(
        publicAccessInput
          ? `Public access enabled and IP rules enforced (${ipWhitelistInput.trim() || "deny all external IPs"}).`
          : "Public access disabled. Database is now private-network only.",
      );
      showSaved("access");
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update access control."));
    } finally {
      setSavingAccess(false);
    }
  };

  const handleSaveResources = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!db) return;
    setSavingResources(true);
    setError("");
    setMsg("");
    try {
      await api.patch(`/databases/${db.id}/resources`, {
        cpuLimit: Number(cpuLimitInput),
        memoryLimitMb: Number(memoryLimitMbInput),
      });
      resourcesDirtyRef.current = false;
      setMsg("Database resource limits updated.");
      showSaved("resources");
      await fetchData();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update database resources."));
    } finally {
      setSavingResources(false);
    }
  };

  const handleAttach = async () => {
    if (!db || !selectedProjectId) return;
    setAttaching(true);
    setError("");
    setMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/attach`, {
        projectId: selectedProjectId,
      });
      setMsg(res.data?.message || "Attached to project.");
      showSaved("attach");
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to attach database."));
    } finally {
      setAttaching(false);
    }
  };

  const handleDetach = async () => {
    if (!db || !selectedProjectId || detaching) return;
    const projectName =
      projects.find((p) => p.id === selectedProjectId)?.name || "the selected project";
    if (
      !window.confirm(
        `Disconnect '${db.name}' from ${projectName}? The injected DATABASE_URL/REDIS_URL is removed only if it still points at this database — a value you changed manually is kept. Redeploy afterwards to apply. `,
      )
    ) {
      return;
    }
    setDetaching(true);
    setError("");
    setMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/detach`, {
        projectId: selectedProjectId,
      });
      setMsg(res.data?.message || `Disconnected from ${projectName}.`);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to disconnect database."));
    } finally {
      setDetaching(false);
    }
  };

  const handleDelete = async () => {
    if (!db || deleting) return;
    if (deleteConfirm.trim() !== db.name) {
      setError(`Type "${db.name}" to confirm permanent deletion.`);
      return;
    }
    setDeleting(true);
    setError("");
    try {
      await api.delete(`/databases/${db.id}`);
      window.location.href = "/databases";
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to delete database."));
      setDeleting(false);
    }
  };

  return (
    <PageContainer>
      {loading ? (
        <div className="space-y-4">
          <div className="h-9 w-56 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-48 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        </div>
      ) : !db ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 space-y-4">
          <p className="font-mono text-xs text-rose-400">
            {error || "Database not found."}
          </p>
          <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => { setLoading(true); void fetchData(); }}
            className="inline-flex h-9 px-4 rounded-md semay-btn-primary items-center text-xs font-semibold cursor-pointer"
          >
            Retry
          </button>
          <Link
            href="/databases"
            className="inline-flex h-9 px-4 rounded-md semay-btn-secondary items-center text-xs font-mono"
          >
            &larr; Databases
          </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Header + Lifecycle Controls */}
          <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`font-mono text-[12px] px-2.5 py-0.5 rounded-md border ${
                    db.status === "ACTIVE"
                      ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                      : db.status === "PROVISIONING"
                        ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                        : "border-zinc-500/35 bg-zinc-500/10 text-zinc-400"
                  }`}
                >
                  {db.status}
                </span>
                <span className="font-mono text-[12px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                  {db.type}{db.engineVersion ? ` ${db.engineVersion}` : ""}
                </span>
                <span
                  className={`font-mono text-[12px] px-2 py-0.5 rounded-md border ${
                    db.publicAccess
                      ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                      : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  }`}
                >
                  {db.publicAccess ? `Public :${db.port}` : "Private Network Only"}
                </span>
              </div>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{
                  fontSize: "clamp(1.75rem, 3vw, 2.35rem)",
                  letterSpacing: "-0.03em",
                }}
              >
                {db.name}
              </h1>
              <p className="text-sm text-[var(--text-muted)]">This database and how to connect your app to it. First step: copy the connection details below into your project, or take a backup before big changes.</p>
            </div>

            {canMutate && (
              <div className="flex flex-wrap items-center gap-2">
                {db.status === "PROVISIONING" && (
                  <span className="font-mono text-xs text-amber-400">
                    Still being created — start and stop buttons unlock once it is running.
                  </span>
                )}
                {db.status === "ERROR" && (
                  <span className="font-mono text-xs text-[#EF4444]">
                    Creating this database failed. Delete it and create a new one.
                  </span>
                )}
                {db.status === "SUSPENDED" || db.status === "STOPPED" ? (
                  <button
                    type="button"
                    disabled={controlling}
                    onClick={() => handleControl("start")}
                    className="h-9 px-3.5 rounded-md semay-btn-primary inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Start database</span>
                  </button>
                ) : db.status === "ACTIVE" ? (
                  <button
                    type="button"
                    disabled={controlling}
                    onClick={() => handleControl("stop")}
                    className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50 text-amber-400 hover:bg-amber-500/10"
                  >
                    <Square className="w-3.5 h-3.5" />
                    <span>Stop</span>
                  </button>
                ) : null}

                {db.status === "ACTIVE" && (
                <button
                  type="button"
                  disabled={controlling}
                  onClick={() => handleControl("restart")}
                  className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                >
                  <RotateCw className={`w-3.5 h-3.5 ${controlling ? "animate-spin" : ""}`} />
                  <span>Restart</span>
                </button>
                )}

                <button
                  type="button"
                  disabled={deleting}
                  aria-expanded={showDelete}
                  onClick={() => setShowDelete((v) => !v)}
                  className="h-9 px-3.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </section>

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {msg && (
            <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
              {msg}
            </div>
          )}

          {showDelete && canMutate && (
            <section className="rounded-md border border-rose-500/40 bg-rose-500/5 p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-rose-400">
                Delete this database for good
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                This deletes <strong className="text-[var(--text-primary)]">{db.name}</strong>,
                its container, volume, private network, and <em>all</em> backup
                snapshots (manual and automatic) in object storage. Attached
                apps will lose their data. This cannot be undone. If backup
                objects cannot be removed, deletion stops and the record is
                kept so you can retry. Type the database name to confirm.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder={`Type "${db.name}"`}
                  aria-label="Type database name to confirm deletion"
                  className="h-10 px-3 rounded-md border border-rose-500/40 bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={deleting || deleteConfirm.trim() !== db.name}
                  onClick={() => void handleDelete()}
                  className="h-10 px-4 rounded-md bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-40"
                >
                  {deleting ? "Deleting..." : "Delete permanently"}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setShowDelete(false);
                    setDeleteConfirm("");
                  }}
                  className="h-10 px-3 rounded-md semay-btn-secondary text-xs cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </section>
          )}

          {/* Real-Time Resource Usage Monitoring */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#10B981]" />
                <span>Resource Usage &amp; Engine Health</span>
              </h2>
              <span className="font-mono text-[12px] text-[var(--text-muted)]">
                {metricsUnavailable
                  ? "Live stats unavailable right now"
                  : "Live container stats (sampled every 6s)"}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              <div className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-1">
                <span className="font-mono text-[12px] text-[var(--text-muted)] uppercase block">
                  CPU Usage
                </span>
                <span className="font-mono text-base font-semibold text-[var(--text-primary)]">
                  {metricsUnavailable ? "—" : metrics?.cpuPerc || "—"}
                </span>
                <span className="font-mono text-[12px] text-[var(--text-muted)] block">
                  Allocated: {db.cpuLimit || 0.5} vCPU
                </span>
              </div>

              <div className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-1">
                <span className="font-mono text-[12px] text-[var(--text-muted)] uppercase block">
                  Memory (RAM)
                </span>
                <span className="font-mono text-base font-semibold text-[var(--text-primary)] truncate block">
                  {metricsUnavailable ? "—" : metrics?.memUsage?.split("/")?.[0]?.trim() || "—"}
                </span>
                <span className="font-mono text-[12px] text-[var(--text-muted)] block">
                  Limit: {db.memoryLimitMb || 512} MB{metricsUnavailable ? "" : ` (${metrics?.memPerc || "—"})`}
                </span>
              </div>

              <div className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-1">
                <span className="font-mono text-[12px] text-[var(--text-muted)] uppercase block">
                  Network I/O
                </span>
                <span className="font-mono text-base font-semibold text-[var(--text-primary)] truncate block">
                  {metricsUnavailable ? "—" : metrics?.netIO || "—"}
                </span>
                <span className="font-mono text-[12px] text-[var(--text-muted)] block">
                  In / Out throughput
                </span>
              </div>

              <div className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-1">
                <span className="font-mono text-[12px] text-[var(--text-muted)] uppercase block">
                  Active Tasks / PIDs
                </span>
                <span className="font-mono text-base font-semibold text-[#10B981]">
                  {metricsUnavailable ? "—" : metrics?.pids ?? "—"}
                </span>
                <span className="font-mono text-[12px] text-[var(--text-muted)] block">
                  Container processes
                </span>
              </div>

              <div className="p-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] space-y-1">
                <span className="font-mono text-[12px] text-[var(--text-muted)] uppercase block">
                  Data on Disk
                </span>
                <span className="font-mono text-base font-semibold text-[var(--text-primary)]">
                  {typeof (metrics?.storageUsedMb ?? db.storageUsedMb) === "number"
                    ? `${(metrics?.storageUsedMb ?? db.storageUsedMb)!.toFixed(1)} MB`
                    : "—"}
                </span>
                <span className="font-mono text-[12px] text-[var(--text-muted)] block">
                  {typeof (metrics?.storageUsedMb ?? db.storageUsedMb) === "number"
                    ? "Sampled from container data directory"
                    : "Usage unavailable (database not running or unsamplable)"}
                </span>
              </div>
            </div>
          </section>

          {/* Connection String & Credentials */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                How to connect
              </h2>
              {db.credentialsRedacted ? (
                <span className="font-mono text-[12px] text-[var(--text-muted)]">
                  Credentials hidden for VIEWER role
                </span>
              ) : (
                <button
                  type="button"
                  aria-pressed={showSecrets}
                  onClick={() => setShowSecrets(!showSecrets)}
                  className="inline-flex min-h-9 items-center gap-1.5 font-mono text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{showSecrets ? "Hide Secrets" : "Reveal Secrets"}</span>
                </button>
              )}
            </div>

            {/* Internal Private Connection String */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px] font-mono">
                <span className="text-[var(--text-muted)] uppercase">
                  Internal Connection String (Private Network)
                </span>
                <span className="text-[#10B981]">Private network access enabled</span>
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs">
                <span className="truncate text-[var(--text-primary)]">
                  {showSecrets
                    ? db.internalConnectionString || db.connectionString
                    : maskConnectionUri(db.internalConnectionString || db.connectionString)}
                </span>
                <button
                  type="button"
                  disabled={db.credentialsRedacted}
                  title={db.credentialsRedacted ? "Hidden for VIEWER role" : undefined}
                  onClick={() =>
                    void copyText(db.internalConnectionString || db.connectionString, "internal")
                  }
                  className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedField === "internal" ? (
                    <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedField === "internal" ? "Copied" : "Copy (incl. password)"}</span>
                </button>
              </div>
            </div>

            {/* External Connection String (Only when Public Access is Enabled) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[12px] font-mono">
                <span className="text-[var(--text-muted)] uppercase">
                  External Connection String
                </span>
                <span className={db.publicAccess ? "text-amber-400" : "text-[var(--text-muted)]"}>
                  {db.publicAccess ? "Public access enabled" : "Public access disabled"}
                </span>
              </div>
              {db.publicAccess && db.externalConnectionString ? (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs">
                  <span className="truncate text-[var(--text-primary)]">
                    {showSecrets
                      ? db.externalConnectionString
                      : maskConnectionUri(db.externalConnectionString)}
                  </span>
                  <button
                    type="button"
                    disabled={db.credentialsRedacted}
                    title={db.credentialsRedacted ? "Hidden for VIEWER role" : undefined}
                    onClick={() => void copyText(db.externalConnectionString!, "conn")}
                    className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedField === "conn" ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === "conn" ? "Copied" : "Copy (incl. password)"}</span>
                  </button>
                </div>
              ) : (
                <div className="p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-muted)]">
                  External host port is disabled. Attached Semay apps connect privately via the internal connection string above.
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono text-xs pt-2">
              <div className="p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <span className="text-[12px] text-[var(--text-muted)] block">INTERNAL HOST</span>
                <span className="text-[var(--text-primary)] font-medium truncate block">
                  {db.internalHost || db.host}
                </span>
              </div>
              <div className="p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <span className="text-[12px] text-[var(--text-muted)] block">PORT</span>
                <span className="text-[var(--text-primary)] font-medium">
                  {db.publicAccess && db.port ? `${db.port} (Public)` : db.internalPort ? `${db.internalPort} (Internal)` : "—"}
                </span>
              </div>
              <div className="p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <span className="text-[12px] text-[var(--text-muted)] block">DATABASE</span>
                <span className="text-[var(--text-primary)] font-medium">{db.dbName}</span>
              </div>
              <div className="p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <span className="text-[12px] text-[var(--text-muted)] block">USER</span>
                <span className="text-[var(--text-primary)] font-medium">{db.username}</span>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Attach to Project */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Connect to your app
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Injects this instance&apos;s connection string (
                <code className="font-mono text-[#10B981]">
                  {db.type === "REDIS" ? "REDIS_URL" : "DATABASE_URL"}
                </code>
                ) into your application service, replacing any existing value
                for that variable. Redeploy the project afterwards — running
                containers keep their old environment until then.
              </p>
              {projectsError ? (
                <p role="alert" className="font-mono text-xs text-rose-400">
                  {projectsError} Attaching is unavailable until projects load.
                </p>
              ) : projects.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  No projects available to attach. Create a project first, then connect this database to it.
                </p>
              ) : (
                <div className="flex gap-2">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    disabled={!canMutate}
                    className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  {canMutate && (
                    <button
                      type="button"
                      onClick={handleAttach}
                      disabled={attaching}
                      className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {attaching ? "Connecting..." : "Connect"}
                    </button>
                  )}
                  {canMutate && (
                    <button
                      type="button"
                      onClick={() => void handleDetach()}
                      disabled={detaching || attaching}
                      className="h-9 px-3 rounded-md semay-btn-secondary text-xs cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      {detaching ? "Disconnecting..." : "Disconnect"}
                    </button>
                  )}
                  {savedNote === "attach" && (
                    <span className="font-mono text-xs text-[#10B981] self-center shrink-0">
                      Saved ✓
                    </span>
                  )}
                </div>
              )}
            </section>

            {/* Access Management / IP Whitelist */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                  <Shield className="w-4 h-4 text-[#10B981]" />
                  <span>Who can connect (allowed IP addresses)</span>
                </h2>
                <span className="font-mono text-[12px] px-2 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                  {db.accessEnforced !== false
                    ? db.type === "POSTGRES"
                      ? "Enforced (pg_hba + Docker)"
                      : db.publicAccess
                        ? db.ipWhitelist?.includes("0.0.0.0/0")
                          ? "Open Auth Boundary (0.0.0.0)"
                          : "Loopback Bound (127.0.0.1)"
                        : "Private Network Only"
                    : "Pending Sync"}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                {db.type === "POSTGRES" ? (
                  <>
                    Attached Semay apps always connect privately. External access is{" "}
                    <strong className="text-[var(--text-primary)]">disabled by default</strong>{" "}
                    and only permits approved IPs/CIDRs via PostgreSQL <code className="font-mono">pg_hba.conf</code>.
                  </>
                ) : (
                  <>
                    Attached Semay apps always connect privately. For {db.type}, external CIDR filtering is not supported at the engine level: leave blank for <code className="font-mono">127.0.0.1</code> loopback-only binding, or enter <code className="font-mono">0.0.0.0/0</code> for password-authenticated public access.
                  </>
                )}
              </p>

              <form onSubmit={handleSaveAccess} className="space-y-3">
                <div className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-2.5">
                  <span className="font-mono text-xs text-[var(--text-primary)]">
                    Public Network Access
                  </span>
                  <button
                    type="button"
                    disabled={!canMutate}
                    onClick={() => {
                      accessDirtyRef.current = true;
                      setPublicAccessInput(!publicAccessInput);
                    }}
                    className={`h-7 px-2.5 rounded border font-mono text-[12px] cursor-pointer disabled:opacity-50 ${
                      publicAccessInput
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                        : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                    }`}
                  >
                    {publicAccessInput ? "Enabled" : "Disabled (Private Only)"}
                  </button>
                </div>

                {publicAccessInput && (
                  <div className="space-y-1">
                    <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
                      Approved External IP Addresses / CIDRs
                    </label>
                    <input
                      type="text"
                      value={ipWhitelistInput}
                      onChange={(e) => {
                        accessDirtyRef.current = true;
                        setIpWhitelistInput(e.target.value);
                      }}
                      disabled={!canMutate}
                      placeholder="203.0.113.10, 198.51.100.0/24"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                )}

                {canMutate && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingAccess}
                      className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0 inline-flex items-center gap-1"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingAccess ? "Enforcing..." : "Apply Security Rules"}</span>
                    </button>
                    {savedNote === "access" && (
                      <span className="font-mono text-xs text-[#10B981] inline-flex items-center">
                        Saved ✓
                      </span>
                    )}
                  </div>
                )}
              </form>
            </section>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
            {/* Resource Reconfiguration */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#10B981]" />
                <span>Compute &amp; Memory Allocation</span>
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Dynamically adjust vCPU and RAM limits for this running database container.
              </p>
              <form onSubmit={handleSaveResources} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
                      vCPU Limit
                    </label>
                    <select
                      value={cpuLimitInput}
                      onChange={(e) => {
                        resourcesDirtyRef.current = true;
                        setCpuLimitInput(parseFloat(e.target.value));
                      }}
                      disabled={!canMutate}
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    >
                      <option value={0.25}>0.25 vCPU</option>
                      <option value={0.5}>0.5 vCPU</option>
                      <option value={1.0}>1.0 vCPU</option>
                      <option value={2.0}>2.0 vCPU</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
                      RAM Limit
                    </label>
                    <select
                      value={memoryLimitMbInput}
                      onChange={(e) => {
                        resourcesDirtyRef.current = true;
                        setMemoryLimitMbInput(parseInt(e.target.value, 10));
                      }}
                      disabled={!canMutate}
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    >
                      <option value={256}>256 MB</option>
                      <option value={512}>512 MB</option>
                      <option value={1024}>1024 MB (1 GB)</option>
                      <option value={2048}>2048 MB (2 GB)</option>
                      <option value={4096}>4096 MB (4 GB)</option>
                    </select>
                  </div>
                </div>
                {canMutate && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingResources}
                      className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingResources ? "Applying..." : "Apply Resource Limits"}</span>
                    </button>
                    {savedNote === "resources" && (
                      <span className="font-mono text-xs text-[#10B981] inline-flex items-center">
                        Saved ✓
                      </span>
                    )}
                  </div>
                )}
              </form>
            </section>

            {/* Backups & Restore Management */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Backups
                  </h2>
                  <span className="text-[12px] text-[var(--text-muted)]">
                    Snapshots stored in MinIO object storage
                    {db.lastBackupAt ? ` · last backup ${formatRelativeTime(db.lastBackupAt)}` : " · no backup taken yet"}
                    {typeof db.storageUsedMb === "number" ? ` · data ${db.storageUsedMb.toFixed(1)} MB` : " · data —"}
                  </span>
                  <span className="block text-[12px] text-[var(--text-muted)] mt-1">
                    {db.backupPolicy?.autoBackupEnabled
                      ? `Automatic backups: while this database is ACTIVE, a scheduled snapshot is taken when the last backup is over ~${db.backupPolicy.staleAfterHours}h old (checked every ${db.backupPolicy.checkIntervalMinutes >= 60 ? `${Math.round(db.backupPolicy.checkIntervalMinutes / 60)}h` : `${db.backupPolicy.checkIntervalMinutes} min`}). The newest ${db.backupPolicy.scheduledRetention} scheduled snapshots are kept; manual snapshots are never auto-deleted.`
                      : "Automatic backups are disabled on this server (DB_AUTO_BACKUP_ENABLED=false) — only manual snapshots are taken, and they are kept until you delete them."}
                  </span>
                </div>
                {canMutate && (
                  <button
                    type="button"
                    onClick={handleBackup}
                    disabled={backingUp || db.status !== "ACTIVE"}
                    title={db.status !== "ACTIVE" ? "Backups need a running (ACTIVE) database" : undefined}
                    className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 font-mono text-xs cursor-pointer disabled:opacity-50"
                  >
                    <HardDriveDownload className="w-3.5 h-3.5 text-[#10B981]" />
                    <span>{backingUp ? "Backing up..." : "Create backup"}</span>
                  </button>
                )}
              </div>

              {!db.backups || db.backups.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-muted)] py-4 text-center border border-dashed border-[var(--border-hairline)] rounded-md">
                  No backups yet.{canMutate ? " Click \u201cCreate backup\u201d before risky changes; automatic backups also run on the schedule above while the database is running." : " An Owner or Developer can create one."}
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                  {db.backups.map((b) => (
                    <div
                      key={b.id}
                      className="px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 font-mono text-xs"
                    >
                      <div className="min-w-0">
                        <span className="truncate text-[var(--text-primary)] font-medium block">
                          {b.storageKey}
                        </span>
                        <span className="text-[12px] text-[var(--text-muted)]">
                          {b.kind === "scheduled" ? "Automatic" : "Manual"} · {b.sizeMb.toFixed(2)} MB · {new Date(b.createdAt).toLocaleString()}
                        </span>
                      </div>

                      {canMutate && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRestoreBackup(b.id, b.storageKey)}
                            disabled={restoringId === b.id}
                            className="min-h-9 px-2.5 rounded border border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 text-[12px] font-mono cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                            title="Restore database from this snapshot"
                          >
                            <RotateCcw className={`w-3 h-3 ${restoringId === b.id ? "animate-spin" : ""}`} />
                            <span>{restoringId === b.id ? "Restoring..." : "Restore"}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteBackup(b.id)}
                            disabled={deletingBackupId === b.id}
                            className="min-h-9 min-w-9 inline-flex items-center justify-center px-2 rounded border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-[12px] cursor-pointer disabled:opacity-50"
                            title="Delete snapshot"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </PageContainer>
  );
}
