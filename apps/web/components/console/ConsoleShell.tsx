"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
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
  Bot,
  Cpu,
  Sliders,
  LifeBuoy,
  Network,
  Zap,
  Search,
  Check,
  Building2,
  ChevronsUpDown,
  Users,
  Server,
  Waypoints,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import { useTheme } from "../ThemeProvider";
import { useOrgRole } from "../../hooks/useOrgRole";
import { useAuthStore } from "../../store/useAuthStore";
import { SemayLogo } from "../SemayLogo";
import { api, getApiErrorMessage } from "../../lib/api";
import { CommandPalette, type CommandItem } from "./CommandPalette";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

export interface ConsoleUser {
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
}

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  match: string;
  tab?: string;
}

/* Nav is ordered by the developer journey: build → resources → observe →
   workspace admin. Every console route is reachable from here, the footer,
   the notification bell, the New-project CTA, or the command palette. */
const ADMIN_NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Platform",
    items: [
      { label: "Platform Health", href: "/admin?tab=overview", icon: Activity, match: "/admin", tab: "overview" },
      { label: "Users & Projects", href: "/admin?tab=users", icon: Shield, match: "/admin", tab: "users" },
      { label: "Plans & Payments", href: "/admin?tab=billing", icon: CreditCard, match: "/admin", tab: "billing" },
    ],
  },
  {
    label: "Support & Safety",
    items: [
      { label: "Support & News", href: "/admin?tab=support", icon: LifeBuoy, match: "/admin", tab: "support" },
      { label: "Audit & Settings", href: "/admin?tab=audit", icon: Sliders, match: "/admin", tab: "audit" },
      { label: "Reports", href: "/admin?tab=reports", icon: FileText, match: "/admin", tab: "reports" },
    ],
  },
];

const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Build",
    items: [
      { label: "Overview", href: "/dashboard", icon: Home, match: "/dashboard" },
      { label: "Projects", href: "/projects", icon: Boxes, match: "/projects" },
      { label: "Deployments", href: "/deployments", icon: Rocket, match: "/deployments" },
      { label: "Templates", href: "/templates", icon: LayoutTemplate, match: "/templates" },
      { label: "Quality Checks", href: "/checks", icon: CheckCircle2, match: "/checks" },
    ],
  },
  {
    label: "Resources",
    items: [
      { label: "Databases", href: "/databases", icon: Database, match: "/databases" },
      { label: "Storage", href: "/storage", icon: HardDrive, match: "/storage" },
      { label: "Domains", href: "/domains", icon: Globe, match: "/domains" },
      { label: "Servers", href: "/compute", icon: Server, match: "/compute" },
      { label: "Pipelines & Cron Jobs", href: "/pipelines", icon: Workflow, match: "/pipelines" },
      { label: "AI Models", href: "/model-router", icon: Cpu, match: "/model-router" },
      { label: "Outbound IP & Images", href: "/network", icon: Network, match: "/network" },
    ],
  },
  {
    label: "Monitor & Protect",
    items: [
      { label: "Monitoring", href: "/monitoring", icon: Activity, match: "/monitoring" },
      { label: "Request History", href: "/traces", icon: Waypoints, match: "/traces" },
      { label: "Edge Cache", href: "/edge-cache", icon: Zap, match: "/edge-cache" },
      { label: "Security Center", href: "/security-center", icon: Shield, match: "/security-center" },
      { label: "Feature Switches", href: "/toggles", icon: Sliders, match: "/toggles" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { label: "Team", href: "/teams", icon: Users, match: "/teams" },
      { label: "Semay Copilot", href: "/copilot", icon: Bot, match: "/copilot" },
      { label: "Support", href: "/support", icon: LifeBuoy, match: "/support" },
    ],
  },
];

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

