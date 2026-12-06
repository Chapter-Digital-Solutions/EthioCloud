"use client";

import { useEffect, useState, FormEvent } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { api, clearClientSessionStorage } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import {
  SettingsGeneralTab,
  type SettingsOrg,
  type SettingsProfile,
} from "../../components/settings/SettingsGeneralTab";
import { SettingsSecurityTab } from "../../components/settings/SettingsSecurityTab";
import { SettingsIntegrationsTab } from "../../components/settings/SettingsIntegrationsTab";
import { SettingsTeamTab } from "../../components/settings/SettingsTeamTab";
import { SettingsApiKeysTab } from "../../components/settings/SettingsApiKeysTab";
import { SettingsAuditLogsTab } from "../../components/settings/SettingsAuditLogsTab";

type SettingsTabKey =
  | "general"
  | "security"
  | "integrations"
  | "team"
  | "api-keys"
  | "audit-logs";

const TABS: Array<{
  key: SettingsTabKey;
  label: string;
  icon: typeof SettingsIcon;
}> = [
  { key: "general", label: "General", icon: SettingsIcon },
  { key: "security", label: "Authentication & Security", icon: ShieldCheck },
  { key: "integrations", label: "Git & Integrations", icon: GitBranch },
  { key: "team", label: "Team Members", icon: Users },
  { key: "api-keys", label: "API Keys", icon: KeyRound },
  { key: "audit-logs", label: "Audit Logs", icon: FileText },
];

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<SettingsTabKey>("general");
  const [profile, setProfile] = useState<SettingsProfile | null>(null);
  const [orgs, setOrgs] = useState<SettingsOrg[]>([]);
  const [activeOrg, setActiveOrg] = useState<SettingsOrg | null>(null);
  const [members, setMembers] = useState<
    Array<{
      id: string;
      role: "OWNER" | "DEVELOPER" | "VIEWER";
      user: { id: string; firstName: string; lastName: string; email: string };
    }>
  >([]);
  const [invitations, setInvitations] = useState<
    Array<{
      id: string;
      email: string;
      role: string;
      token: string;
      expiresAt: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passMsg, setPassMsg] = useState("");
  const [passErr, setPassErr] = useState("");

  const [oauthMsg, setOauthMsg] = useState("");
  const [oauthErr, setOauthErr] = useState("");

  // Team & Roles state
  const [activeOrg, setActiveOrg] = useState<{ id: string; name: string; role: string } | null>(null);
  const [members, setMembers] = useState<Array<{
    id: string;
    role: string;
    user: { id: string; firstName: string; lastName: string; email: string };
  }>>([]);
  const [invitations, setInvitations] = useState<Array<{
    id: string;
    email: string;
    role: string;
    token?: string;
  }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"DEVELOPER" | "VIEWER">("DEVELOPER");
  const [acceptToken, setAcceptToken] = useState("");
  const [newOrgName, setNewOrgName] = useState("");
  const [teamMsg, setTeamMsg] = useState("");
  const [teamErr, setTeamErr] = useState("");

  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteErr, setDeleteErr] = useState("");

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== "DELETE") {
      setDeleteErr('Type "DELETE" to confirm account deletion.');
      return;
    }
    setDeletingAccount(true);
    setDeleteErr("");
    try {
      await api.delete("/auth/account");
      clearClientSessionStorage();
      localStorage.removeItem("semay_token");
      localStorage.removeItem("semay_user");
      sessionStorage.removeItem("semay_session_only");
      window.location.assign("/register");
    } catch (err: any) {
      const m = err?.response?.data?.message;
      setDeleteErr(
        Array.isArray(m)
          ? m.join(", ")
          : m || err?.message || "Failed to delete account.",
      );
      setDeletingAccount(false);
    }
  };

      if (current) {
        localStorage.setItem("semay_org_id", current.id);
        localStorage.setItem("semay_org_role", current.role);
        const membersRes = await api.get(`/organizations/${current.id}/members`);
        setMembers(membersRes.data?.members || []);
        setInvitations(membersRes.data?.invitations || []);
      } else {
        setMembers([]);
        setInvitations([]);
      }
    } catch {
      // handled by axios interceptor if 401
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as SettingsTabKey | null;
    if (tabParam && TABS.some((t) => t.key === tabParam)) {
      setActiveTab(tabParam);
    }
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadAll();
  }, [loadAll]);

  const isSoleOwner = useMemo(() => {
    if (!activeOrg || activeOrg.role !== "OWNER") return false;
    const ownerCount = members.filter((m) => m.role === "OWNER").length;
    return ownerCount <= 1;
  }, [activeOrg, members]);

  return (
    <ConsoleShell breadcrumb="Settings">
      <PageContainer>
        <PageHeader
          title="Settings"
          description="Manage your profile, workspace identity, 2FA & active sessions, Git integrations, team RBAC, API keys, and audit logs."
        />

        {/* Tab Bar */}
        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)]">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setActiveTab(t.key);
                  window.history.replaceState(null, "", `/settings?tab=${t.key}`);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "border-[#0EA5E9] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {loading || !profile ? (
          <div className="h-64 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        ) : (
          <div className="space-y-6">
            {/* 1. Developer Profile */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
              <div>
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Developer Profile
                </h2>
                <p className="font-mono text-xs text-[var(--text-muted)] mt-0.5">
                  {profile?.email}
                </p>
              </div>

              {profileMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{profileMsg}</span>
                </div>
              )}

              {profileErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{profileErr}</span>
                </div>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      First Name
                    </label>
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Last Name
                    </label>
                    <input
                      type="text"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingProfile ? "Saving..." : "Save Profile"}
                </button>
              </form>
            </section>

            {/* 2. Password Management */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
              <div>
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Password Management
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {profile?.hasPassword
                    ? "Update your current account password."
                    : "Set a password so you can also sign in with email."}
                </p>
              </div>

              {passMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981]">
                  {passMsg}
                </div>
              )}

              {passErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
                  {passErr}
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-4">
                {profile?.hasPassword && (
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Current Password
                    </label>
                    <input
                      type="password"
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      New Password
                    </label>
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Confirm Password
                    </label>
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingPassword}
                  className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingPassword ? "Updating..." : "Update Password"}
                </button>
              </form>
            </section>

            {/* 3. Connected OAuth Providers */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Connected OAuth Providers
              </h2>

              {oauthMsg && (
                <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981]">
                  {oauthMsg}
                </div>
              )}

              {oauthErr && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
                  {oauthErr}
                </div>
              )}

              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      GitHub
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {hasGithub ? "Connected" : "Not connected"}
                    </p>
                  </div>
                  {hasGithub ? (
                    <button
                      type="button"
                      onClick={() => handleUnlink("GITHUB")}
                      className="h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-xs cursor-pointer"
                    >
                      Unlink
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleConnectOAuth("github")}
                      className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center font-mono text-xs cursor-pointer"
                    >
                      Connect
                    </button>
                  )}
                </div>

                <div className="px-4 py-3.5 flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      Google
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {hasGoogle ? "Connected" : "Not connected"}
                    </p>
                  </div>
                  {hasGoogle ? (
                    <button
                      type="button"
                      onClick={() => handleUnlink("GOOGLE")}
                      className="h-8 px-3 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-xs cursor-pointer"
                    >
                      Unlink
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleConnectOAuth("google")}
                      className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center font-mono text-xs cursor-pointer"
                    >
                      Connect
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Team & Roles */}
            <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                    Team &amp; Roles
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Active workspace:{" "}
                    <span className="font-mono text-[var(--text-primary)]">
                      {activeOrg?.name || "Personal Workspace"}
                    </span>{" "}
                    ({activeOrg?.role || "OWNER"})
                  </p>
                </div>
              </div>

              {teamMsg && (
                <div className="flex items-center gap-2 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-2 text-xs font-mono text-[#10B981]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{teamMsg}</span>
                </div>
              )}
              {teamErr && (
                <div className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-mono text-rose-400">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{teamErr}</span>
                </div>
              )}

              {/* Invite Member (OWNER only) */}
              <form onSubmit={handleInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="email"
                  required
                  disabled={!isOwner}
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.et"
                  className="sm:col-span-6 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-50"
                />
                <select
                  disabled={!isOwner}
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "DEVELOPER" | "VIEWER")}
                  className="sm:col-span-3 h-9 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="DEVELOPER">DEVELOPER</option>
                  <option value="VIEWER">VIEWER</option>
                </select>
                <button
                  type="submit"
                  disabled={!isOwner}
                  className="sm:col-span-3 h-9 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Invite Member
                </button>
              </form>

              {/* Members Table */}
              <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                {members.map((m) => (
                  <div
                    key={m.id}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                        {m.user.firstName} {m.user.lastName}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">
                        {m.user.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        disabled={!isOwner}
                        value={m.role}
                        onChange={(e) =>
                          handleChangeRole(
                            m.id,
                            e.target.value as "OWNER" | "DEVELOPER" | "VIEWER",
                          )
                        }
                        className="h-8 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <option value="OWNER">OWNER</option>
                        <option value="DEVELOPER">DEVELOPER</option>
                        <option value="VIEWER">VIEWER</option>
                      </select>
                      {isOwner && m.role !== "OWNER" && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.id)}
                          className="h-8 px-2.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 font-mono text-[11px] cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {invitations.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Pending Invitations
                  </p>
                  {invitations.map((inv) => (
                    <div
                      key={inv.id}
                      className="px-3 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between font-mono text-[11px]"
                    >
                      <span className="text-[var(--text-primary)]">
                        {inv.email} ({inv.role})
                      </span>
                      {isOwner && inv.token && (
                        <span className="text-[var(--text-muted)]">token: {inv.token}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Create New Team / Accept Invite */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-hairline)]">
                <form onSubmit={handleCreateOrg} className="flex gap-2">
                  <input
                    type="text"
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                    placeholder="New team workspace name"
                    className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
                  >
                    Create
                  </button>
                </form>

                <form onSubmit={handleAcceptInvite} className="flex gap-2">
                  <input
                    type="text"
                    value={acceptToken}
                    onChange={(e) => setAcceptToken(e.target.value)}
                    placeholder="Paste invite token"
                    className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    className="h-9 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
                  >
                    Accept
                  </button>
                </form>
              </div>
            </section>

            {/* Danger Zone: Delete Account */}
            <section className="rounded-lg border border-red-500/30 bg-red-500/[0.03] p-5 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-red-400">Danger zone</h2>
                <p className="text-xs text-[var(--text-muted)] mt-1">
                  Permanently delete your Semay account, active sessions, and owned resources. This action cannot be undone.
                </p>
              </div>

              {deleteErr && (
                <div className="flex items-center gap-2 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-md px-3 py-2">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{deleteErr}</span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  type="text"
                  value={deleteConfirm}
                  onChange={(e) => setDeleteConfirm(e.target.value)}
                  placeholder='Type "DELETE" to confirm'
                  className="sm:w-56 h-9 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  disabled={deletingAccount || deleteConfirm !== "DELETE"}
                  onClick={handleDeleteAccount}
                  className="h-9 px-4 rounded-md bg-red-600 hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  {deletingAccount ? "Deleting account..." : "Delete account"}
                </button>
              </div>
            </section>
          </div>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
