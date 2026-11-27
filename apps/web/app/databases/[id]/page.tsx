"use client";

import { useEffect, useState, use, useCallback } from "react";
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
} from "lucide-react";
import { api } from "../../../lib/api";
import { ConsoleShell } from "../../../components/console/ConsoleShell";

interface DatabaseInstance {
  id: string;
  name: string;
  type: string;
  status: string;
  host: string;
  port: number;
  dbName: string;
  username: string;
  password: string;
  connectionString: string;
  backups?: Array<{
    id: string;
    storageKey: string;
    sizeMb: number;
    createdAt: string;
  }>;
  createdAt: string;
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
  const [db, setDb] = useState<DatabaseInstance | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  const [showSecrets, setShowSecrets] = useState(false);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const [controlling, setControlling] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const fetchData = useCallback(async () => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    try {
      const [dbRes, projRes] = await Promise.all([
        api.get(`/databases/${resolvedParams.id}`),
        api.get("/projects"),
      ]);
      setDb(dbRes.data);
      if (Array.isArray(projRes.data)) {
        setProjects(projRes.data);
        if (projRes.data.length > 0 && !selectedProjectId) {
          setSelectedProjectId(projRes.data[0].id);
        }
      }
    } catch (err: unknown) {
      const e = err as { response?: { status?: number } };
      if (e.response?.status === 401) {
        localStorage.clear();
        window.location.href = "/login";
        return;
      }
      setError("Failed to load database instance.");
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id, selectedProjectId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const copyText = (val: string, field: string) => {
    navigator.clipboard.writeText(val);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleControl = async (action: "start" | "stop" | "restart") => {
    if (!db) return;
    setControlling(true);
    setError("");
    setMsg("");
    try {
      await api.post(`/databases/${db.id}/${action}`);
      setMsg(`Database ${action} executed.`);
      await fetchData();
    } catch (err: unknown) {
      const m = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(m || `Failed to ${action} database.`);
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
      await api.post(`/databases/${db.id}/backup`);
      setMsg("MinIO snapshot created.");
      await fetchData();
    } catch (err: unknown) {
      const m = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(m || "Backup failed.");
    } finally {
      setBackingUp(false);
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
    } catch (err: unknown) {
      const m = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(m || "Failed to attach database.");
    } finally {
      setAttaching(false);
    }
  };

  const handleDelete = async () => {
    if (!db) return;
    if (!confirm(`Permanently delete database '${db.name}'?`)) return;
    setDeleting(true);
    try {
      await api.delete(`/databases/${db.id}`);
      window.location.href = "/databases";
    } catch (err: unknown) {
      const m = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(m || "Failed to delete database.");
      setDeleting(false);
    }
  };

  return (
    <ConsoleShell breadcrumb={db ? `databases / ${db.name}` : "databases"}>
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
          <Link
            href="/databases"
            className="inline-flex h-9 px-4 rounded-md semay-btn-secondary items-center text-xs font-mono"
          >
            &larr; Databases
          </Link>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Header + Lifecycle Controls */}
          <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                  {db.status}
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                  {db.type}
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
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={controlling}
                onClick={() => handleControl("start")}
                className="h-9 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5 text-[#10B981]" />
                <span>Start</span>
              </button>
              <button
                type="button"
                disabled={controlling}
                onClick={() => handleControl("stop")}
                className="h-9 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
              >
                <Square className="w-3.5 h-3.5 text-[#F59E0B]" />
                <span>Stop</span>
              </button>
              <button
                type="button"
                disabled={controlling}
                onClick={() => handleControl("restart")}
                className="h-9 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>Restart</span>
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDelete}
                className="h-9 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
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

          {/* Connection String & Credentials */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Connection &amp; Credentials
              </h2>
              <button
                type="button"
                onClick={() => setShowSecrets(!showSecrets)}
                className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showSecrets ? "Hide Secrets" : "Reveal Secrets"}</span>
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs">
              <span className="truncate text-[var(--text-primary)]">
                {showSecrets
                  ? db.connectionString
                  : `${db.type.toLowerCase()}://${db.username}:••••••••@${db.host}:${db.port}/${db.dbName}`}
              </span>
              <button
                type="button"
                onClick={() => copyText(db.connectionString, "conn")}
                className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedField === "conn" ? (
                  <Check className="w-3.5 h-3.5 text-[#10B981]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedField === "conn" ? "Copied" : "Copy URI"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 font-mono text-xs pt-2">
              <div>
                <span className="text-[10px] text-[var(--text-muted)] block">HOST</span>
                <span className="text-[var(--text-primary)]">{db.host}</span>
              </div>
              <div>
                <span className="text-[10px] text-[var(--text-muted)] block">PORT</span>
                <span className="text-[var(--text-primary)]">{db.port}</span>
              </div>
              <div>
                <span className="text-[10px] text-[var(--text-muted)] block">DATABASE</span>
                <span className="text-[var(--text-primary)]">{db.dbName}</span>
              </div>
              <div>
                <span className="text-[10px] text-[var(--text-muted)] block">USER</span>
                <span className="text-[var(--text-primary)]">{db.username}</span>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Attach to Project */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Attach to Project
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Injects this instance&apos;s <code className="font-mono text-[#10B981]">DATABASE_URL</code> into the selected service.
              </p>
              {projects.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  No projects available to attach.
                </p>
              ) : (
                <div className="flex gap-2">
                  <select
                    value={selectedProjectId}
                    onChange={(e) => setSelectedProjectId(e.target.value)}
                    className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleAttach}
                    disabled={attaching}
                    className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {attaching ? "Attaching..." : "Attach"}
                  </button>
                </div>
              )}
            </section>

            {/* MinIO Backups */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  MinIO Snapshots
                </h2>
                <button
                  type="button"
                  onClick={handleBackup}
                  disabled={backingUp}
                  className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 font-mono text-xs cursor-pointer disabled:opacity-50"
                >
                  <HardDriveDownload className="w-3.5 h-3.5 text-[#10B981]" />
                  <span>{backingUp ? "Snapshotting..." : "Create MinIO Snapshot"}</span>
                </button>
              </div>

              {!db.backups || db.backups.length === 0 ? (
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  No snapshots created yet.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                  {db.backups.map((b) => (
                    <div
                      key={b.id}
                      className="px-3.5 py-2.5 flex items-center justify-between font-mono text-xs"
                    >
                      <span className="truncate text-[var(--text-primary)]">
                        {b.storageKey}
                      </span>
                      <span className="text-[var(--text-muted)] shrink-0">
                        {b.sizeMb.toFixed(2)} MB
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </ConsoleShell>
  );
}