interface Org {
  id: string;
  name: string;
  role: string;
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
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { isViewer, canMutate } = useOrgRole();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [storedUser, setStoredUser] = useState<ConsoleUser | null>(null);
  // Admin visibility is server-verified only; never trust localStorage role.
  const [verifiedRole, setVerifiedRole] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>("");
  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [creatingOrg, setCreatingOrg] = useState(false);
  const [orgError, setOrgError] = useState("");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [systemHealthy, setSystemHealthy] = useState<boolean | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [announcements, setAnnouncements] = useState<
    Array<{ id: string; title: string; message: string; severity: string }>
  >([]);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [adminTab, setAdminTab] = useState<string>("overview");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const syncTab = () => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      setAdminTab(params.get("tab") || "overview");
    };
    syncTab();
    window.addEventListener("semay-admin-tab-change", syncTab);
    window.addEventListener("popstate", syncTab);
    return () => {
      window.removeEventListener("semay-admin-tab-change", syncTab);
      window.removeEventListener("popstate", syncTab);
    };
  }, [pathname]);

  // Close transient chrome on navigation.
  useEffect(() => {
    setMobileOpen(false);
    setShowProfileMenu(false);
    setOrgMenuOpen(false);
    setPaletteOpen(false);
  }, [pathname]);

  // Command palette shortcut.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    setSidebarCollapsed(localStorage.getItem("semay_sidebar_collapsed") === "true");
    const savedOrg = localStorage.getItem("semay_org_id") || "";
    setActiveOrgId(savedOrg);

    axios
      .get(`${API_URL}/announcements/active`, { timeout: 3000 })
      .then((res) => {
        if (Array.isArray(res.data?.announcements)) {
          setAnnouncements(res.data.announcements);
        }
        if (typeof res.data?.maintenanceMode === "boolean") {
          setMaintenanceMode(res.data.maintenanceMode);
        }
      })
      .catch(() => {});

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

    const isSessionOnly = localStorage.getItem("semay_session_only") === "1";

    try {
      const cachedRaw = sessionStorage.getItem("semay_shell_cache");
      if (cachedRaw && !isSessionOnly) {
        const cached = JSON.parse(cachedRaw);
        if (cached.expiresAt > Date.now()) {
          if (typeof cached.systemHealthy === "boolean") setSystemHealthy(cached.systemHealthy);
          if (Array.isArray(cached.orgs)) setOrgs(cached.orgs);
          if (typeof cached.unreadCount === "number") setUnreadCount(cached.unreadCount);
          return () => window.removeEventListener("semay-notifications-change", onNotifChange);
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

      let orgList: Org[] = [];
      if (orgsRes.status === "fulfilled" && Array.isArray(orgsRes.value.data)) {
        orgList = orgsRes.value.data;
        setOrgs(orgList);
        if (orgList.length > 0) {
          const current = orgList.find((o) => o.id === savedOrg) || orgList[0];
          setActiveOrgId(current.id);
          localStorage.setItem("semay_org_id", current.id);
          localStorage.setItem("semay_org_role", current.role);
          window.dispatchEvent(new Event("semay-org-change"));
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
    return () => window.removeEventListener("semay-notifications-change", onNotifChange);
  }, []);

  useEffect(() => {
    if (!propUser) {
      const hydrated = useAuthStore.getState().hydrate();
      if (hydrated) setStoredUser(hydrated);
    }
    let cancelled = false;
    api
      .get("/auth/profile", { timeout: 4000 })
      .then((res) => {
        const profile = res.data?.data || res.data;
        if (!cancelled && profile) {
          setVerifiedRole(typeof profile.role === "string" ? profile.role : "USER");
          setStoredUser((prev) => ({ ...prev, ...profile }));
        }
      })
      .catch(() => {
        if (!cancelled) setVerifiedRole("USER");
      });
    return () => {
      cancelled = true;
    };
  }, [propUser]);

  // Esc + outside-click for menus; drawer gets scroll-lock, initial focus,
  // a Tab trap, and focus restoration to the menu button.
  useEffect(() => {
    if (!showProfileMenu && !mobileOpen && !orgMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowProfileMenu(false);
        setOrgMenuOpen(false);
        setMobileOpen(false);
      }
      if (e.key === "Tab" && mobileOpen && drawerRef.current) {
        const focusables = drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])',
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (showProfileMenu && !target.closest("[data-profile-menu]")) {
        setShowProfileMenu(false);
      }
      if (orgMenuOpen && !target.closest("[data-org-menu]")) {
        setOrgMenuOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [showProfileMenu, mobileOpen, orgMenuOpen]);

  useEffect(() => {
    if (!mobileOpen) return;
    // Rotating/resizing to desktop hides the drawer via CSS; close it for
    // real so the body scroll-lock below is released.
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (mq.matches) setMobileOpen(false);
    };
    mq.addEventListener("change", onChange);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    drawerRef.current
      ?.querySelector<HTMLElement>("[data-drawer-close]")
      ?.focus();
    return () => {
      mq.removeEventListener("change", onChange);
      document.body.style.overflow = prevOverflow;
      menuButtonRef.current?.focus();
    };
  }, [mobileOpen]);

  const activeUser = propUser ?? storedUser;
  const isSuperAdmin = verifiedRole === "SUPER_ADMIN";
  const displayName =
    activeUser?.firstName || activeUser?.lastName
      ? `${activeUser.firstName ?? ""} ${activeUser.lastName ?? ""}`.trim()
      : activeUser?.email ?? "Developer";
  const initials = (
    (activeUser?.firstName?.[0] ?? "") + (activeUser?.lastName?.[0] ?? "") ||
    activeUser?.email?.[0] ||
    "S"
  ).toUpperCase();
  const activeOrg = orgs.find((o) => o.id === activeOrgId) ?? orgs[0];

  const handleSwitchOrg = (orgId: string) => {
    const chosen = orgs.find((o) => o.id === orgId);
    setActiveOrgId(orgId);
    setOrgMenuOpen(false);
    localStorage.setItem("semay_org_id", orgId);
    if (chosen) {
      localStorage.setItem("semay_org_role", chosen.role);
    }
    sessionStorage.removeItem("semay_shell_cache");
    window.dispatchEvent(new Event("semay-org-change"));
    window.location.reload();
  };

  const handleCreateOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newOrgName.trim();
    if (!name || creatingOrg) return;
    setCreatingOrg(true);
    setOrgError("");
    try {
      const res = await api.post("/organizations", { name });
      localStorage.setItem("semay_org_id", res.data.id);
      localStorage.setItem("semay_org_role", "OWNER");
      sessionStorage.removeItem("semay_shell_cache");
      window.dispatchEvent(new Event("semay-org-change"));
      window.location.reload();
    } catch (err: unknown) {
      setOrgError(getApiErrorMessage(err, "Failed to create workspace."));
      setCreatingOrg(false);
    }
  };

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem("semay_sidebar_collapsed", String(next));
      return next;
    });
  };

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    try {
      await useAuthStore.getState().logout();
    } finally {
      sessionStorage.removeItem("semay_session_only");
      window.location.href = "/login";
    }
  }, []);

  const commandItems = useMemo<CommandItem[]>(() => {
    const go = (href: string) => () => router.push(href);
    const items: CommandItem[] = [];
    if (!isSuperAdmin && canMutate) {
      items.push({ id: "new", label: "New project", hint: "Action", keywords: "create deploy", run: go("/new") });
    }
    const groups = isSuperAdmin ? ADMIN_NAV_GROUPS : NAV_GROUPS;
    for (const group of groups) {
      for (const item of group.items) {
        items.push({
          id: item.href,
          label: item.label,
          hint: group.label,
          run: go(item.href),
        });
      }
    }
    items.push(
      { id: "notifications", label: "Notifications", hint: "Workspace", run: go("/notifications") },
      ...(isSuperAdmin
        ? [{ id: "settings", label: "Account Settings", hint: "Workspace", run: go("/settings") }]
        : [
            { id: "billing", label: "Billing & Plans", hint: "Workspace", keywords: "birr etb payment", run: go("/billing") },
            { id: "settings", label: "Settings", hint: "Workspace", run: go("/settings") },
            { id: "api-keys", label: "API Keys", hint: "Settings", keywords: "token secret key", run: go("/settings?tab=api-keys") },
            { id: "audit-logs", label: "Audit Logs", hint: "Settings", keywords: "history activity who did", run: go("/settings?tab=audit-logs") },
          ]),
      {
        id: "theme",
        label: theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
        hint: "Action",
        run: toggleTheme,
      },
      { id: "signout", label: "Log out", hint: "Action", run: () => void handleSignOut() },
    );
    return items;
  }, [canMutate, handleSignOut, isSuperAdmin, router, theme, toggleTheme]);

  const navLinkClass = (active: boolean, collapsed: boolean) =>
    `flex min-h-10 items-center rounded-md border text-[13px] font-medium transition-colors ${
      collapsed ? "justify-center px-2" : "justify-between px-2.5"
    } ${
      active
        ? "border-[#10B981]/40 bg-[#10B981]/10 text-[var(--text-primary)]"
        : "border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
    }`;

  const renderNavItem = (item: NavItem, collapsed: boolean) => {
    const active = item.tab
      ? pathname === "/admin" && adminTab === item.tab
      : isRouteActive(pathname, item.match);
    const Icon = item.icon;
    return (
      <Link
        key={item.label}
        href={item.href}
        title={collapsed ? item.label : undefined}
        aria-label={collapsed ? item.label : undefined}
        aria-current={active ? "page" : undefined}
        onClick={() => {
          setMobileOpen(false);
          if (item.tab) {
            setAdminTab(item.tab);
            window.dispatchEvent(
              new CustomEvent("semay-admin-tab-change", { detail: item.tab }),
            );
          }
        }}
        className={navLinkClass(active, collapsed)}
      >
        <span className="inline-flex min-w-0 items-center gap-2.5">
          <Icon
            strokeWidth={1.75}
            aria-hidden="true"
            className={`h-[18px] w-[18px] shrink-0 ${
              active ? "text-[var(--accent-text)]" : "text-[var(--text-muted)]"
            }`}
          />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </span>
        {active && !collapsed && (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" aria-hidden="true" />
        )}
      </Link>
    );
  };

  const renderWorkspaceSwitcher = (collapsed: boolean, idSuffix: string) => {
    if (isSuperAdmin || orgs.length === 0 || !activeOrg) return null;
    if (collapsed) {
      return (
        <button
          type="button"
          onClick={() => {
            setSidebarCollapsed(false);
            localStorage.setItem("semay_sidebar_collapsed", "false");
            setOrgMenuOpen(true);
          }}
          title={`Workspace: ${activeOrg.name} (${activeOrg.role}) — switch`}
          aria-label={`Current workspace ${activeOrg.name}, role ${activeOrg.role}. Expand sidebar to switch workspace`}
          className="flex min-h-10 w-full items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
        >
          <Building2 className="h-[18px] w-[18px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
      );
    }
    return (
      <div className="relative" data-org-menu>
        <button
          type="button"
          onClick={() => setOrgMenuOpen((open) => !open)}
          aria-haspopup="menu"
          aria-expanded={orgMenuOpen}
          title={`${activeOrg.name} (${activeOrg.role})`}
          className="flex min-h-11 w-full items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-left transition-colors hover:border-[var(--border-strong)]"
        >
          <Building2
            className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
            strokeWidth={1.75}
            aria-hidden="true"
          />
          {/* Name gets the full column width and ellipsizes on its own line;
              the role badge sits below it instead of squeezing the name
              into "Tsedenia's ..." next to OWNER. Full name in title. */}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium text-[var(--text-primary)]">
              {activeOrg.name}
            </span>
            <span className="mt-1 inline-block rounded-sm border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
              {activeOrg.role}
            </span>
          </span>
          <ChevronsUpDown
            className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
            aria-hidden="true"
          />
        </button>

        {orgMenuOpen && (
          <div
            role="menu"
            aria-label="Switch workspace"
            className="absolute inset-x-0 top-full z-50 mt-1.5 overflow-hidden rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl"
          >
            <p className="px-3 pb-1 pt-2.5 font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
              Workspaces
            </p>
            <div className="semay-scroll max-h-56 overflow-y-auto px-1.5 pb-1.5">
              {orgs.map((org) => {
                const selected = org.id === activeOrg.id;
                return (
                  <button
                    key={org.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    title={`${org.name} (${org.role})`}
                    onClick={() => handleSwitchOrg(org.id)}
                    className={`flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors ${
                      selected
                        ? "bg-[#10B981]/10 text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{org.name}</span>
                    <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      {org.role}
                    </span>
                    {selected && (
                      <Check
                        className="h-4 w-4 shrink-0 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
            <form
              onSubmit={handleCreateOrg}
              className="border-t border-[var(--border-hairline)] p-2"
            >
              <label
                htmlFor={`semay-new-workspace-${idSuffix}`}
                className="px-1 font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]"
              >
                New workspace
              </label>
              <div className="mt-1.5 flex gap-1.5">
                <input
                  id={`semay-new-workspace-${idSuffix}`}
                  value={newOrgName}
                  onChange={(e) => setNewOrgName(e.target.value)}
                  placeholder="e.g. Acme Addis"
                  maxLength={80}
                  disabled={creatingOrg}
                  className="h-10 min-w-0 flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={creatingOrg || !newOrgName.trim()}
                  className="semay-btn-primary inline-flex h-10 shrink-0 items-center gap-1 rounded-md px-3 text-xs font-semibold disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {creatingOrg ? "Creating…" : "Create"}
                </button>
              </div>
              {orgError && (
                <p role="alert" className="semay-danger-text px-1 pt-1.5 text-xs">
                  {orgError}
                </p>
              )}
            </form>
          </div>
        )}
      </div>
    );
  };

  /* `collapsed` is a parameter, not the desktop state: the mobile drawer
     always renders expanded even when the desktop rail is collapsed. */
  const renderNav = (collapsed: boolean, idSuffix: string) => (
    <div className={`flex h-full flex-col gap-2 overflow-hidden py-3 ${collapsed ? "px-2" : "px-3"}`}>
      <div className="shrink-0 space-y-2">
        <div className={`flex items-center ${collapsed ? "flex-col gap-2.5" : "justify-between px-1"}`}>
          <Link
            href="/"
            title="Back to Home"
            aria-label="Semay — back to home"
            className="inline-flex min-h-10 items-center rounded-md"
          >
            <SemayLogo collapsed={collapsed} />
          </Link>
          <button
            type="button"
            onClick={toggleSidebar}
            title={collapsed ? "Expand sidebar" : "Minimize sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Minimize sidebar"}
            aria-expanded={!collapsed}
            className="semay-btn-secondary hidden h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {!isSuperAdmin && canMutate && (
          <Link
            href="/new"
            title="New project"
            aria-label="New project"
            onClick={() => setMobileOpen(false)}
            className={`semay-btn-primary inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-md text-[13px] font-semibold ${
              collapsed ? "px-0" : "px-3"
            }`}
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!collapsed && <span>New project</span>}
          </Link>
        )}

        {isSuperAdmin && !collapsed && (
          <div className="flex items-center justify-between rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-2.5 py-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              Platform Admin
            </span>
            <span className="h-1.5 w-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
          </div>
        )}

        {renderWorkspaceSwitcher(collapsed, idSuffix)}
      </div>

      <div className="semay-scroll min-h-0 flex-1 overflow-y-auto pr-0.5">
        {projectNav ? (
          <nav aria-label="Project Navigation" className="space-y-3">
            <Link
              href="/projects"
              onClick={() => setMobileOpen(false)}
              title={collapsed ? "Back to Projects" : undefined}
              aria-label="Back to Projects"
              className={`flex min-h-10 items-center gap-2 rounded-md border border-[var(--border-hairline)] px-2.5 text-[13px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] ${
                collapsed ? "justify-center" : ""
              }`}
            >
              <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              {!collapsed && <span>Back to Projects</span>}
            </Link>
            {!collapsed && (
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2">
                <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]" title={projectNav.projectName}>
                  {projectNav.projectName}
                </p>
                {projectNav.projectStatus && (
                  <p className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">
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
                    title={collapsed ? sec.label : undefined}
                    aria-label={sec.label}
                    aria-current={active ? "true" : undefined}
                    onClick={() => {
                      projectNav.onSelectSection(sec.id);
                      setMobileOpen(false);
                    }}
                    className={`${navLinkClass(active, collapsed)} w-full`}
                  >
                    <span className="truncate">
                      {collapsed ? sec.label.slice(0, 2) : sec.label}
                    </span>
                    {active && !collapsed && (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#10B981]" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : (
          <nav
            aria-label={isSuperAdmin ? "Platform admin navigation" : "Console navigation"}
            className="space-y-4 pt-1"
          >
            {(isSuperAdmin ? ADMIN_NAV_GROUPS : NAV_GROUPS).map((group) => (
              <div key={group.label} className="space-y-0.5">
                {!collapsed && (
                  <p className="px-2.5 pb-1 font-mono text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                    {group.label}
                  </p>
                )}
                {group.items.map((item) => renderNavItem(item, collapsed))}
              </div>
            ))}
          </nav>
        )}
      </div>

      <div className="shrink-0 space-y-0.5 border-t border-[var(--border-hairline)] pt-2">
        {(isSuperAdmin
          ? [{ label: "Account Settings", href: "/settings", icon: Settings, match: "/settings" }]
          : [
              { label: "Billing", href: "/billing", icon: CreditCard, match: "/billing" },
              { label: "Settings", href: "/settings", icon: Settings, match: "/settings" },
            ]
        ).map((item) => renderNavItem(item, collapsed))}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop persistent sidebar */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] transition-[width] duration-200 motion-reduce:transition-none lg:flex ${
          sidebarCollapsed ? "w-16" : "w-60"
        }`}
      >
        {renderNav(sidebarCollapsed, "desktop")}
      </aside>

      {/* Mobile drawer — always expanded, regardless of desktop collapse */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Console navigation"
            className="relative z-10 h-full w-72 max-w-[85vw] overflow-hidden border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-2xl"
          >
            <button
              type="button"
              data-drawer-close
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="semay-btn-secondary absolute right-3 top-3 z-10 flex h-10 w-10 items-center justify-center rounded-md text-[var(--text-muted)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {renderNav(false, "drawer")}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar — at 375px: menu, breadcrumb (current page only),
            search, notifications, theme, avatar. Language, viewer badge,
            health, and the profile name collapse away below sm/md. */}
        <header className="semay-header sticky top-0 z-40 flex h-14 items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              className="semay-btn-secondary flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-[13px]">
              <Link
                href={isSuperAdmin ? "/admin" : "/dashboard"}
                className="hidden shrink-0 rounded-sm text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)] sm:inline"
              >
                {isSuperAdmin ? "Platform" : "Workspace"}
              </Link>
              <span className="hidden shrink-0 text-[var(--text-muted)] sm:inline" aria-hidden="true">
                /
              </span>
              <span
                aria-current="page"
                title={breadcrumb}
                className="truncate font-medium text-[var(--text-primary)]"
              >
                {breadcrumb}
              </span>
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Search pages and actions (Command K)"
              aria-keyshortcuts="Meta+K Control+K"
              className="semay-btn-secondary flex h-10 items-center justify-center gap-2 rounded-md px-2.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] md:min-w-44 md:justify-start md:px-3"
            >
              <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden flex-1 text-left text-[13px] md:inline">Jump to…</span>
              <kbd className="hidden shrink-0 rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[11px] md:inline">
                ⌘K
              </kbd>
            </button>

            <span className="hidden md:inline-flex">
            </span>

            {isViewer && (
              <span
                title="You have read-only access to this workspace"
                className="semay-warn-text hidden items-center rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 font-mono text-xs uppercase tracking-wider sm:inline-flex"
              >
                Read-only viewer
              </span>
            )}

            <div
              className={`hidden items-center gap-2 rounded-md border px-2.5 py-1 text-xs lg:inline-flex ${
                systemHealthy === false
                  ? "semay-warn-text border-amber-500/30 bg-amber-500/10"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  systemHealthy === true
                    ? "bg-[#10B981]"
                    : systemHealthy === false
                      ? "bg-amber-400"
                      : "bg-[#64748B]"
                }`}
                aria-hidden="true"
              />
              <span>
                {systemHealthy === false
                  ? "Degraded"
                  : systemHealthy === true
                    ? "Healthy"
                    : "Checking…"}
              </span>
            </div>

            <Link
              href="/notifications"
              aria-label={
                unreadCount > 0
                  ? `Notifications, ${unreadCount} unread`
                  : "Notifications"
              }
              className="semay-btn-secondary relative flex h-10 w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#047857] px-1 font-mono text-[10px] font-bold text-white"
                >
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </Link>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              aria-pressed={theme === "light"}
              className="semay-btn-secondary flex h-10 w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <div className="relative" data-profile-menu>
              <button
                type="button"
                onClick={() => setShowProfileMenu((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={showProfileMenu}
                aria-label={`Account menu for ${displayName}`}
                className="flex min-h-10 items-center gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1 pl-1.5 pr-1.5 transition-colors hover:bg-[var(--bg-elevated)] sm:pr-2.5"
              >
                <span
                  className="flex h-7 w-7 items-center justify-center rounded-sm bg-[#047857] font-mono text-xs font-bold text-white"
                  aria-hidden="true"
                >
                  {initials}
                </span>
                <span className="hidden max-w-[120px] truncate text-[13px] font-medium text-[var(--text-primary)] sm:block">
                  {displayName}
                </span>
                <ChevronDown
                  className="hidden h-3.5 w-3.5 text-[var(--text-muted)] sm:block"
                  aria-hidden="true"
                />
              </button>

              {showProfileMenu && (
                <div
                  role="menu"
                  aria-label="Account"
                  className="absolute right-0 z-50 mt-2 w-60 max-w-[calc(100vw-1.5rem)] rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] py-2 shadow-2xl"
                >
                  <div className="border-b border-[var(--border-hairline)] px-4 py-2.5">
                    <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]" title={displayName}>
                      {displayName}
                    </p>
                    <p className="truncate font-mono text-xs text-[var(--text-muted)]" title={activeUser?.email || ""}>
                      {activeUser?.email || ""}
                    </p>
                    {isViewer && (
                      <p className="semay-warn-text pt-1 font-mono text-xs uppercase tracking-wider sm:hidden">
                        Read-only viewer
                      </p>
                    )}
                  </div>

                  <div className="py-1">
                    <Link
                      href="/settings"
                      role="menuitem"
                      onClick={() => setShowProfileMenu(false)}
                      className="flex min-h-10 items-center gap-2.5 px-4 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface)]"
                    >
                      <User className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>Profile &amp; Settings</span>
                    </Link>
                    <Link
                      href={isSuperAdmin ? "/admin?tab=billing" : "/billing"}
                      role="menuitem"
                      onClick={() => setShowProfileMenu(false)}
                      className="flex min-h-10 items-center gap-2.5 px-4 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface)]"
                    >
                      <Crown className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>{isSuperAdmin ? "Plans & Payments" : "Billing & Plans"}</span>
                    </Link>
                    <div className="flex min-h-10 items-center justify-between gap-2.5 px-4 md:hidden">
                      <span className="text-[13px] text-[var(--text-primary)]">Language</span>
                    </div>
                  </div>

                  <div className="mt-1 border-t border-[var(--border-hairline)] pt-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleSignOut}
                      disabled={signingOut}
                      className="semay-danger-text flex min-h-10 w-full items-center gap-2.5 px-4 text-left text-[13px] font-semibold transition-colors hover:bg-red-500/10 disabled:opacity-50"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      <span>{signingOut ? "Logging out…" : "Log out"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="min-w-0 flex-1">
          {(maintenanceMode || announcements.length > 0) && (
            <div className="space-y-2 px-4 pt-3 sm:px-6 lg:px-8">
              {maintenanceMode && (
                <div role="status" className="semay-warn-text rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2 text-[13px]">
                  <strong className="font-semibold">Maintenance Mode Active:</strong> Platform maintenance is in progress. Non-essential changes may be restricted.
                </div>
              )}
              {announcements.map((a) => (
                <div
                  key={a.id}
                  role="status"
                  className={`rounded-md border px-4 py-2 text-[13px] ${
                    a.severity === "CRITICAL"
                      ? "semay-danger-text border-rose-500/40 bg-rose-500/10"
                      : a.severity === "WARNING" || a.severity === "MAINTENANCE"
                        ? "semay-warn-text border-amber-500/40 bg-amber-500/10"
                        : "semay-info-text border-[#10B981]/40 bg-[#10B981]/10"
                  }`}
                >
                  <strong className="font-semibold">{a.title}:</strong> {a.message}
                </div>
              ))}
            </div>
          )}
          {children}
        </main>
      </div>

      {paletteOpen && (
        <CommandPalette items={commandItems} onClose={() => setPaletteOpen(false)} />
      )}
    </div>
  );
}
