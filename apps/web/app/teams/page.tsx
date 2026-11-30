"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Users, CheckCircle2, AlertCircle } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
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
    token: string;
  }>>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"DEVELOPER" | "VIEWER">("DEVELOPER");
  const [newOrgName, setNewOrgName] = useState("");
  const [acceptToken, setAcceptToken] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);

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
      setMsg(`Invited ${res.data.email} (${res.data.role}). Token: ${res.data.token}`);
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Failed to send invitation.");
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

  const handleAccept = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptToken.trim()) return;
    setMsg("");
    setErr("");
    try {
      const res = await api.post("/organizations/invitations/accept", { token: acceptToken.trim() });
      localStorage.setItem("semay_org_id", res.data.organization.id);
      localStorage.setItem("semay_org_role", res.data.member.role);
      window.dispatchEvent(new Event("semay-org-change"));
      setAcceptToken("");
      setMsg(`Joined ${res.data.organization.name} as ${res.data.member.role}.`);
      await loadTeams();
    } catch (e: unknown) {
      const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErr(m || "Invalid or expired invitation token.");
    }
  };

  return (
    <ConsoleShell breadcrumb="Teams">
      <div className="space-y-8 max-w-4xl">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            WORKSPACE RBAC
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
          >
            Teams &amp;{" "}
            <span className="font-serif italic font-normal text-[#10B981]">Roles</span>.
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Invite developers and read-only viewers to collaborate on your Semay workspace.
          </p>
        </section>

        {msg && (
          <div className="flex items-center gap-2 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg}</span>
          </div>
        )}
        {err && (
          <div className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-mono text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{err}</span>
          </div>
        )}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Workspace Members ({orgs.find((o) => o.id === activeOrgId)?.name || "Workspace"})
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {members.length} members
            </span>
          </div>

          {isOwner && (
            <form onSubmit={handleInvite} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.et"
                className="sm:col-span-6 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
              />
              <select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "DEVELOPER" | "VIEWER")}
                className="sm:col-span-3 h-9 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)]"
              >
                <option value="DEVELOPER">DEVELOPER</option>
                <option value="VIEWER">VIEWER</option>
              </select>
              <button
                type="submit"
                className="sm:col-span-3 h-9 px-3 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
              >
                Invite Member
              </button>
            </form>
          )}

          {loading ? (
            <div className="h-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
              {members.map((m) => (
                <div key={m.id} className="px-4 py-3 flex items-center justify-between">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      {m.user.firstName} {m.user.lastName}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {m.user.email}
                    </p>
                  </div>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                    {m.role}
                  </span>
                </div>
              ))}
            </div>
          )}

          {invitations.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Pending Invitations
              </p>
              {invitations.map((inv) => (
                <div
                  key={inv.id}
                  className="px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between font-mono text-[11px]"
                >
                  <span>{inv.email} ({inv.role})</span>
                  <span className="text-[var(--text-muted)]">token: {inv.token}</span>
                </div>
              ))}
            </div>
          )}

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
            <form onSubmit={handleAccept} className="flex gap-2">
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
      </div>
    </ConsoleShell>
  );
}
