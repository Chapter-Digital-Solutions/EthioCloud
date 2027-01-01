"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
import {
  AdminAnnouncementRow,
  AdminAuditRow,
  AdminPlanRow,
  AdminProjectRow,
  AdminReportPayload,
  AdminSubscriptionRow,
  AdminSystemConfig,
  AdminTicketRow,
  AuditAndConfigPanel,
  BillingAdminPanel,
  HealthAndResourcesPanel,
  PlatformResourcesPayload,
  ProjectOversightPanel,
  ReportsPanel,
  ServiceHealthPayload,
  SupportAndAnnouncementsPanel,
} from "../../components/admin/AdminOpsPanels";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface AdminOverview {
  users: { total: number; active: number; suspended: number };
  projects: { total: number; active: number };
  deployments: { total: number; ready: number; failed: number };
  databases: number;
  buckets: number;
  revenueEtb: number;
  openTickets?: number;
  activeAnnouncements?: number;
  activeSubscriptions?: number;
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

type AdminTab =
  | "overview"
  | "users"
  | "billing"
  | "support"
  | "audit"
  | "reports";

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminPage() {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [health, setHealth] = useState<ServiceHealthPayload | null>(null);
  const [resources, setResources] = useState<PlatformResourcesPayload | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [projects, setProjects] = useState<AdminProjectRow[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [plans, setPlans] = useState<AdminPlanRow[]>([]);
  const [subscriptions, setSubscriptions] = useState<AdminSubscriptionRow[]>([]);
  const [tickets, setTickets] = useState<AdminTicketRow[]>([]);
  const [announcements, setAnnouncements] = useState<AdminAnnouncementRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditRow[]>([]);
  const [auditCategory, setAuditCategory] = useState("ALL");
  const [systemConfig, setSystemConfig] = useState<AdminSystemConfig | null>(null);
  const [report, setReport] = useState<AdminReportPayload | null>(null);
  const [backups, setBackups] = useState<PlatformBackupRow[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<PlatformBackupRow | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState("");
  const [restoring, setRestoring] = useState(false);
  const [verifyingKey, setVerifyingKey] = useState<string | null>(null);

  const loadCore = useCallback(async () => {
    setErrorMsg("");
    try {
      const [
        ovRes,
        usersRes,
        healthRes,
        resRes,
        projRes,
        plansRes,
        subsRes,
        ticketsRes,
        annRes,
        cfgRes,
        backupsRes,
      ] = await Promise.all([
        api.get<AdminOverview>("/admin/overview"),
        api.get<AdminUserRow[]>("/admin/users"),
        api.get<ServiceHealthPayload>("/admin/health").catch(() => ({ data: null })),
        api.get<PlatformResourcesPayload>("/admin/resources").catch(() => ({ data: null })),
        api.get<AdminProjectRow[]>("/admin/projects").catch(() => ({ data: [] as AdminProjectRow[] })),
        api.get<AdminPlanRow[]>("/admin/plans").catch(() => ({ data: [] as AdminPlanRow[] })),
        api.get<AdminSubscriptionRow[]>("/admin/subscriptions").catch(() => ({ data: [] as AdminSubscriptionRow[] })),
        api.get<AdminTicketRow[]>("/admin/support").catch(() => ({ data: [] as AdminTicketRow[] })),
        api.get<AdminAnnouncementRow[]>("/admin/announcements").catch(() => ({ data: [] as AdminAnnouncementRow[] })),
        api.get<AdminSystemConfig>("/admin/settings").catch(() => ({ data: null })),
        api.get<PlatformBackupRow[]>("/admin/backups").catch(() => ({ data: [] as PlatformBackupRow[] })),
      ]);
      setOverview(ovRes.data);
      setUsers(usersRes.data);
      setHealth(healthRes.data);
      setResources(resRes.data);
      setProjects(Array.isArray(projRes.data) ? projRes.data : []);
      setPlans(Array.isArray(plansRes.data) ? plansRes.data : []);
      setSubscriptions(Array.isArray(subsRes.data) ? subsRes.data : []);
      setTickets(Array.isArray(ticketsRes.data) ? ticketsRes.data : []);
      setAnnouncements(Array.isArray(annRes.data) ? annRes.data : []);
      setSystemConfig(cfgRes.data);
      setBackups(Array.isArray(backupsRes.data) ? backupsRes.data : []);
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Super Admin privileges required to view platform controls."));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAuditLogs = useCallback(async (category: string) => {
    try {
      const res = await api.get<AdminAuditRow[]>("/admin/audit-logs", {
        params: category !== "ALL" ? { category } : {},
      });
      setAuditLogs(Array.isArray(res.data) ? res.data : []);
    } catch {}
  }, []);

  const loadReport = useCallback(async () => {
    setBusyId("report");
    try {
      const res = await api.get<AdminReportPayload>("/admin/reports");
      setReport(res.data);
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to generate report."));
    } finally {
      setBusyId(null);
    }
  }, []);

  useEffect(() => {
    const rawUser = localStorage.getItem("user");
    if (!rawUser) {
      window.location.href = "/login";
      return;
    }
    try {
      const parsed = JSON.parse(rawUser);
      if (parsed?.role !== "SUPER_ADMIN") {
        window.location.href = "/dashboard";
        return;
      }
    } catch {
      window.location.href = "/login";
      return;
    }

    const initialTab = new URLSearchParams(window.location.search).get("tab");
    if (
      initialTab &&
      ["overview", "users", "billing", "support", "audit", "reports"].includes(initialTab)
    ) {
      setTab(initialTab as AdminTab);
      if (initialTab === "reports") void loadReport();
    }

    const onTabChange = (ev: Event) => {
      const next =
        (ev as CustomEvent<string>)?.detail ||
        new URLSearchParams(window.location.search).get("tab") ||
        "overview";
      if (["overview", "users", "billing", "support", "audit", "reports"].includes(next)) {
        setTab(next as AdminTab);
        if (next === "reports") void loadReport();
        if (next === "audit") void loadAuditLogs("ALL");
      }
    };
    window.addEventListener("semay-admin-tab-change", onTabChange);

    void loadCore();
    void loadAuditLogs("ALL");
    return () => window.removeEventListener("semay-admin-tab-change", onTabChange);
  }, [loadCore, loadAuditLogs, loadReport]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        `${u.firstName} ${u.lastName}`.toLowerCase().includes(q),
    );
  }, [users, userSearch]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.owner?.email || "").toLowerCase().includes(q),
    );
  }, [projects, projectSearch]);

  const toggleUserStatus = async (u: AdminUserRow) => {
    const nextStatus = u.status === "SUSPENDED" ? "ACTIVE" : "SUSPENDED";
    setBusyId(u.id);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await api.patch(`/admin/users/${u.id}/status`, { status: nextStatus });
      setSuccessMsg(`${u.email} is now ${nextStatus}.`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update user status."));
    } finally {
      setBusyId(null);
    }
  };

  const verifyUserEmail = async (u: AdminUserRow) => {
    setBusyId(u.id);
    setErrorMsg("");
    try {
      await api.patch(`/admin/users/${u.id}/verify`);
      setSuccessMsg(`Verified email for ${u.email}.`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to verify user email."));
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateProject = async (
    id: string,
    patch: { status?: "ACTIVE" | "STOPPED"; archived?: boolean },
  ) => {
    setBusyId(id);
    setErrorMsg("");
    try {
      await api.patch(`/admin/projects/${id}/status`, patch);
      setSuccessMsg("Project oversight status updated.");
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update project."));
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePlan = async (
    planId: string,
    patch: { priceEtb: number; maxProjects: number; maxMemoryMb: number },
  ) => {
    setBusyId(planId);
    setErrorMsg("");
    try {
      await api.patch(`/admin/plans/${planId}`, patch);
      setSuccessMsg(`Plan '${planId}' updated.`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update plan."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreatePlan = async (dto: {
    id: string;
    name: string;
    priceEtb: number;
    maxProjects: number;
    maxMemoryMb: number;
    maxCpu: number;
    maxStorageMb: number;
    maxDatabases: number;
    description?: string;
  }) => {
    setBusyId("create-plan");
    setErrorMsg("");
    try {
      await api.post("/admin/plans", dto);
      setSuccessMsg(`Created plan '${dto.name}' (${dto.id}).`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to create plan."));
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateSubscription = async (
    id: string,
    patch: { planId?: string; status?: "ACTIVE" | "PAST_DUE" | "CANCELLED" },
  ) => {
    setBusyId(id);
    setErrorMsg("");
    try {
      await api.patch(`/admin/subscriptions/${id}`, patch);
      setSuccessMsg("Subscription updated.");
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update subscription."));
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateTicket = async (
    id: string,
    status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED",
    resolutionNote?: string,
  ) => {
    setBusyId(id);
    setErrorMsg("");
    try {
      await api.patch(`/admin/support/${id}`, { status, resolutionNote });
      setSuccessMsg("Support ticket updated and user notified.");
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update support ticket."));
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateAnnouncement = async (dto: {
    title: string;
    message: string;
    severity: string;
  }) => {
    setBusyId("new-announcement");
    setErrorMsg("");
    try {
      await api.post("/admin/announcements", dto);
      setSuccessMsg("Announcement published.");
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to publish announcement."));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleAnnouncement = async (id: string, active: boolean) => {
    setBusyId(id);
    try {
      await api.patch(`/admin/announcements/${id}`, { active });
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to update announcement."));
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteAnnouncement = async (id: string) => {
    setBusyId(id);
    try {
      await api.delete(`/admin/announcements/${id}`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to delete announcement."));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveSystemConfig = async (next: AdminSystemConfig) => {
    setBusyId("config");
    setErrorMsg("");
    try {
      const res = await api.patch<AdminSystemConfig>("/admin/settings", next);
      setSystemConfig(res.data);
      setSuccessMsg("System configuration saved.");
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to save system configuration."));
    } finally {
      setBusyId(null);
    }
  };

  const handleExportReportCsv = async () => {
    try {
      const res = await api.get("/admin/reports/export", { responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `semay-admin-report-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to export report CSV."));
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await api.post<{ key: string; sizeMb: number }>("/admin/backups");
      setSuccessMsg(`Platform backup created: ${res.data.key} (${res.data.sizeMb} MB).`);
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to create platform backup."));
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyBackup = async (key: string) => {
    setVerifyingKey(key);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await api.post<{
        valid: boolean;
        key: string;
        bytes: number;
        sha256: string;
        reason: string;
      }>("/admin/backups/verify", { key });
      if (res.data.valid) {
        setSuccessMsg(
          `Verified ${res.data.key} (${formatBytes(res.data.bytes)}, sha256=${res.data.sha256.slice(0, 12)}...): ${res.data.reason}`,
        );
      } else {
        setErrorMsg(res.data.reason || `Integrity check failed for ${key}.`);
      }
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to verify platform backup."));
    } finally {
      setVerifyingKey(null);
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
      setSuccessMsg(`Platform database restored from ${res.data.key} (${formatBytes(res.data.bytes)}).`);
      setRestoreTarget(null);
      setRestoreConfirmText("");
      await loadCore();
    } catch (err: unknown) {
      setErrorMsg(getApiErrorMessage(err, "Failed to restore platform backup."));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Super Admin">
      <PageContainer>
        <div className="space-y-6">
          <PageHeader
            title="Super Admin Console"
            description="Centralized platform operations: users, project oversight, subscriptions, support, service health, audit logs, and DR backups."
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
                sublabel={`${overview.databases} DBs · ${overview.buckets} buckets · ${overview.openTickets ?? 0} open tickets`}
              />
              <StatCard
                label="ETB Revenue"
                value={`${overview.revenueEtb.toLocaleString()} ETB`}
                sublabel={`${overview.activeSubscriptions ?? 0} active subs · ${overview.activeAnnouncements ?? 0} banners`}
              />
            </section>
          )}

          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-1.5 border-b border-[var(--border-hairline)] pb-3">
            {[
              { id: "overview", label: "Health & Resources" },
              { id: "users", label: "Users & Projects" },
              { id: "billing", label: "Plans & Subscriptions" },
              { id: "support", label: "Support & Announcements" },
              { id: "audit", label: "Audit Logs, Config & DR" },
              { id: "reports", label: "Reports & Analytics" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  const nextTab = item.id as AdminTab;
                  setTab(nextTab);
                  if (typeof window !== "undefined") {
                    const url = `/admin?tab=${nextTab}`;
                    window.history.replaceState(null, "", url);
                    window.dispatchEvent(
                      new CustomEvent("semay-admin-tab-change", { detail: nextTab }),
                    );
                  }
                  if (nextTab === "reports" && !report) void loadReport();
                  if (nextTab === "audit") void loadAuditLogs(auditCategory);
                }}
                className={`h-8 px-3 rounded-md text-xs font-medium cursor-pointer border transition-colors ${
                  tab === item.id
                    ? "border-[#0EA5E9]/40 bg-[#0EA5E9]/15 text-[var(--text-primary)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab === "overview" && (
            <HealthAndResourcesPanel
              health={health}
              resources={resources}
              onRefresh={loadCore}
              busy={loading}
            />
          )}

          {tab === "users" && (
            <div className="space-y-6">
              <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
                <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-[var(--text-muted)]" />
                    <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                      User Management ({filteredUsers.length})
                    </h2>
                  </div>
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Filter users by email or name..."
                    className="h-8 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] w-full sm:w-64"
                  />
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left font-mono text-xs">
                    <thead className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      <tr>
                        <th className="px-6 py-3">User</th>
                        <th className="px-6 py-3">Role</th>
                        <th className="px-6 py-3">Status</th>
                        <th className="px-6 py-3">Resources</th>
                        <th className="px-6 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]">
                      {filteredUsers.map((u) => (
                        <tr key={u.id}>
                          <td className="px-6 py-3.5">
                            <p className="font-display font-semibold text-[var(--text-primary)]">
                              {u.firstName} {u.lastName}
                            </p>
                            <p className="text-[11px] text-[var(--text-muted)]">
                              {u.email} · {u.emailVerified ? "verified" : "unverified"}
                            </p>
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
                          <td className="px-6 py-3.5 text-right space-x-2">
                            {!u.emailVerified && (
                              <button
                                type="button"
                                disabled={busyId === u.id}
                                onClick={() => verifyUserEmail(u)}
                                className="px-2.5 py-1 rounded text-[11px] border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 text-[#0EA5E9] cursor-pointer disabled:opacity-40"
                              >
                                Verify
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busyId === u.id || u.role === "SUPER_ADMIN"}
                              onClick={() => toggleUserStatus(u)}
                              className={`px-3 py-1 rounded text-[11px] border cursor-pointer disabled:opacity-40 ${
                                u.status === "SUSPENDED"
                                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                  : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                              }`}
                            >
                              {u.status === "SUSPENDED" ? "Restore" : "Suspend"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <ProjectOversightPanel
                projects={filteredProjects}
                search={projectSearch}
                onSearchChange={setProjectSearch}
                onUpdateProject={handleUpdateProject}
                busyId={busyId}
              />
            </div>
          )}

          {tab === "billing" && (
            <BillingAdminPanel
              plans={plans}
              subscriptions={subscriptions}
              onSavePlan={handleSavePlan}
              onCreatePlan={handleCreatePlan}
              onUpdateSubscription={handleUpdateSubscription}
              busyId={busyId}
            />
          )}

          {tab === "support" && (
            <SupportAndAnnouncementsPanel
              tickets={tickets}
              announcements={announcements}
              onUpdateTicket={handleUpdateTicket}
              onCreateAnnouncement={handleCreateAnnouncement}
              onToggleAnnouncement={handleToggleAnnouncement}
              onDeleteAnnouncement={handleDeleteAnnouncement}
              busyId={busyId}
            />
          )}

          {tab === "audit" && (
            <div className="space-y-6">
              <AuditAndConfigPanel
                auditLogs={auditLogs}
                category={auditCategory}
                onCategoryChange={(cat) => {
                  setAuditCategory(cat);
                  void loadAuditLogs(cat);
                }}
                config={systemConfig}
                onSaveConfig={handleSaveSystemConfig}
                busy={busyId === "config"}
              />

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

                {backups.length === 0 ? (
                  <div className="p-6 text-xs text-[var(--text-muted)]">
                    No platform backups found yet.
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
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={verifyingKey === b.key}
                                  onClick={() => handleVerifyBackup(b.key)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-[11px] font-medium border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981] hover:bg-[#10B981]/20 cursor-pointer disabled:opacity-50"
                                >
                                  {verifyingKey === b.key ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="w-3 h-3" />
                                  )}
                                  Verify
                                </button>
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
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === "reports" && (
            <ReportsPanel
              report={report}
              onGenerate={loadReport}
              onDownloadCsv={handleExportReportCsv}
              busy={busyId === "report"}
            />
          )}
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
                className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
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
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-md bg-rose-500 text-white font-semibold text-xs cursor-pointer disabled:opacity-40"
                >
                  {restoring ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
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
