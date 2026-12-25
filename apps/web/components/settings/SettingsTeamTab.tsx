"use client";

import { useState, FormEvent } from "react";
import { Mail, RefreshCw, Trash2, UserPlus, Users } from "lucide-react";
import { api } from "../../lib/api";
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
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"OWNER" | "DEVELOPER" | "VIEWER">(
    "DEVELOPER",
  );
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
      await api.post(`/organizations/${activeOrg.id}/invitations`, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail("");
      setMsg("Invitation sent (expires in 7 days).");
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Failed to send invitation.");
    } finally {
      setInviting(false);
    }
  };

  const handleResendInvite = async (inviteId: string) => {
    if (!activeOrg) return;
    setMsg("");
    setErr("");
    try {
      await api.post(
        `/organizations/${activeOrg.id}/invitations/${inviteId}/resend`,
      );
      setMsg("Invitation resent and extended for 7 days.");
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Failed to resend invitation.");
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!activeOrg) return;
    try {
      await api.delete(
        `/organizations/${activeOrg.id}/invitations/${inviteId}`,
      );
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Failed to revoke invitation.");
    }
  };

  const handleRoleChange = async (memberId: string, role: string) => {
    if (!activeOrg) return;
    try {
      await api.patch(`/organizations/${activeOrg.id}/members/${memberId}/role`, {
        role,
      });
      setMsg("Member role updated.");
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Failed to update member role.");
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!activeOrg) return;
    if (!confirm("Remove this member from the workspace?")) return;
    try {
      await api.delete(`/organizations/${activeOrg.id}/members/${memberId}`);
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Failed to remove member.");
    }
  };

  const handleAcceptToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptToken.trim()) return;
    try {
      await api.post("/organizations/invitations/accept", {
        token: acceptToken.trim(),
      });
      setAcceptToken("");
      setMsg("Joined workspace!");
      await onRefresh();
    } catch (e: any) {
      setErr(e?.response?.data?.message || "Invalid invitation token.");
    }
  };

  return (
    <div className="space-y-6">
      {err && <p className="text-xs text-red-400">{err}</p>}
      {msg && <p className="text-xs text-emerald-400">{msg}</p>}

      {/* Invite Member Form */}
      {isOwner && activeOrg && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
          <div className="flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#0EA5E9]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              Invite Team Member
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
                setInviteRole(
                  e.target.value as "OWNER" | "DEVELOPER" | "VIEWER",
                )
              }
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-medium text-[var(--text-primary)]"
            >
              <option value="OWNER">Owner (Full access)</option>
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
        </section>
      )}

      {/* Pending Invitations */}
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
                    <button
                      type="button"
                      onClick={() => handleResendInvite(inv.id)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] px-2.5 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Resend</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRevokeInvite(inv.id)}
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
          <Users className="w-4 h-4 text-[#0EA5E9]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Active Members ({members.length})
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
                      value={m.role}
                      onChange={(e) => handleRoleChange(m.id, e.target.value)}
                      className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="OWNER">Owner</option>
                      <option value="DEVELOPER">Developer</option>
                      <option value="VIEWER">Viewer</option>
                    </select>
                    {m.role !== "OWNER" && (
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(m.id)}
                        className="h-8 px-2.5 rounded border border-red-500/30 text-xs text-red-400 hover:bg-red-500/10"
                      >
                        Remove
                      </button>
                    )}
                  </>
                ) : (
                  <span className="px-2 py-0.5 rounded border border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-secondary)]">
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
            className="h-8 px-3 rounded border border-[var(--border-hairline)] text-xs font-medium text-[var(--text-primary)] hover:border-[#0EA5E9]"
          >
            Accept Invite
          </button>
        </form>
      </section>
    </div>
  );
}
