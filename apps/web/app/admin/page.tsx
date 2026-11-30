"use client";

import { useCallback, useEffect, useState } from "react";
import { Shield, Users, Boxes, Database, HardDrive, AlertCircle } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { api } from "../../lib/api";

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

export default function AdminPage() {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setErrorMsg("");
    try {
      const [ovRes, usersRes] = await Promise.all([
        api.get<AdminOverview>("/admin/overview"),
        api.get<AdminUserRow[]>("/admin/users"),
      ]);
      setOverview(ovRes.data);
      setUsers(usersRes.data);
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

  return (
    <ConsoleShell breadcrumb="Platform Admin">
      <div className="space-y-8">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            PLATFORM OPERATIONS
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.75rem, 3vw, 2.35rem)", letterSpacing: "-0.03em" }}
          >
            Admin <span className="font-serif italic font-normal text-[#10B981]">Control</span> Plane.
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Monitor cluster usage, revenue, and manage user account access.
          </p>
        </section>

        {errorMsg && (
          <div className="flex items-center gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-mono text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {overview && (
          <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="font-mono text-[10px] uppercase tracking-wider">Users</span>
                <Users className="w-3.5 h-3.5 text-[#10B981]" />
              </div>
              <p className="font-mono text-2xl font-bold text-[var(--text-primary)] mt-1">
                {overview.users.total}
              </p>
              <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                {overview.users.active} active · {overview.users.suspended} suspended
              </p>
            </div>

            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="font-mono text-[10px] uppercase tracking-wider">Projects</span>
                <Boxes className="w-3.5 h-3.5 text-[#10B981]" />
              </div>
              <p className="font-mono text-2xl font-bold text-[var(--text-primary)] mt-1">
                {overview.projects.total}
              </p>
              <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                {overview.deployments.ready} ready · {overview.deployments.failed} failed
              </p>
            </div>

            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="font-mono text-[10px] uppercase tracking-wider">Infra</span>
                <Database className="w-3.5 h-3.5 text-[#10B981]" />
              </div>
              <p className="font-mono text-2xl font-bold text-[var(--text-primary)] mt-1">
                {overview.databases + overview.buckets}
              </p>
              <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                {overview.databases} DBs · {overview.buckets} buckets
              </p>
            </div>

            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between text-[var(--text-muted)]">
                <span className="font-mono text-[10px] uppercase tracking-wider">ETB Revenue</span>
                <HardDrive className="w-3.5 h-3.5 text-[#10B981]" />
              </div>
              <p className="font-mono text-2xl font-bold text-[#10B981] mt-1">
                {overview.revenueEtb.toLocaleString()} ETB
              </p>
              <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                Verified Chapa settlements
              </p>
            </div>
          </section>
        )}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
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
                      <td className="px-6 py-3">
                        <p className="font-display font-semibold text-[var(--text-primary)]">
                          {u.firstName} {u.lastName}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">{u.email}</p>
                      </td>
                      <td className="px-6 py-3 text-[var(--text-muted)]">{u.role}</td>
                      <td className="px-6 py-3">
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
                      <td className="px-6 py-3 text-[var(--text-muted)]">
                        {u._count.projects} apps · {u._count.databases} DBs · {u._count.buckets} buckets
                      </td>
                      <td className="px-6 py-3 text-right">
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
      </div>
    </ConsoleShell>
  );
}
