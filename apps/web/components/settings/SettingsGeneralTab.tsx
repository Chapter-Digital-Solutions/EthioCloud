"use client";

import { useState, FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  LogOut,
  Trash2,
  User,
  Building2,
} from "lucide-react";
import { api, clearClientSessionStorage, getApiErrorMessage } from "../../lib/api";
import { useLanguage } from "../../lib/i18n";

export interface SettingsProfile {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string | null;
  defaultOrganizationId?: string | null;
  hasPassword: boolean;
  linkedProviders: string[];
  githubAccountId?: string | null;
  twoFactorEnabled?: boolean;
  emailVerified?: boolean;
}

export interface SettingsOrg {
  id: string;
  name: string;
  slug: string;
  role: string;
  ownerId: string;
  require2fa?: boolean;
  webhookUrl?: string | null;
  webhookEvents?: string[];
}

export function SettingsGeneralTab({
  profile,
  orgs,
  activeOrg,
  isSoleOwner,
  onRefresh,
}: {
  profile: SettingsProfile;
  orgs: SettingsOrg[];
  activeOrg: SettingsOrg | null;
  isSoleOwner: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [firstName, setFirstName] = useState(profile.firstName || "");
  const [lastName, setLastName] = useState(profile.lastName || "");
  const [avatarUrl] = useState(profile.avatarUrl || "");
  const [defaultOrgId, setDefaultOrgId] = useState(
    profile.defaultOrganizationId || activeOrg?.id || "",
  );
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState("");
  const [profileErr, setProfileErr] = useState("");

  const [orgName, setOrgName] = useState(activeOrg?.name || "");
  const [orgSlug, setOrgSlug] = useState(activeOrg?.slug || "");
  const [savingOrg, setSavingOrg] = useState(false);
  const [orgMsg, setOrgMsg] = useState("");
  const [orgErr, setOrgErr] = useState("");
  const [copiedId, setCopiedId] = useState(false);

  const [leaving, setLeaving] = useState(false);
  const [deleteOrgConfirm, setDeleteOrgConfirm] = useState("");
  const [deletingOrg, setDeletingOrg] = useState(false);
  const [deleteAccountConfirm, setDeleteAccountConfirm] = useState("");
  const [deleteAccountPassword, setDeleteAccountPassword] = useState("");
  const [deleteAccountCode, setDeleteAccountCode] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [dangerErr, setDangerErr] = useState("");
  const [dangerMsg, setDangerMsg] = useState("");

  const { t } = useLanguage();
  const isOwner = activeOrg?.role === "OWNER";

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) {
      setProfileErr("First and last name are required.");
      return;
    }
    setSavingProfile(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      await api.patch("/auth/profile", {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        defaultOrganizationId: defaultOrgId || undefined,
      });
      setProfileMsg(t("settings.profileUpdated"));
      await onRefresh();
    } catch (err: any) {
      setProfileErr(
        getApiErrorMessage(err, "Failed to update profile."),
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
    if (!orgName.trim()) {
      setOrgErr("Workspace name is required.");
      return;
    }
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(orgSlug.trim())) {
      setOrgErr("Slug must be 2–63 lowercase letters, numbers, or hyphens, starting with a letter or number.");
      return;
    }
    setSavingOrg(true);
    setOrgMsg("");
    setOrgErr("");
    try {
      await api.patch(`/organizations/${activeOrg.id}`, {
        name: orgName.trim(),
        slug: orgSlug.trim(),
      });
      setOrgMsg("Workspace details updated.");
      await onRefresh();
    } catch (err: any) {
      setOrgErr(
        getApiErrorMessage(err, "Failed to update workspace."),
      );
    } finally {
      setSavingOrg(false);
    }
  };

  const handleCopyWorkspaceId = async () => {
    if (!activeOrg) return;
    try {
      await navigator.clipboard.writeText(activeOrg.id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1800);
    } catch {
      setOrgErr(`Could not copy automatically. Workspace ID: ${activeOrg.id}`);
    }
  };

  const handleLeaveWorkspace = async () => {
    if (!activeOrg || isSoleOwner) return;
    if (!confirm(`Leave workspace "${activeOrg.name}"?`)) return;
    setLeaving(true);
    setDangerErr("");
    try {
      await api.post(`/organizations/${activeOrg.id}/leave`);
      localStorage.removeItem("semay_org_id");
      setDangerMsg(`Left workspace "${activeOrg.name}".`);
      await onRefresh();
    } catch (err: any) {
      setDangerErr(
        getApiErrorMessage(err, "Failed to leave workspace."),
      );
    } finally {
      setLeaving(false);
    }
  };

  const handleDeleteWorkspace = async () => {
    if (!activeOrg) return;
    if (deleteOrgConfirm.trim() !== activeOrg.name) {
      setDangerErr(`Type "${activeOrg.name}" to confirm workspace deletion.`);
      return;
    }
    setDeletingOrg(true);
    setDangerErr("");
    try {
      await api.delete(`/organizations/${activeOrg.id}`, {
        data: { confirmName: deleteOrgConfirm.trim() },
      });
      localStorage.removeItem("semay_org_id");
      setDeleteOrgConfirm("");
      setDangerMsg(`Workspace "${activeOrg.name}" deleted.`);
      await onRefresh();
    } catch (err: any) {
      setDangerErr(
        getApiErrorMessage(err, "Failed to delete workspace."),
      );
    } finally {
      setDeletingOrg(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteAccountConfirm !== "DELETE") {
      setDangerErr('Type "DELETE" to confirm account deletion.');
      return;
    }
    setDeletingAccount(true);
    setDangerErr("");
    try {
      await api.delete("/auth/account", {
        data: {
          confirm: "DELETE",
          ...(deleteAccountPassword ? { password: deleteAccountPassword } : {}),
          ...(deleteAccountCode.trim() ? { code: deleteAccountCode.trim() } : {}),
        },
      });
      clearClientSessionStorage();
      localStorage.removeItem("semay_token");
      localStorage.removeItem("semay_user");
      sessionStorage.removeItem("semay_session_only");
      window.location.assign("/register");
    } catch (err: any) {
      setDangerErr(
        getApiErrorMessage(err, "Failed to delete account."),
      );
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Personal Profile */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            {t("settings.profile")}
          </h2>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <div className="h-14 w-14 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-canvas)] overflow-hidden flex items-center justify-center text-sm font-bold text-[var(--text-primary)]">
              {avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={avatarUrl}
                  alt="Avatar"
                  className="h-full w-full object-cover"
                />
              ) : (
                `${firstName?.[0] || "U"}${lastName?.[0] || ""}`.toUpperCase()
              )}
            </div>
            <div className="min-w-0 space-y-1">
              {/* The signed-in email, stated plainly — not buried in a form. */}
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {profile.firstName} {profile.lastName}
              </p>
              <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-[var(--text-primary)] break-all">
                <span>{profile.email}</span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-sans text-[12px] font-medium ${
                    profile.emailVerified
                      ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                      : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                  }`}
                >
                  {profile.emailVerified
                    ? t("settings.emailVerified")
                    : t("settings.emailUnverified")}
                </span>
              </p>
              {activeOrg && (
                <p className="text-xs text-[var(--text-muted)]">
                  {t("settings.yourRole")}:{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {activeOrg.role}
                  </span>{" "}
                  · {activeOrg.name}
                </p>
              )}
              <p className="text-xs text-[var(--text-muted)] max-w-sm">
                {avatarUrl ? t("settings.avatarFrom") : t("settings.noAvatar")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t("settings.firstName")}
              </label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#10B981]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t("settings.lastName")}
              </label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#10B981]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t("settings.email")}
              </label>
              <input
                type="email"
                readOnly
                aria-readonly="true"
                value={profile.email}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 font-mono text-sm text-[var(--text-primary)]"
              />
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                {t("settings.emailNote")}
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                {t("settings.defaultWorkspace")}
              </label>
              <select
                value={defaultOrgId}
                onChange={(e) => setDefaultOrgId(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#10B981]"
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {profileErr && <p className="text-xs text-red-400">{profileErr}</p>}
          {profileMsg && (
            <p className="text-xs text-emerald-400">{profileMsg}</p>
          )}

          <button
            type="submit"
            disabled={savingProfile}
            className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
          >
            {savingProfile ? t("common.saving") : t("settings.saveProfile")}
          </button>
        </form>
      </section>

      {/* Workspace / Team Info */}
      {activeOrg && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                {t("settings.workspaceIdentity")}
              </h2>
            </div>
            <button
              type="button"
              onClick={handleCopyWorkspaceId}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {copiedId ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedId ? t("settings.copiedWorkspaceId") : t("settings.copyWorkspaceId")}</span>
            </button>
          </div>

          <form onSubmit={handleSaveWorkspace} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t("settings.workspaceName")}
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] disabled:opacity-60"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  {t("settings.slug")}
                </label>
                <input
                  type="text"
                  disabled={!isOwner}
                  value={orgSlug}
                  onChange={(e) => setOrgSlug(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-sm text-[var(--text-primary)] disabled:opacity-60"
                />
              </div>
            </div>

            {orgErr && <p className="text-xs text-red-400">{orgErr}</p>}
            {orgMsg && <p className="text-xs text-emerald-400">{orgMsg}</p>}

            {isOwner && (
              <button
                type="submit"
                disabled={savingOrg}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {savingOrg ? t("common.saving") : t("settings.saveWorkspace")}
              </button>
            )}
          </form>
        </section>
      )}

      {/* Danger Zone */}
      <section className="rounded-md border border-red-500/30 bg-red-500/5 p-6 space-y-5">
        <div className="flex items-center gap-2 text-red-400">
          <AlertTriangle className="w-4 h-4" />
          <h2 className="font-display text-base font-semibold">{t("settings.danger")}</h2>
        </div>

        {dangerErr && <p className="text-xs text-red-400">{dangerErr}</p>}
        {dangerMsg && <p className="text-xs text-emerald-400">{dangerMsg}</p>}

        {activeOrg && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-red-500/20 pb-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {t("settings.leaveWorkspace")}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {isSoleOwner
                  ? "Disabled because you are the sole Owner of this workspace."
                  : `Revoke your own membership from "${activeOrg.name}".`}
              </p>
            </div>
            <button
              type="button"
              disabled={isSoleOwner || leaving}
              onClick={handleLeaveWorkspace}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-red-500/40 text-xs font-medium text-red-400 hover:bg-red-500/10 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{leaving ? t("teams.leaving") : t("settings.leaveWorkspace")}</span>
            </button>
          </div>
        )}

        {activeOrg && isOwner && (
          <div className="space-y-3 border-b border-red-500/20 pb-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                {t("settings.deleteWorkspace")}
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                All projects, custom domains, and databases must be deleted or
                transferred before deleting{" "}
                <strong className="text-[var(--text-primary)]">
                  {activeOrg.name}
                </strong>
                .
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={deleteOrgConfirm}
                onChange={(e) => setDeleteOrgConfirm(e.target.value)}
                placeholder={`Type "${activeOrg.name}"`}
                className="h-8 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={deletingOrg || deleteOrgConfirm.trim() !== activeOrg.name}
                onClick={handleDeleteWorkspace}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-red-600 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingOrg ? "Deleting..." : t("settings.deleteWorkspace")}</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div>
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {t("settings.deleteAccount")}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Permanently delete your account and revoke all active sessions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="password"
              value={deleteAccountPassword}
              onChange={(e) => setDeleteAccountPassword(e.target.value)}
              placeholder="Current password"
              autoComplete="current-password"
              className="h-8 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={deleteAccountCode}
              onChange={(e) => setDeleteAccountCode(e.target.value)}
              placeholder="2FA / backup code (if enabled)"
              className="h-8 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={deleteAccountConfirm}
              onChange={(e) => setDeleteAccountConfirm(e.target.value)}
              placeholder='Type "DELETE"'
              className="h-8 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={deletingAccount || deleteAccountConfirm !== "DELETE"}
              onClick={handleDeleteAccount}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-red-600 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingAccount ? "Deleting..." : "Delete Account"}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
