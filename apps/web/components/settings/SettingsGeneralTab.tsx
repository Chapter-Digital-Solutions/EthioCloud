"use client";

import { useState, FormEvent } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  LogOut,
  Trash2,
  Upload,
  User,
  Building2,
} from "lucide-react";
import { api, clearClientSessionStorage } from "../../lib/api";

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
  const [avatarUrl, setAvatarUrl] = useState(profile.avatarUrl || "");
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
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [dangerErr, setDangerErr] = useState("");
  const [dangerMsg, setDangerMsg] = useState("");

  const isOwner = activeOrg?.role === "OWNER";

  const handleAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512 * 1024) {
      setProfileErr("Avatar image must be smaller than 512 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setAvatarUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg("");
    setProfileErr("");
    try {
      await api.patch("/auth/profile", {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        avatarUrl: avatarUrl || undefined,
        defaultOrganizationId: defaultOrgId || undefined,
      });
      setProfileMsg("Personal profile updated.");
      await onRefresh();
    } catch (err: any) {
      setProfileErr(
        err?.response?.data?.message || "Failed to update profile.",
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveWorkspace = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrg) return;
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
        err?.response?.data?.message || "Failed to update workspace.",
      );
    } finally {
      setSavingOrg(false);
    }
  };

  const handleCopyWorkspaceId = () => {
    if (!activeOrg) return;
    navigator.clipboard.writeText(activeOrg.id);
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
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
        err?.response?.data?.message || "Failed to leave workspace.",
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
        err?.response?.data?.message || "Failed to delete workspace.",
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
      await api.delete("/auth/account");
      clearClientSessionStorage();
      localStorage.removeItem("semay_token");
      localStorage.removeItem("semay_user");
      sessionStorage.removeItem("semay_session_only");
      window.location.assign("/register");
    } catch (err: any) {
      setDangerErr(
        err?.response?.data?.message || "Failed to delete account.",
      );
      setDeletingAccount(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Personal Profile */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
        <div className="flex items-center gap-2">
          <User className="w-4 h-4 text-[#0EA5E9]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Personal Profile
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
            <label className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] cursor-pointer hover:border-[#0EA5E9]/60">
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Avatar</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleAvatarFile}
                className="hidden"
              />
            </label>
            {avatarUrl && (
              <button
                type="button"
                onClick={() => setAvatarUrl("")}
                className="text-xs text-[var(--text-muted)] hover:text-red-400"
              >
                Remove
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                First name
              </label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#0EA5E9]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Last name
              </label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#0EA5E9]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Primary email address
              </label>
              <input
                type="email"
                disabled
                value={profile.email}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 text-sm text-[var(--text-muted)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Default landing workspace
              </label>
              <select
                value={defaultOrgId}
                onChange={(e) => setDefaultOrgId(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] outline-none focus:border-[#0EA5E9]"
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
            {savingProfile ? "Saving..." : "Save Profile"}
          </button>
        </form>
      </section>

      {/* Workspace / Team Info */}
      {activeOrg && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Workspace Identity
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
              <span>{copiedId ? "Copied Workspace ID" : "Copy Workspace ID"}</span>
            </button>
          </div>

          <form onSubmit={handleSaveWorkspace} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  Workspace name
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
                  URL slug (semay.cloud/...)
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
                {savingOrg ? "Saving..." : "Save Workspace"}
              </button>
            )}
          </form>
        </section>
      )}

      {/* Danger Zone */}
      <section className="rounded-md border border-red-500/30 bg-red-500/5 p-6 space-y-5">
        <div className="flex items-center gap-2 text-red-400">
          <AlertTriangle className="w-4 h-4" />
          <h2 className="font-display text-base font-semibold">Danger Zone</h2>
        </div>

        {dangerErr && <p className="text-xs text-red-400">{dangerErr}</p>}
        {dangerMsg && <p className="text-xs text-emerald-400">{dangerMsg}</p>}

        {activeOrg && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-red-500/20 pb-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Leave Workspace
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
              <span>{leaving ? "Leaving..." : "Leave Workspace"}</span>
            </button>
          </div>
        )}

        {activeOrg && isOwner && (
          <div className="space-y-3 border-b border-red-500/20 pb-4">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)]">
                Delete Workspace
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
                disabled={deletingOrg}
                onClick={handleDeleteWorkspace}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-red-600 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingOrg ? "Deleting..." : "Delete Workspace"}</span>
              </button>
            </div>
          </div>
        )}

        <div className="space-y-3">
          <div>
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Delete Personal Account
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Permanently delete your account and revoke all active sessions.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={deleteAccountConfirm}
              onChange={(e) => setDeleteAccountConfirm(e.target.value)}
              placeholder='Type "DELETE"'
              className="h-8 px-3 rounded-md border border-red-500/30 bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={deletingAccount}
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
