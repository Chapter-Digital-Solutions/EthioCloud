"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import axios from "axios";
import {
  Home,
  Boxes,
  Database,
  HardDrive,
  Globe,
  Activity,
  FileText,
  CreditCard,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  ChevronDown,
  Shield,
  User,
  Crown,
  LayoutTemplate,
  Bell,
  Plus,
  PanelLeftClose,
  PanelLeftOpen,
  Rocket,
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  Bot,
  Cpu,
  Sliders,
  LifeBuoy,
  Network,
  Zap,
} from "lucide-react";
import { useTheme } from "../ThemeProvider";
import { useOrgRole } from "../../hooks/useOrgRole";
import { SemayLogo } from "../SemayLogo";
import { api } from "../../lib/api";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export interface ConsoleUser {
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
}

const NAV_GROUPS = [
  {
    label: "Core",
    items: [
      { label: "Overview", href: "/dashboard", icon: Home, match: "/dashboard" },
      { label: "Projects", href: "/projects", icon: Boxes, match: "/projects" },
      { label: "Deployments", href: "/deployments", icon: Rocket, match: "/deployments" },
      { label: "Quality Checks", href: "/checks", icon: CheckCircle2, match: "/checks" },
      { label: "Templates", href: "/templates", icon: LayoutTemplate, match: "/templates" },
    ],
  },
  {
    label: "Resources & Compute",
    items: [
      { label: "Databases", href: "/databases", icon: Database, match: "/databases" },
      { label: "Storage", href: "/storage", icon: HardDrive, match: "/storage" },
      { label: "Domains", href: "/domains", icon: Globe, match: "/domains" },
      { label: "Cloud Compute", href: "/compute", icon: Cpu, match: "/compute" },
      { label: "Durable Pipelines", href: "/pipelines", icon: GitBranch, match: "/pipelines" },
      { label: "Model Router", href: "/model-router", icon: Zap, match: "/model-router" },
      { label: "Private Link & Media", href: "/network", icon: Network, match: "/network" },
    ],
  },
  {
    label: "Observe & Security",
    items: [
      { label: "Monitoring & Usage", href: "/monitoring", icon: Activity, match: "/monitoring" },
      { label: "Request Traces", href: "/traces", icon: Activity, match: "/traces" },
      { label: "Edge Cache", href: "/edge-cache", icon: Globe, match: "/edge-cache" },
      { label: "Security Center", href: "/security-center", icon: Shield, match: "/security-center" },
      { label: "Feature Toggles", href: "/toggles", icon: Sliders, match: "/toggles" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "Semay Copilot", href: "/copilot", icon: Bot, match: "/copilot" },
      { label: "Help Desk", href: "/support", icon: LifeBuoy, match: "/support" },
    ],
  },
] as const;

function isRouteActive(pathname: string, match: string): boolean {
  if (match === "/dashboard") return pathname === "/dashboard";
  return pathname === match || pathname.startsWith(`${match}/`);
}

export interface ProjectSidebarNav {
  projectName: string;
  projectStatus?: string;
  activeSection: string;
  onSelectSection: (sectionId: string) => void;
  sections: Array<{ id: string; label: string }>;
}

