"use client";

import { useState, FormEvent } from "react";
import { Check, Copy, Mail, RefreshCw, Trash2, UserPlus, Users } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { useLanguage } from "../../lib/i18n";
import { formatRelativeTime } from "../../lib/format";
import type { SettingsOrg } from "./SettingsGeneralTab";

interface TeamMember {
  id: string;
  role: "OWNER" | "DEVELOPER" | "VIEWER";
  user: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  };
}

interface PendingInvite {
  id: string;
  email: string;
  role: string;
  token?: string;
  expiresAt: string;
}

export function SettingsTeamTab({
  activeOrg,
  members,
  invitations,
  onRefresh,
}: {
  activeOrg: SettingsOrg | null;
  members: TeamMember[];
  invitations: PendingInvite[];
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLanguage();
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"DEVELOPER" | "VIEWER">(
    "DEVELOPER",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [freshInviteTokens, setFreshInviteTokens] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [acceptToken, setAcceptToken] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const isOwner = activeOrg?.role === "OWNER";

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrg || !inviteEmail.trim()) return;
    setInviting(true);
    setMsg("");
    setErr("");
    try {
      const res = await api.post(`/organizations/${activeOrg.id}/invitations`, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail("");
      if (res.data?.id && res.data?.token) {
        setFreshInviteTokens((prev) => ({ ...prev, [res.data.id]: res.data.token }));
      }
      setMsg(
        res.data?.emailDelivered
          ? "Invitation emailed (expires in 7 days). The invite link below is shown only once."
          : "Invitation created, but the email could not be delivered. Copy the invite link below and send it yourself — it is shown only once.",
      );
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to send invitation."));
    } finally {
      setInviting(false);
    }
  };

  const handleResendInvite = async (inviteId: string) => {
    if (!activeOrg || busy) return;
    setBusy(`resend:${inviteId}`);
    setMsg("");
    setErr("");
    try {
      const res = await api.post(
        `/organizations/${activeOrg.id}/invitations/${inviteId}/resend`,
      );
      if (res.data?.token) {
        setFreshInviteTokens((prev) => ({ ...prev, [inviteId]: res.data.token }));
      }
      setMsg(
        res.data?.emailDelivered
          ? "Invitation resent by email and extended for 7 days. The previous link no longer works."
          : "Invitation renewed for 7 days, but the email could not be delivered. The previous link no longer works — copy the new link below.",
      );
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to resend invitation."));
    } finally {
      setBusy(null);
    }
  };

  const copyInviteLink = async (id: string, token: string) => {
    const url = `${window.location.origin}/invite/accept?token=` + token;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setErr(`Could not copy automatically. Copy this invite link manually: ${url}`);
    }
  };

  const handleRevokeInvite = async (inviteId: string, email: string) => {
    if (!activeOrg || busy) return;
    if (!window.confirm(`Revoke the invitation for ${email}? The invite link will stop working.`)) return;
    setBusy(`revoke:${inviteId}`);
    setMsg("");
    setErr("");
    try {
      await api.delete(
        `/organizations/${activeOrg.id}/invitations/${inviteId}`,
      );
      setMsg("Invitation revoked.");
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to revoke invitation."));
    } finally {
      setBusy(null);
    }
  };

  const handleRoleChange = async (memberId: string, role: string, email: string) => {
    if (!activeOrg || busy) return;
    if (
      role === "OWNER" &&
      !window.confirm(
        `Make ${email} a workspace Owner? Owners can change billing, invite members, and delete the workspace.`,
      )
    ) {
      return;
    }
    setBusy(`role:${memberId}`);
    setMsg("");
    setErr("");
    try {
      await api.patch(`/organizations/${activeOrg.id}/members/${memberId}/role`, {
        role,
      });
      setMsg("Member role updated.");
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to update member role."));
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveMember = async (memberId: string, email: string) => {
    if (!activeOrg || busy) return;
    if (!confirm(`Remove ${email} from the workspace? They will lose access immediately.`)) return;
    setBusy(`remove:${memberId}`);
    setMsg("");
    setErr("");
    try {
      await api.delete(`/organizations/${activeOrg.id}/members/${memberId}`);
      setMsg("Member removed.");
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to remove member."));
    } finally {
      setBusy(null);
    }
  };

  const handleAcceptToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptToken.trim() || busy) return;
    setBusy("accept");
    setMsg("");
    setErr("");
    try {
      await api.post("/organizations/invitations/accept", {
        token: acceptToken.trim(),
      });
      setAcceptToken("");
      setMsg("Joined workspace!");
      await onRefresh();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Invalid invitation token."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      {err && <p role="alert" className="text-xs text-red-400 break-all">{err}</p>}
      {msg && <p className="text-xs text-emerald-400">{msg}</p>}

      {/* Invite Member Form */}
      {isOwner && activeOrg && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {t("settings.inviteMember")}
            </h2>
          </div>

          <form
            onSubmit={handleInvite}
            className="flex flex-col sm:flex-row gap-2.5"
          >
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@company.com"
              className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
            />
            <select
              value={inviteRole}
              onChange={(e) =>
                setInviteRole(e.target.value as "DEVELOPER" | "VIEWER")
              }
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium text-[var(--text-primary)]"
            >
              <option value="DEVELOPER">Developer (Deploy &amp; Logs)</option>
              <option value="VIEWER">Viewer (Read-only)</option>
            </select>
            <button
              type="submit"
              disabled={inviting}
              className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold shrink-0 disabled:opacity-50"
            >
              {inviting ? "Sending..." : "Send Invite"}
            </button>
          </form>
          <p className="text-[12px] text-[var(--text-muted)]">
            Invites are Developer or Viewer. To make someone an Owner, invite
            them first, then promote them in Active Members below.
          </p>
        </section>
      )}

      {/* {t("settings.pendingInvitations")} */}
      {invitations.length > 0 && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-3">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Pending Invitations
            </h2>
          </div>
          <div className="divide-y divide-[var(--border-hairline)] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-medium text-[var(--text-primary)]">
                    {inv.email}
                  </p>
                  <p className="text-[var(--text-muted)]">
                    Role: {inv.role} · Expires{" "}
                    {formatRelativeTime(inv.expiresAt)}
                  </p>
                </div>
                {isOwner && (
                  <div className="flex items-center gap-2">
                    {freshInviteTokens[inv.id] && (
                      <button
                        type="button"
                        onClick={() => void copyInviteLink(inv.id, freshInviteTokens[inv.id])}
                        className="inline-flex min-h-9 items-center gap-1 rounded border border-[#10B981]/40 px-2.5 py-1 text-xs text-[#10B981] cursor-pointer"
                      >
                        {copiedId === inv.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        <span>{copiedId === inv.id ? "Copied" : "Copy invite link"}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy === `resend:${inv.id}`}
                      onClick={() => void handleResendInvite(inv.id)}
                      className="inline-flex min-h-9 items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{busy === `resend:${inv.id}` ? "Resending…" : "Resend"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy === `revoke:${inv.id}`}
                      onClick={() => void handleRevokeInvite(inv.id, inv.email)}
                      className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Revoke</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Active Members */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            {t("settings.activeMembers")} ({members.length})
          </h2>
        </div>

        <div className="divide-y divide-[var(--border-hairline)] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
          {members.map((m) => (
            <div
              key={m.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="h-8 w-8 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-center font-semibold text-[var(--text-primary)] shrink-0">
                  {`${m.user.firstName?.[0] || ""}${m.user.lastName?.[0] || ""}`.toUpperCase() ||
                    "U"}
                </div>
                <div className="min-w-0">
                  <p className="font-medium text-[var(--text-primary)] truncate">
                    {m.user.firstName} {m.user.lastName}
                  </p>
                  <p className="text-[var(--text-muted)] truncate">
                    {m.user.email}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {isOwner ? (
                  <>
                    <select
                      aria-label={`Role for ${m.user.email}`}
                      disabled={busy === `role:${m.id}`}
                      value={m.role}
                      onChange={(e) => void handleRoleChange(m.id, e.target.value, m.user.email)}
                      className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="OWNER">Owner</option>
                      <option value="DEVELOPER">Developer</option>
                      <option value="VIEWER">Viewer</option>
                    </select>
                    {m.role !== "OWNER" && (
                      <button
                        type="button"
                        disabled={busy === `remove:${m.id}`}
                        onClick={() => void handleRemoveMember(m.id, m.user.email)}
                        className="h-8 px-2.5 rounded border border-red-500/30 text-xs text-red-400 hover:bg-red-500/10"
                      >
                        Remove
                      </button>
                    )}
                  </>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-secondary)]">
                    {m.role}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={handleAcceptToken}
          className="border-t border-[var(--border-hairline)] pt-4 flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={acceptToken}
            onChange={(e) => setAcceptToken(e.target.value)}
            placeholder="Paste invitation token to join another workspace"
            className="flex-1 min-w-[220px] h-8 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={busy === "accept" || !acceptToken.trim()}
            className="min-h-9 px-3 rounded border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:border-[#10B981] cursor-pointer disabled:opacity-50"
          >
            {busy === "accept" ? "Joining…" : "Accept Invite"}
          </button>
        </form>
      </section>
    </div>
  );
}
