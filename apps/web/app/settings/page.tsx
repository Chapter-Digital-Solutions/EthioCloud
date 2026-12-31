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
import { api, getApiErrorMessage } from "../../lib/api";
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
import { SettingsAccountTab } from "./settings-account-tab";
import { useLanguage, type StringKey } from "../../lib/i18n";

type SettingsTabKey =
  | "account"
  | "general"
  | "security"
  | "integrations"
  | "team"
  | "api-keys"
  | "audit-logs";

const TABS: Array<{
  key: SettingsTabKey;
  labelKey?: StringKey;
  label?: { en: string; am: string };
  icon: typeof SettingsIcon;
}> = [
  { key: "account", label: { en: "Account", am: "መለያ" }, icon: SettingsIcon },
  { key: "general", labelKey: "settings.tabGeneral", icon: SettingsIcon },
  { key: "security", labelKey: "settings.tabSecurity", icon: ShieldCheck },
  { key: "integrations", labelKey: "settings.tabIntegrations", icon: GitBranch },
  { key: "team", labelKey: "settings.tabTeam", icon: Users },
  { key: "api-keys", labelKey: "settings.tabApiKeys", icon: KeyRound },
  { key: "audit-logs", labelKey: "settings.tabAudit", icon: FileText },
];

export default function SettingsPage() {
  const { t, lang } = useLanguage();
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
  const [loadError, setLoadError] = useState("");
  const [oauthFeedback, setOauthFeedback] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoadError("");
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
        window.dispatchEvent(new Event("semay-org-change"));
        const membersRes = await api.get(`/organizations/${current.id}/members`);
        setMembers(membersRes.data?.members || []);
        setInvitations(membersRes.data?.invitations || []);
      } else {
        setMembers([]);
        setInvitations([]);
      }
    } catch (err) {
      setLoadError(
        getApiErrorMessage(err, "Settings could not be loaded from the API."),
      );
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
        <PageHeader title={t("settings.title")} description={t("settings.sub")} />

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
              className="text-current/80 hover:text-current font-mono text-[12px] cursor-pointer"
            >
              {t("common.dismiss")}
            </button>
          </div>
        )}

        {/* Tab Bar */}
        <div role="tablist" aria-label="Settings sections" className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)]">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveTab(tab.key);
                  window.history.replaceState(null, "", `/settings?tab=${tab.key}`);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "border-[#10B981] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label ? tab.label[lang] : t(tab.labelKey!)}</span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="h-64 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" aria-label="Loading settings" />
        ) : !profile ? (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-5 py-6 text-xs text-rose-400 space-y-3">
            <p>{loadError || "Settings could not be loaded."}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadAll();
              }}
              className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
            >
              {t("common.retry")}
            </button>
          </div>
        ) : (
          <div className="pt-2">
            {activeTab === "account" && (
              <SettingsAccountTab profile={profile} onRefresh={loadAll} />
            )}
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