export function ConsoleShell({
  children,
  breadcrumb = "Overview",
  user: propUser,
  projectNav,
}: {
  children: React.ReactNode;
  breadcrumb?: string;
  user?: ConsoleUser | null;
  projectNav?: ProjectSidebarNav;
}) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { isViewer, canMutate } = useOrgRole();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [storedUser, setStoredUser] = useState<ConsoleUser | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [orgs, setOrgs] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [systemHealthy, setSystemHealthy] = useState<boolean | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    setSidebarCollapsed(localStorage.getItem("semay_sidebar_collapsed") === "true");
    const savedOrg = localStorage.getItem("semay_org_id") || "";
    setActiveOrgId(savedOrg);

    try {
      const cachedRaw = sessionStorage.getItem("semay_shell_cache");
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached.expiresAt > Date.now()) {
          if (typeof cached.systemHealthy === "boolean") setSystemHealthy(cached.systemHealthy);
          if (Array.isArray(cached.orgs)) setOrgs(cached.orgs);
          if (typeof cached.unreadCount === "number") setUnreadCount(cached.unreadCount);
          return;
        }
      }
    } catch {}

    Promise.allSettled([
      axios.get(`${API_URL}/health`, { timeout: 3000 }),
      api.get(`/organizations`, { timeout: 4000 }),
      api.get(`/notifications?unread=true`, { timeout: 4000 }),
    ]).then(([healthRes, orgsRes, notifRes]) => {
      const healthy = healthRes.status === "fulfilled" ? healthRes.value.data?.status === "ok" : false;
      setSystemHealthy(healthy);

      let orgList: Array<{ id: string; name: string; role: string }> = [];
      if (orgsRes.status === "fulfilled" && Array.isArray(orgsRes.value.data)) {
        orgList = orgsRes.value.data;
        setOrgs(orgList);
        if (orgList.length > 0) {
          const current = orgList.find((o) => o.id === savedOrg) || orgList[0];
          setActiveOrgId(current.id);
          localStorage.setItem("semay_org_id", current.id);
          localStorage.setItem("semay_org_role", current.role);
        }
      }

      const count =
        notifRes.status === "fulfilled" && typeof notifRes.value.data?.unreadCount === "number"
          ? notifRes.value.data.unreadCount
          : 0;
      setUnreadCount(count);

      try {
        if (healthy) {
          sessionStorage.setItem(
            "semay_shell_cache",
            JSON.stringify({
              expiresAt: Date.now() + 30000,
              systemHealthy: healthy,
              orgs: orgList,
              unreadCount: count,
            }),
          );
        } else {
          sessionStorage.removeItem("semay_shell_cache");
        }
      } catch {}
    });
    const onNotifChange = () => {
      api
        .get(`/notifications?unread=true`, { timeout: 4000 })
        .then((res) => {
          if (typeof res.data?.unreadCount === "number") {
            setUnreadCount(res.data.unreadCount);
          }
        })
        .catch(() => {});
    };
    window.addEventListener("semay-notifications-change", onNotifChange);
    return () => window.removeEventListener("semay-notifications-change", onNotifChange);
  }, []);

  useEffect(() => {
    if (propUser) return;
    try {
      const raw = localStorage.getItem("user");
      if (raw) setStoredUser(JSON.parse(raw));
    } catch {
      // ignore malformed localStorage
    }
  }, [propUser]);

  const activeUser = propUser ?? storedUser;
  const displayName =
    activeUser?.firstName || activeUser?.lastName
      ? `${activeUser.firstName ?? ""} ${activeUser.lastName ?? ""}`.trim()
      : activeUser?.email ?? "Developer";
  const initials = (
    (activeUser?.firstName?.[0] ?? "") + (activeUser?.lastName?.[0] ?? "") ||
    activeUser?.email?.[0] ||
    "S"
  ).toUpperCase();

  const handleSwitchOrg = (orgId: string) => {
    const chosen = orgs.find((o) => o.id === orgId);
    setActiveOrgId(orgId);
    localStorage.setItem("semay_org_id", orgId);
    if (chosen) {
      localStorage.setItem("semay_org_role", chosen.role);
    }
    sessionStorage.removeItem("semay_shell_cache");
    window.dispatchEvent(new Event("semay-org-change"));
    window.location.reload();
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("semay_sidebar_collapsed", String(next));
      return next;
    });
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await api.post(`/auth/logout`, {}).catch(() => {});
    } finally {
      localStorage.removeItem("user");
      localStorage.removeItem("semay_org_id");
      localStorage.removeItem("semay_org_role");
      sessionStorage.removeItem("semay_session_only");
      sessionStorage.removeItem("semay_shell_cache");
      window.location.href = "/login";
    }
  };

  const navContent = (
    <div
      className={`flex flex-col h-full py-2.5 gap-2 overflow-hidden ${
        sidebarCollapsed ? "px-2" : "px-3"
      }`}
    >
      <div className="space-y-2 shrink-0">
        {/* Brand + Minimize/Maximize Toggle */}
        <div
          className={`flex items-center ${
            sidebarCollapsed ? "flex-col gap-2.5" : "justify-between px-1"
          }`}
        >
          <Link href="/" title="Back to Home" className="group">
            <SemayLogo collapsed={sidebarCollapsed} />
          </Link>

          <button
            type="button"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? "Expand sidebar" : "Minimize sidebar"}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Minimize sidebar"}
            className="hidden lg:inline-flex w-7 h-7 rounded-md semay-btn-secondary items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-3.5 h-3.5" />
            ) : (
              <PanelLeftClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Prominent + New project CTA */}
        {canMutate && (
          <Link
            href="/new"
            title="New project"
            onClick={() => setMobileOpen(false)}
            className={`w-full h-8 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
              sidebarCollapsed ? "px-0" : "px-3"
            }`}
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>New project</span>}
          </Link>
        )}

        {/* Workspace / Org Switcher */}
        {orgs.length > 0 && !sidebarCollapsed && (
          <div>
            <select
              aria-label="Workspace Switcher"
              value={activeOrgId}
              onChange={(e) => handleSwitchOrg(e.target.value)}
              className="w-full h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-xs focus:outline-none focus:border-[#0EA5E9]"
            >
              {orgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.role})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Grouped Navigation (scrollable) */}
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
        {projectNav ? (
          <nav aria-label="Project Navigation" className="space-y-3">
            <Link
              href="/projects"
              onClick={() => setMobileOpen(false)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-md text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] border border-[var(--border-hairline)] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              {!sidebarCollapsed && <span>Back to Projects</span>}
            </Link>

            {!sidebarCollapsed && (
              <div className="px-2.5 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                  {projectNav.projectName}
                </p>
                {projectNav.projectStatus && (
                  <p className="mt-0.5 text-[10px] font-mono text-[var(--text-muted)]">
                    Status: {projectNav.projectStatus}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-0.5">
              {projectNav.sections.map((sec) => {
                const active = projectNav.activeSection === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => {
                      projectNav.onSelectSection(sec.id);
                      setMobileOpen(false);
                    }}
                    className={`w-full flex items-center ${
                      sidebarCollapsed ? "justify-center px-2" : "justify-between px-2.5"
                    } py-1.5 rounded-md text-xs font-medium transition-colors border cursor-pointer ${
                      active
                        ? "border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <span className="truncate">
                      {sidebarCollapsed ? sec.label.slice(0, 2) : sec.label}
                    </span>
                    {active && !sidebarCollapsed && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0EA5E9]" />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : (
        <nav aria-label="Console Navigation" className="space-y-2">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-0.5">
              {!sidebarCollapsed && (
                <p className="px-2.5 text-[10px] font-medium text-[var(--text-muted)]">
                  {group.label}
                </p>
              )}
              {group.items.map((item) => {
                const active = isRouteActive(pathname, item.match);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    title={item.label}
                    onClick={() => setMobileOpen(false)}
                    className={`flex items-center ${
                      sidebarCollapsed ? "justify-center px-2" : "justify-between px-2.5"
                    } py-1.5 rounded-md text-xs font-medium transition-colors border ${
                      active
                        ? "border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[var(--text-primary)]"
                        : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? "text-[#0EA5E9]" : "text-[var(--text-muted)]"
                        }`}
                      />
                      {!sidebarCollapsed && <span>{item.label}</span>}
                    </span>
                    {active && !sidebarCollapsed && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#0EA5E9]" />
                    )}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>
        )}

      {/* Bottom Footer Links */}
      <div className="mt-auto space-y-0.5 pt-2 border-t border-[var(--border-hairline)]">
        {[
          { label: "Billing", href: "/billing", icon: CreditCard, match: "/billing" },
          { label: "Settings", href: "/settings", icon: Settings, match: "/settings" },
          ...(activeUser?.role === "ADMIN" || activeUser?.role === "SUPER_ADMIN"
            ? [{ label: "Admin", href: "/admin", icon: Shield, match: "/admin" }]
            : []),
        ].map((item) => {
          const active = isRouteActive(pathname, item.match);
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              title={item.label}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center ${
                sidebarCollapsed ? "justify-center px-2" : "justify-between px-2.5"
              } py-1.5 rounded-md text-xs font-medium transition-colors border ${
                active
                  ? "border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-[#0EA5E9]" : "text-[var(--text-muted)]"
                  }`}
                />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </span>
            </Link>
          );
        })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Persistent Sidebar */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] sticky top-0 h-screen overflow-hidden transition-all duration-200 ${
          sidebarCollapsed ? "w-16" : "w-60"
        }`}
      >
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full overflow-y-auto border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="absolute top-4 right-3 w-7 h-7 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)]"
            >
              <X className="w-4 h-4" />
            </button>
            {navContent}
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-40 h-14 semay-header px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs truncate">
              <Link
                href="/dashboard"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                Workspace
              </Link>
              <span className="text-[var(--text-muted)]">/</span>
              <span className="text-[var(--text-primary)] font-medium truncate">
                {breadcrumb}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isViewer && (
              <span className="inline-flex items-center px-2 py-1 rounded-md border border-amber-500/35 bg-amber-500/10 font-mono text-[10px] uppercase tracking-wider text-amber-400">
                READ-ONLY VIEWER
              </span>
            )}

            <div
              className={`hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border text-xs ${
                systemHealthy === false
                  ? "border-amber-500/30 bg-amber-500/10 text-amber-400"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  systemHealthy === true
                    ? "bg-[#10B981]"
                    : systemHealthy === false
                      ? "bg-amber-400"
                      : "bg-[#64748B]"
                }`}
              />
              <span>{systemHealthy === false ? "Degraded" : "Healthy"}</span>
            </div>

            <Link
              href="/notifications"
              aria-label="Notifications"
              className="relative w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#0EA5E9] text-white font-mono text-[9px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Link>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Dark/Light Theme"
              className="w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              {theme === "dark" ? (
                <Sun className="w-3.5 h-3.5" />
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowProfileMenu((prev) => !prev)}
                className="flex items-center gap-2 pl-2 pr-2.5 py-1 rounded-md bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-hairline)] transition-colors cursor-pointer"
              >
                <div className="w-6 h-6 rounded-sm bg-[#0EA5E9] text-white flex items-center justify-center font-mono font-bold text-[10px]">
                  {initials}
                </div>
                <span className="text-xs font-medium text-[var(--text-primary)] max-w-[120px] truncate hidden sm:block">
                  {displayName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>

              {showProfileMenu && (
                <div
                  onMouseLeave={() => setShowProfileMenu(false)}
                  className="absolute right-0 mt-2 w-60 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] shadow-2xl py-2 z-50"
                >
                  <div className="px-4 py-2.5 border-b border-[var(--border-hairline)]">
                    <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {displayName}
                    </p>
                    <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      {activeUser?.email || ""}
                    </p>
                  </div>

                  <div className="py-1">
                    <Link
                      href="/settings"
                      onClick={() => setShowProfileMenu(false)}
                      className="w-full px-4 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface)] flex items-center gap-2.5 transition-colors"
                    >
                      <User className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                      <span>Profile &amp; Settings</span>
                    </Link>
                    <Link
                      href="/billing"
                      onClick={() => setShowProfileMenu(false)}
                      className="w-full px-4 py-2 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-surface)] flex items-center gap-2.5 transition-colors"
                    >
                      <Crown className="w-3.5 h-3.5 text-[#0EA5E9]" />
                      <span>Billing &amp; Plans</span>
                    </Link>
                  </div>

                  <div className="border-t border-[var(--border-hairline)] pt-1 mt-1">
                    <button
                      type="button"
                      onClick={handleSignOut}
                      disabled={signingOut}
                      className="w-full px-4 py-2 text-left text-xs font-semibold text-red-400 hover:bg-red-500/10 flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{signingOut ? "Logging out..." : "Log out"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 min-w-0">
          {children}
        </main>
      </div>
    </div>
  );
}
