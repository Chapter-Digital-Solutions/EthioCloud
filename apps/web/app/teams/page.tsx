"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import { Users, CheckCircle2, AlertCircle, Trash2, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";
import { useLanguage } from "../../lib/i18n";
import { formatRelativeTime } from "../../lib/format";

export default function TeamsPage() {
  const { t } = useLanguage();
  const { isOwner, role: myRole } = useOrgRole();
  const [orgs, setOrgs] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [activeOrgId, setActiveOrgId] = useState("");
  const [members, setMembers] = useState<Array<{
    id: string;
    role: string;
    joinedAt?: string;
    user: { id: string; firstName: string; lastName: string; email: string };
  }>>([]);
  const [invitations, setInvitations] = useState<Array<{
    id: string;
    email: string;
    role: string;
    token?: string;
    expiresAt?: string;
  }>>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("ALL");
  const [memberSort, setMemberSort] = useState<"joined" | "name">("joined");
  const [loadFailed, setLoadFailed] = useState(false);
  const [myUserId, setMyUserId] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"DEVELOPER" | "VIEWER">("DEVELOPER");
  const [newOrgName, setNewOrgName] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Invite tokens are returned exactly once (create/resend); they are never
  // readable from the member list again.
  const [freshInviteTokens, setFreshInviteTokens] = useState<Record<string, string>>({});

  const loadTeams = useCallback(async () => {
    try {
      setLoadFailed(false);
      const res = await api.get("/organizations");
      const list = Array.isArray(res.data) ? res.data : [];
      setOrgs(list);
      const saved = localStorage.getItem("semay_org_id");
      const current = list.find((o: { id: string }) => o.id === saved) || list[0];
      if (current) {
        setActiveOrgId(current.id);
        const memRes = await api.get(`/organizations/${current.id}/members`);
        setMembers(memRes.data?.members || []);
        setInvitations(memRes.data?.invitations || []);
      }
    } catch (e: unknown) {
      setLoadFailed(true);
      setErr(getApiErrorMessage(e, "Failed to load workspace members."));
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
    try {
      setMyUserId(JSON.parse(rawUser)?.id || "");
    } catch {}
    loadTeams();
  }, [loadTeams]);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !inviteEmail.trim() || busy) return;
    setBusy("invite");
    setMsg("");
    setErr("");
    try {
      const res = await api.post(`/organizations/${activeOrgId}/invitations`, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail("");
      if (res.data?.id && res.data?.token) {
        setFreshInviteTokens((prev) => ({ ...prev, [res.data.id]: res.data.token }));
      }
      setMsg(
        res.data?.emailDelivered
          ? `Invitation emailed to ${res.data.email}. You can also copy the invite link below — it is shown only once.`
          : `Invitation created for ${res.data.email}, but the email could not be delivered. Copy the invite link below and send it yourself — it is shown only once.`,
      );
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to send invitation."));
    } finally {
      setBusy(null);
    }
  };

  const handleRoleChange = async (
    memberId: string,
    role: "OWNER" | "DEVELOPER" | "VIEWER",
    email: string,
  ) => {
    if (!activeOrgId || busy) return;
    if (
      role === "OWNER" &&
      !window.confirm(
        `Make ${email} an Owner? Owners can change billing, invite and remove people, and delete the workspace.`,
      )
    ) {
      void loadTeams();
      return;
    }
    if (
      role === "VIEWER" &&
      !window.confirm(`${email} will become read-only and lose deploy access. Continue?`)
    ) {
      void loadTeams();
      return;
    }
    setBusy(`role:${memberId}`);
    setMsg("");
    setErr("");
    try {
      await api.patch(`/organizations/${activeOrgId}/members/${memberId}/role`, { role });
      setMsg("Member role updated.");
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to update role."));
    } finally {
      setBusy(null);
    }
  };

  const handleRemoveMember = async (memberId: string, email: string) => {
    if (!activeOrgId || busy) return;
    if (!window.confirm(`Remove ${email} from the workspace? They will lose access immediately.`)) return;
    setBusy(`remove:${memberId}`);
    setMsg("");
    setErr("");
    try {
      await api.delete(`/organizations/${activeOrgId}/members/${memberId}`);
      setMsg("Member removed.");
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to remove member."));
    } finally {
      setBusy(null);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!activeOrgId || busy) return;
    if (!window.confirm("Revoke this invitation? The invite link will stop working.")) return;
    setBusy(`revoke:${inviteId}`);
    setMsg("");
    setErr("");
    try {
      await api.delete(`/organizations/${activeOrgId}/invitations/${inviteId}`);
      setMsg("Invitation revoked.");
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to revoke invitation."));
    } finally {
      setBusy(null);
    }
  };

  const handleResendInvite = async (inviteId: string) => {
    if (!activeOrgId || busy) return;
    setBusy(`resend:${inviteId}`);
    setMsg("");
    setErr("");
    try {
      const res = await api.post(
        `/organizations/${activeOrgId}/invitations/${inviteId}/resend`,
      );
      if (res.data?.token) {
        setFreshInviteTokens((prev) => ({ ...prev, [inviteId]: res.data.token }));
      }
      setMsg(
        res.data?.emailDelivered
          ? "Invitation resent by email. The previous link no longer works; the new link below is shown only once."
          : "Invitation renewed, but the email could not be delivered. The previous link no longer works — copy the new link below and send it yourself; it is shown only once.",
      );
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to resend invitation."));
    } finally {
      setBusy(null);
    }
  };

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim() || busy) return;
    setBusy("create-org");
    setMsg("");
    setErr("");
    try {
      const res = await api.post("/organizations", { name: newOrgName.trim() });
      localStorage.setItem("semay_org_id", res.data.id);
      localStorage.setItem("semay_org_role", "OWNER");
      window.dispatchEvent(new Event("semay-org-change"));
      setNewOrgName("");
      setMsg(`Created workspace '${res.data.name}'.`);
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to create workspace."));
    } finally {
      setBusy(null);
    }
  };

  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name || "Workspace";

  const handleLeave = async () => {
    if (!activeOrgId || busy) return;
    const ownerCount = members.filter((m) => m.role === "OWNER").length;
    if (isOwner && ownerCount <= 1) {
      setErr("You are the sole Owner — promote another member to Owner or delete the workspace in Settings before leaving.");
      return;
    }
    if (!window.confirm(`Leave workspace "${activeOrgName}"? You will lose access immediately.`)) return;
    setBusy("leave");
    setMsg("");
    setErr("");
    try {
      await api.post(`/organizations/${activeOrgId}/leave`);
      localStorage.removeItem("semay_org_id");
      localStorage.removeItem("semay_org_role");
      window.dispatchEvent(new Event("semay-org-change"));
      setMsg(`Left workspace "${activeOrgName}".`);
      await loadTeams();
    } catch (e: unknown) {
      setErr(getApiErrorMessage(e, "Failed to leave workspace."));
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

  const memberCountLabel = `${members.length} ${members.length === 1 ? t("teams.member") : t("teams.membersPlural")}`;
  const visibleMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const rows = members.filter(
      (m) =>
        (roleFilter === "ALL" || m.role === roleFilter) &&
        (!q ||
          `${m.user.firstName} ${m.user.lastName} ${m.user.email}`
            .toLowerCase()
            .includes(q)),
    );
    return [...rows].sort((a, b) =>
      memberSort === "name"
        ? `${a.user.firstName} ${a.user.lastName}`.localeCompare(
            `${b.user.firstName} ${b.user.lastName}`,
          )
        : +new Date(a.joinedAt || 0) - +new Date(b.joinedAt || 0),
    );
  }, [members, memberSearch, roleFilter, memberSort]);

  return (
    <ConsoleShell breadcrumb="Teams">
      <PageContainer>
        <PageHeader title={t("teams.title")} description={t("teams.sub")} />

        {!loading && !isOwner && members.length > 0 && (
          <p className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
            {t("teams.ownerOnlyNote")}
          </p>
        )}

        {msg && (
          <div className="flex items-center gap-2 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg}</span>
          </div>
        )}
        {err && (
          <div className="flex items-center gap-2 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{err}</span>
            {loadFailed && (
              <button type="button" onClick={() => void loadTeams()} className="underline font-medium cursor-pointer min-h-8">
                {t("common.retry")}
              </button>
            )}
          </div>
        )}

        {/* Section 1: Members */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b border-[var(--border-hairline)] items-start">
          <div className="lg:col-span-4 space-y-1">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--text-muted)]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                {t("teams.members")} ({activeOrgName})
              </h2>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {memberCountLabel} {t("teams.inWorkspace")}
            </p>
          </div>

          <div className="lg:col-span-8 space-y-4">
            {isOwner && (
              <form onSubmit={handleInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.et"
                  className="sm:col-span-6 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "DEVELOPER" | "VIEWER")}
                  className="sm:col-span-3 h-9 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
                  <option value="DEVELOPER">{t("common.developer")}</option>
                  <option value="VIEWER">{t("common.viewer")}</option>
                </select>
                <button
                  type="submit"
                  disabled={busy === "invite"}
                  className="sm:col-span-3 h-9 px-3 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {busy === "invite" ? t("teams.inviting") : t("teams.invite")}
                </button>
              </form>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder={t("teams.searchMembers")}
                aria-label={t("teams.searchMembers")}
                className="h-9 min-w-[180px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
              />
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                aria-label={t("teams.role")}
                className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
              >
                <option value="ALL">{t("teams.allRoles")}</option>
                <option value="OWNER">{t("common.owner")}</option>
                <option value="DEVELOPER">{t("common.developer")}</option>
                <option value="VIEWER">{t("common.viewer")}</option>
              </select>
              <select
                value={memberSort}
                onChange={(e) => setMemberSort(e.target.value as typeof memberSort)}
                aria-label="Sort members"
                className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
              >
                <option value="joined">{t("teams.sortJoined")}</option>
                <option value="name">{t("teams.sortName")}</option>
              </select>
              <button
                type="button"
                onClick={() => void loadTeams()}
                className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
              >
                {t("common.refresh")}
              </button>
            </div>

            {loading ? (
              <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
            ) : loadFailed && members.length === 0 ? (
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title={t("teams.noMembers")}
                description="Members could not be loaded — this does not mean the workspace is empty. Use Retry above."
              />
            ) : visibleMembers.length === 0 ? (
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title={t("teams.noMembers")}
                description={
                  members.length === 0
                    ? t("teams.noMembersSub")
                    : t("teams.noMembersMatch")
                }
              />
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {visibleMembers.map((m) => (
                  <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                        {m.user.firstName} {m.user.lastName}
                        {m.user.id === myUserId && (
                          <span className="ml-2 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 text-[12px] font-medium text-[#10B981]">
                            {t("common.you")}
                          </span>
                        )}
                      </p>
                      <p className="font-mono text-[12px] text-[var(--text-muted)]">
                        {m.user.email}
                        {m.joinedAt
                          ? ` · ${t("teams.joined")} ${formatRelativeTime(m.joinedAt)}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {m.role === "OWNER" && !isOwner ? (
                        <span className="text-xs font-medium px-2.5 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                          {t("common.owner")}
                        </span>
                      ) : isOwner && m.user.id !== myUserId ? (
                        <>
                          <select
                            aria-label={`Role for ${m.user.email}`}
                            disabled={busy === `role:${m.id}`}
                            value={m.role}
                            onChange={(e) =>
                              handleRoleChange(
                                m.id,
                                e.target.value as "OWNER" | "DEVELOPER" | "VIEWER",
                                m.user.email,
                              )
                            }
                            className="h-8 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                          >
                            <option value="OWNER">{t("common.owner")}</option>
                            <option value="DEVELOPER">{t("common.developer")}</option>
                            <option value="VIEWER">{t("common.viewer")}</option>
                          </select>
                          <button
                            type="button"
                            disabled={busy === `remove:${m.id}`}
                            onClick={() => handleRemoveMember(m.id, m.user.email)}
                            className="min-h-9 px-2.5 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444] text-xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{busy === `remove:${m.id}` ? t("teams.removing") : t("teams.remove")}</span>
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">
                          {m.role === "OWNER"
                            ? t("common.owner")
                            : m.role === "DEVELOPER"
                              ? t("common.developer")
                              : t("common.viewer")}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Pending Invites */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b border-[var(--border-hairline)] items-start">
          <div className="lg:col-span-4 space-y-1">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {t("teams.pendingInvites")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {invitations.length} {t("teams.pending")}
            </p>
          </div>

          <div className="lg:col-span-8">
            {invitations.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-1">{t("teams.noPending")}</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-mono text-[var(--text-primary)]">{inv.email}</p>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {t("teams.role")}:{" "}
                        {inv.role === "DEVELOPER"
                          ? t("common.developer")
                          : t("common.viewer")}
                        {inv.expiresAt
                          ? ` · ${t("teams.expires")} ${formatRelativeTime(inv.expiresAt)}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isOwner && freshInviteTokens[inv.id] && (
                        <button
                          type="button"
                          onClick={() => copyInviteLink(inv.id, freshInviteTokens[inv.id])}
                          className="h-8 px-2.5 rounded-md semay-btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === inv.id ? (
                            <Check className="w-3 h-3 text-[#10B981]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === inv.id ? t("teams.copied") : t("teams.copyLink")}</span>
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          disabled={busy === `resend:${inv.id}`}
                          onClick={() => handleResendInvite(inv.id)}
                          className="min-h-9 px-2.5 rounded-md semay-btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          {busy === `resend:${inv.id}` ? t("teams.resending") : t("teams.resend")}
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          disabled={busy === `revoke:${inv.id}`}
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="min-h-9 px-2.5 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444] text-xs cursor-pointer"
                        >
                          {busy === `revoke:${inv.id}` ? t("teams.revoking") : t("teams.revoke")}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Section 3: Create Team */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 space-y-1">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {t("teams.createTeam")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {t("teams.createTeamSub")}
            </p>
          </div>
          <div className="lg:col-span-8">
            <form onSubmit={handleCreateOrg} className="flex flex-col sm:flex-row gap-2 max-w-md">
              <input
                type="text"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                required
                maxLength={150}
                placeholder="e.g. Acme Ethiopia"
                className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
              />
              <button
                type="submit"
                disabled={busy === "create-org" || !newOrgName.trim()}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy === "create-org" ? t("teams.creating") : t("teams.create")}
              </button>
            </form>
            {activeOrgId && (
              <div className="mt-6 border-t border-[var(--border-hairline)] pt-4">
                <button
                  type="button"
                  disabled={busy === "leave"}
                  onClick={() => void handleLeave()}
                  className="min-h-10 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 px-3.5 text-xs font-medium text-[#EF4444] cursor-pointer disabled:opacity-50"
                >
                  {busy === "leave" ? t("teams.leaving") : t("teams.leave")}
                </button>
                <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                  {myRole} · {activeOrgName}
                </p>
              </div>
            )}
          </div>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
