"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Shield,
  AlertCircle,
  DatabaseBackup,
  Plus,
  RotateCcw,
  Loader2,
  CheckCircle2,
  X,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface AdminOverview {
  users: { total: number; active: number; suspended: number };
  projects: { total: number; active: number };
  deployments: { total: number; ready: number; failed: number };
  databases: number;
  buckets: number;
  revenueEtb: number;
}

interface AdminUserRow {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: string;
  status: string;
  emailVerified: boolean;
  createdAt: string;
  _count: { projects: number; databases: number; buckets: number };
}

interface PlatformBackupRow {
  key: string;
  sizeBytes: number;
  lastModified: string;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [backups, setBackups] = useState<PlatformBackupRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<PlatformBackupRow | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState("");
  const [restoring, setRestoring] = useState(false);

  const loadAdminData = useCallback(async () => {
    setErrorMsg("");
    try {
      const [ovRes, usersRes, backupsRes] = await Promise.all([
        api.get<AdminOverview>("/admin/overview"),
        api.get<AdminUserRow[]>("/admin/users"),
        api.get<PlatformBackupRow[]>("/admin/backups").catch(() => ({ data: [] as PlatformBackupRow[] })),
      ]);
      setOverview(ovRes.data);
      setUsers(usersRes.data);
      setBackups(Array.isArray(backupsRes.data) ? backupsRes.data : []);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Admin privileges required to view platform controls.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const rawUser = localStorage.getItem("user");
    if (!rawUser) {
      window.location.href = "/login";
      return;
    }
    loadAdminData();
  }, [loadAdminData]);

  const toggleUserStatus = async (u: AdminUserRow) => {
    const nextStatus = u.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
    setUpdatingId(u.id);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await api.patch(`/admin/users/${u.id}/status`, { status: nextStatus });
      await loadAdminData();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to update user status.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await api.post<{ key: string; sizeMb: number }>("/admin/backups");
      setSuccessMsg(
        `Platform backup created: ${res.data.key} (${res.data.sizeMb} MB).`,
      );
      await loadAdminData();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to create platform backup.");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreTarget || restoreConfirmText !== "RESTORE") return;
    setRestoring(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await api.post<{ restored: boolean; key: string; bytes: number }>(
        "/admin/backups/restore",
        { key: restoreTarget.key, confirm: "RESTORE" },
      );
      setSuccessMsg(
        `Platform database restored from ${res.data.key} (${formatBytes(res.data.bytes)}).`,
      );
      setRestoreTarget(null);
      setRestoreConfirmText("");
      await loadAdminData();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to restore platform backup.");
    } finally {
      setRestoring(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Platform Admin">
      <PageContainer>
        <div className="space-y-8">
          <PageHeader
            title="Platform Admin"
            description="Monitor cluster usage, revenue, user access, and platform disaster recovery backups."
          />

          {errorMsg && (
            <div className="flex items-center gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="flex items-center justify-between gap-2 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{successMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => setSuccessMsg("")}
                className="text-[#10B981]/80 hover:text-[#10B981] cursor-pointer"
                aria-label="Dismiss"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {overview && (
            <section className="grid grid-cols-2 md:grid-cols-4 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)]">
              <StatCard
                label="Users"
                value={overview.users.total}
                sublabel={`${overview.users.active} active · ${overview.users.suspended} suspended`}
              />
              <StatCard
                label="Projects"
                value={overview.projects.total}
                sublabel={`${overview.deployments.ready} ready · ${overview.deployments.failed} failed`}
              />
              <StatCard
                label="Infrastructure"
                value={overview.databases + overview.buckets}
                sublabel={`${overview.databases} DBs · ${overview.buckets} buckets`}
              />
              <StatCard
                label="ETB Revenue"
                value={`${overview.revenueEtb.toLocaleString()} ETB`}
                sublabel="Verified ETB settlements"
              />
            </section>
          )}

          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[var(--text-muted)]" />
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Registered Accounts
                </h2>
              </div>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {users.length} accounts
              </span>
            </div>

            {loading ? (
              <div className="p-6 font-mono text-xs text-[var(--text-muted)]">
                Loading platform accounts...
              </div>
            ) : users.length === 0 ? (
              <div className="p-6 font-mono text-xs text-[var(--text-muted)]">
                No accounts found.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    <tr>
                      <th className="px-6 py-3">User</th>
                      <th className="px-6 py-3">Role</th>
                      <th className="px-6 py-3">Status</th>
                      <th className="px-6 py-3">Resources</th>
                      <th className="px-6 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="px-6 py-3.5">
                          <p className="font-display font-semibold text-[var(--text-primary)]">
                            {u.firstName} {u.lastName}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">{u.email}</p>
                        </td>
                        <td className="px-6 py-3.5 text-[var(--text-muted)]">{u.role}</td>
                        <td className="px-6 py-3.5">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] border ${
                              u.status === "ACTIVE"
                                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                            }`}
                          >
                            {u.status}
                          </span>
                        </td>
                        <td className="px-6 py-3.5 text-[var(--text-muted)]">
                          {u._count.projects} apps · {u._count.databases} DBs · {u._count.buckets} buckets
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <button
                            type="button"
                            disabled={updatingId === u.id || u.role === "ADMIN"}
                            onClick={() => toggleUserStatus(u)}
                            className={`px-3 py-1 rounded text-[11px] border cursor-pointer disabled:opacity-40 ${
                              u.status === "SUSPENDED"
                                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                            }`}
                          >
                            {u.status === "SUSPENDED" ? "Activate" : "Suspend"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Platform Disaster Recovery Backups */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
            <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <DatabaseBackup className="w-4 h-4 text-[#0EA5E9] shrink-0" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                    Platform Disaster Recovery Backups
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Automated 24h &amp; manual PostgreSQL snapshots stored in MinIO (semay-platform-backups).
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={creatingBackup || loading}
                onClick={handleCreateBackup}
                className="semay-btn-primary h-8 px-3.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
              >
                {creatingBackup ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                {creatingBackup ? "Backing up..." : "Create backup now"}
              </button>
            </div>

            {loading ? (
              <div className="p-6 font-mono text-xs text-[var(--text-muted)]">
                Loading platform backups...
              </div>
            ) : backups.length === 0 ? (
              <div className="p-6 text-xs text-[var(--text-muted)]">
                No platform backups found yet. Click &ldquo;Create backup now&rdquo; to take an immediate snapshot.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[var(--border-hairline)] text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                    <tr>
                      <th className="px-6 py-3">Snapshot Key</th>
                      <th className="px-6 py-3">Size</th>
                      <th className="px-6 py-3">Created</th>
                      <th className="px-6 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {backups.map((b) => (
                      <tr key={b.key}>
                        <td className="px-6 py-3.5 font-mono text-[11px] text-[var(--text-primary)]">
                          {b.key}
                        </td>
                        <td className="px-6 py-3.5 font-mono text-[11px] text-[var(--text-muted)]">
                          {formatBytes(b.sizeBytes)}
                        </td>
                        <td
                          className="px-6 py-3.5 text-[var(--text-muted)]"
                          title={b.lastModified ? formatFullDate(b.lastModified) : undefined}
                        >
                          {b.lastModified ? formatRelativeTime(b.lastModified) : "—"}
                        </td>
                        <td className="px-6 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setRestoreTarget(b);
                              setRestoreConfirmText("");
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-medium border border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Restore Confirmation Modal */}
        {restoreTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-md rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-rose-400">
                    Irreversible Action
                  </span>
                  <h3 className="font-display text-base font-semibold text-[var(--text-primary)] mt-1">
                    Restore Platform Database
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRestoreTarget(null);
                    setRestoreConfirmText("");
                  }}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="text-xs text-[var(--text-muted)]">
                This will overwrite the live platform PostgreSQL database with snapshot{" "}
                <span className="font-mono text-[var(--text-primary)]">{restoreTarget.key}</span>{" "}
                ({formatBytes(restoreTarget.sizeBytes)}). Type{" "}
                <span className="font-mono font-semibold text-rose-400">RESTORE</span> below to confirm.
              </p>

              <input
                type="text"
                value={restoreConfirmText}
                onChange={(e) => setRestoreConfirmText(e.target.value)}
                placeholder="Type RESTORE to confirm"
                className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-rose-400"
              />

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setRestoreTarget(null);
                    setRestoreConfirmText("");
                  }}
                  className="semay-btn-secondary h-9 px-4 rounded-md text-xs font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={restoreConfirmText !== "RESTORE" || restoring}
                  onClick={handleRestoreBackup}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-rose-500 text-white font-semibold text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {restoring ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  {restoring ? "Restoring..." : "Restore database"}
                </button>
              </div>
            </div>
          </div>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
