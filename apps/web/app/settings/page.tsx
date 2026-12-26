"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileText,
  GitBranch,
  KeyRound,
  Settings as SettingsIcon,
  ShieldCheck,
  Users,
} from "lucide-react";
import { api } from "../../lib/api";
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
      token?: string;
      expiresAt: string;
    }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [oauthFeedback, setOauthFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [profRes, orgsRes] = await Promise.all([
        api.get<{ data?: SettingsProfile }>("/auth/profile"),
        api.get<SettingsOrg[]>("/organizations"),
      ]);

      const profData = (profRes.data?.data || profRes.data) as SettingsProfile;
      setProfile(profData);

      const orgList = Array.isArray(orgsRes.data) ? orgsRes.data : [];
      setOrgs(orgList);

      const savedOrgId =
        localStorage.getItem("semay_org_id") || profData?.defaultOrganizationId;
      const current =
        orgList.find((o) => o.id === savedOrgId) || orgList[0] || null;
      setActiveOrg(current);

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
    const linkedProvider = params.get("oauth_linked");
    const oauthErr = params.get("oauth_error");
    if (linkedProvider) {
      setOauthFeedback({
        kind: "success",
        text: `Connected ${linkedProvider.toUpperCase()} account successfully.`,
      });
    } else if (oauthErr) {
      setOauthFeedback({
        kind: "error",
        text: oauthErr,
      });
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

        {oauthFeedback && (
          <div
            className={`rounded-md border px-4 py-3 text-xs flex items-center justify-between gap-2 ${
              oauthFeedback.kind === "success"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-400"
                : "border-rose-500/35 bg-rose-500/10 text-rose-400"
            }`}
          >
            <span>{oauthFeedback.text}</span>
            <button
              type="button"
              onClick={() => setOauthFeedback(null)}
              className="text-current/80 hover:text-current font-mono text-[11px] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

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
          <div className="pt-2">
            {activeTab === "general" && (
              <SettingsGeneralTab
                profile={profile}
                orgs={orgs}
                activeOrg={activeOrg}
                isSoleOwner={isSoleOwner}
                onRefresh={loadAll}
              />
            )}
            {activeTab === "security" && (
              <SettingsSecurityTab
                profile={profile}
                activeOrg={activeOrg}
                onRefresh={loadAll}
              />
            )}
            {activeTab === "integrations" && (
              <SettingsIntegrationsTab
                profile={profile}
                activeOrg={activeOrg}
                onRefresh={loadAll}
              />
            )}
            {activeTab === "team" && (
              <SettingsTeamTab
                activeOrg={activeOrg}
                members={members}
                invitations={invitations}
                onRefresh={loadAll}
              />
            )}
            {activeTab === "api-keys" && <SettingsApiKeysTab />}
            {activeTab === "audit-logs" && <SettingsAuditLogsTab />}
          </div>
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
