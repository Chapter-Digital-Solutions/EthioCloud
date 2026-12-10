"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Users, CheckCircle2, AlertCircle, Trash2, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

export default function TeamsPage() {
  const { isOwner } = useOrgRole();
  const [orgs, setOrgs] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [activeOrgId, setActiveOrgId] = useState("");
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
  const [newOrgName, setNewOrgName] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadTeams = useCallback(async () => {
    try {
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
    } catch {
      setErr("Failed to load workspace members.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadTeams();
  }, [loadTeams]);

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeOrgId || !inviteEmail.trim()) return;
    setMsg("");
    setErr("");
    try {
      const res = await api.post(`/organizations/${activeOrgId}/invitations`, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      setInviteEmail("");
      setMsg(`Invitation sent to ${res.data.email}.`);
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to send invitation.");
    }
  };

  const handleRoleChange = async (memberId: string, role: "DEVELOPER" | "VIEWER") => {
    if (!activeOrgId) return;
    setMsg("");
    setErr("");
    try {
      await api.patch(`/organizations/${activeOrgId}/members/${memberId}/role`, { role });
      setMsg("Member role updated.");
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to update role.");
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (!activeOrgId) return;
    setMsg("");
    setErr("");
    try {
      await api.delete(`/organizations/${activeOrgId}/members/${memberId}`);
      setMsg("Member removed.");
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to remove member.");
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!activeOrgId) return;
    setMsg("");
    setErr("");
    try {
      await api.delete(`/organizations/${activeOrgId}/invitations/${inviteId}`);
      setMsg("Invitation revoked.");
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to revoke invitation.");
    }
  };

  const handleCreateOrg = async (e: FormEvent) => {
    e.preventDefault();
    if (!newOrgName.trim()) return;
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
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to create workspace.");
    }
  };

  const copyInviteLink = (id: string, token: string) => {
    const url = `${window.location.origin}/invite/accept?token=${encodeURIComponent(token)}`;
    navigator.clipboard.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const activeOrgName = orgs.find((o) => o.id === activeOrgId)?.name || "Workspace";
  const memberCountLabel = `${members.length} ${members.length === 1 ? "member" : "members"}`;

  return (
    <ConsoleShell breadcrumb="Teams">
      <PageContainer>
        <PageHeader
          title="Teams & Roles"
          description="Invite developers and read-only viewers to collaborate on your workspace."
        />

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
          </div>
        )}

        {/* Section 1: Members */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 pb-6 border-b border-[var(--border-hairline)] items-start">
          <div className="lg:col-span-4 space-y-1">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[var(--text-muted)]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Members ({activeOrgName})
              </h2>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {memberCountLabel} in this workspace.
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
                  className="sm:col-span-6 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as "DEVELOPER" | "VIEWER")}
                  className="sm:col-span-3 h-9 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
                  <option value="DEVELOPER">Developer</option>
                  <option value="VIEWER">Viewer</option>
                </select>
                <button
                  type="submit"
                  className="sm:col-span-3 h-9 px-3 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
                >
                  Invite member
                </button>
              </form>
            )}

            {loading ? (
              <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
            ) : members.length === 0 ? (
              <EmptyState
                icon={<Users className="w-5 h-5" />}
                title="No members found"
                description="Invite teammates to collaborate in this workspace."
              />
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {members.map((m) => (
                  <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                        {m.user.firstName} {m.user.lastName}
                      </p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">
                        {m.user.email}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {m.role === "OWNER" ? (
                        <span className="text-xs font-medium px-2.5 py-0.5 rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 text-[#0EA5E9]">
                          Owner
                        </span>
                      ) : isOwner ? (
                        <>
                          <select
                            aria-label={`Role for ${m.user.email}`}
                            value={m.role}
                            onChange={(e) =>
                              handleRoleChange(m.id, e.target.value as "DEVELOPER" | "VIEWER")
                            }
                            className="h-8 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                          >
                            <option value="DEVELOPER">Developer</option>
                            <option value="VIEWER">Viewer</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(m.id)}
                            className="h-8 px-2.5 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444] text-xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">
                          {m.role === "DEVELOPER" ? "Developer" : "Viewer"}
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
              Pending invites
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              {invitations.length} pending
            </p>
          </div>

          <div className="lg:col-span-8">
            {invitations.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-1">No pending invitations.</p>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-mono text-[var(--text-primary)]">{inv.email}</p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Role: {inv.role === "DEVELOPER" ? "Developer" : "Viewer"}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isOwner && inv.token && (
                        <button
                          type="button"
                          onClick={() => copyInviteLink(inv.id, inv.token!)}
                          className="h-8 px-2.5 rounded-md semay-btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          {copiedId === inv.id ? (
                            <Check className="w-3 h-3 text-[#10B981]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === inv.id ? "Copied" : "Copy invite link"}</span>
                        </button>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="h-8 px-2.5 rounded-md border border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444] text-xs cursor-pointer"
                        >
                          Revoke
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
              Create team workspace
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Create a separate workspace for a client project or engineering team.
            </p>
          </div>
          <div className="lg:col-span-8">
            <form onSubmit={handleCreateOrg} className="flex flex-col sm:flex-row gap-2 max-w-md">
              <input
                type="text"
                value={newOrgName}
                onChange={(e) => setNewOrgName(e.target.value)}
                placeholder="e.g. Acme Ethiopia"
                className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
              />
              <button
                type="submit"
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
              >
                Create team
              </button>
            </form>
          </div>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
