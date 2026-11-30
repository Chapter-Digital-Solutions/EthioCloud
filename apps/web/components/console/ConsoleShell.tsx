"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import axios from "axios";
import {
  Home,
  Database,
  HardDrive,
  CloudUpload,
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
  Users,
  KeyRound,
  Bell,
} from "lucide-react";
import { useTheme } from "../ThemeProvider";
import { useOrgRole } from "../../hooks/useOrgRole";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export interface ConsoleUser {
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
}

const NAV_ITEMS = [
  { label: "Overview", href: "/dashboard", icon: Home, match: "/dashboard" },
  { label: "New Deployment", href: "/new", icon: CloudUpload, match: "/new" },
  { label: "Templates", href: "/templates", icon: LayoutTemplate, match: "/templates" },
  { label: "Databases", href: "/databases", icon: Database, match: "/databases" },
  { label: "Object Storage", href: "/storage", icon: HardDrive, match: "/storage" },
  { label: "Teams", href: "/teams", icon: Users, match: "/teams" },
  { label: "Audit Logs", href: "/audit-logs", icon: FileText, match: "/audit-logs" },
  { label: "API Keys", href: "/api-keys", icon: KeyRound, match: "/api-keys" },
  { label: "Notifications", href: "/notifications", icon: Bell, match: "/notifications" },
  { label: "Billing", href: "/billing", icon: CreditCard, match: "/billing" },
  { label: "Settings", href: "/settings", icon: Settings, match: "/settings" },
] as const;

function isRouteActive(pathname: string, match: string): boolean {
  if (match === "/dashboard") return pathname === "/dashboard";
  return pathname === match || pathname.startsWith(`${match}/`);
}

export function ConsoleShell({
  children,
  breadcrumb = "Overview",
  user: propUser,
}: {
  children: React.ReactNode;
  breadcrumb?: string;
  user?: ConsoleUser | null;
}) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const { isViewer } = useOrgRole();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [storedUser, setStoredUser] = useState<ConsoleUser | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [orgs, setOrgs] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [activeOrgId, setActiveOrgId] = useState<string>("");

  useEffect(() => {
    const savedOrg = localStorage.getItem("semay_org_id") || "";
    setActiveOrgId(savedOrg);
    axios
      .get(`${API_URL}/organizations`, { withCredentials: true })
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : [];
        setOrgs(list);
        if (list.length > 0) {
          const current = list.find((o) => o.id === savedOrg) || list[0];
          setActiveOrgId(current.id);
          localStorage.setItem("semay_org_id", current.id);
          localStorage.setItem("semay_org_role", current.role);
        }
      })
      .catch(() => {});
  }, []);

  const handleSwitchOrg = (orgId: string) => {
    const chosen = orgs.find((o) => o.id === orgId);
    setActiveOrgId(orgId);
    localStorage.setItem("semay_org_id", orgId);
    if (chosen) {
      localStorage.setItem("semay_org_role", chosen.role);
    }
    window.dispatchEvent(new Event("semay-org-change"));
    window.location.reload();
  };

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

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await axios.post(`${API_URL}/auth/logout`, {}, { withCredentials: true }).catch(() => {});
    } finally {
      localStorage.removeItem("user");
      sessionStorage.removeItem("semay_session_only");
      window.location.href = "/login";
    }
  };

  const navContent = (
    <div className="flex flex-col justify-between h-full py-5 px-4 pb-14">
      <div className="space-y-6">
        {/* Brand */}
        <Link href="/" title="Back to Home" className="flex items-center justify-between px-2 group">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-xs">
              S
            </div>
            <span className="font-display font-bold text-base tracking-tight text-[var(--text-primary)]">
              Semay
            </span>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
            CONSOLE
          </span>
        </Link>

        {/* Workspace / Org Switcher */}
        {orgs.length > 0 && (
          <div className="px-1">
            <label className="block font-mono text-[9px] uppercase tracking-widest text-[var(--text-muted)] mb-1 px-1">
              Workspace
            </label>
            <select
              aria-label="Workspace Switcher"
              value={activeOrgId}
              onChange={(e) => handleSwitchOrg(e.target.value)}
              className="w-full h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] font-mono text-[11px] focus:outline-none focus:border-[#10B981]"
            >
              {orgs.map((org) => (
                <option key={org.id} value={org.id}>
                  {org.name} ({org.role})
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 10-Item Navigation Links */}
        <nav aria-label="Console Navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = isRouteActive(pathname, item.match);
            const Icon = item.icon;
            return (
              <Link
                key={item.label}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors border ${
                  active
                    ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon
                    className={`w-4 h-4 ${
                      active ? "text-[#10B981]" : "text-[var(--text-muted)]"
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {active && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                )}
              </Link>
            );
          })}
          {(activeUser?.role === "ADMIN" || activeUser?.role === "SUPER_ADMIN") && (
            <Link
              href="/admin"
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between px-3 py-2 rounded-md text-xs font-medium transition-colors border ${
                isRouteActive(pathname, "/admin")
                  ? "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
              }`}
            >
              <span className="inline-flex items-center gap-2.5">
                <Shield
                  className={`w-4 h-4 ${
                    isRouteActive(pathname, "/admin")
                      ? "text-[#10B981]"
                      : "text-[var(--text-muted)]"
                  }`}
                />
                <span>Admin</span>
              </span>
              {isRouteActive(pathname, "/admin") && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
              )}
            </Link>
          )}
        </nav>
      </div>

      {/* Bottom Edge Telemetry & Region */}
      <div className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
        <Link
          href="/billing"
          className="block px-2 py-1.5 rounded-md hover:bg-[var(--bg-surface)] transition-colors"
        >
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#10B981]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
            <span>Starter Plan • Addis Edge</span>
          </div>
          <p className="font-mono text-[10px] text-[var(--text-muted)] mt-0.5 pl-3.5">
            Operational • Manage Plan &rarr;
          </p>
        </Link>

        <div className="flex items-center justify-between px-2 py-1 text-[var(--text-muted)] rounded-md">
          <div className="flex items-center gap-2.5">
            <div className="w-4 h-4 rounded-full overflow-hidden border border-[var(--border-strong)] flex flex-col flex-shrink-0">
              <div className="h-[33.3%] bg-[#078930]" />
              <div className="h-[33.3%] bg-[#FCDD09] flex items-center justify-center">
                <div className="w-1 h-1 rounded-full bg-[#0F47AF]" />
              </div>
              <div className="h-[33.3%] bg-[#DA121A]" />
            </div>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              Ethiopia (Addis Ababa)
            </span>
          </div>
          <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Persistent Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)] sticky top-0 h-screen">
        {navContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw] h-full border-r border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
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
        <header className="sticky top-0 z-40 h-16 semay-header px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 font-mono text-xs truncate">
              <Link
                href="/dashboard"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                workspace
              </Link>
              <span className="text-[var(--text-muted)]">/</span>
              <span className="text-[var(--text-primary)] font-medium truncate">
                {breadcrumb.toLowerCase()}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {isViewer && (
              <span className="inline-flex items-center px-2 py-1 rounded-md border border-amber-500/35 bg-amber-500/10 font-mono text-[10px] uppercase tracking-wider text-amber-400">
                READ-ONLY VIEWER
              </span>
            )}
            <div className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 font-mono text-[11px] text-[#10B981]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
              <span>Addis Edge Operational</span>
            </div>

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
                className="flex items-center gap-2.5 pl-2 pr-2.5 py-1 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-surface)] border border-[var(--border-hairline)] transition-colors cursor-pointer"
              >
                <div className="w-7 h-7 rounded-sm bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-[11px]">
                  {initials}
                </div>
                <div className="text-left hidden sm:block leading-tight">
                  <p className="text-xs font-semibold text-[var(--text-primary)] max-w-[130px] truncate">
                    {displayName}
                  </p>
                  <p className="font-mono text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                    {activeUser?.role || "USER"}
                  </p>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>

              {showProfileMenu && (
                <div
                  onMouseLeave={() => setShowProfileMenu(false)}
                  className="absolute right-0 mt-2 w-60 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-strong)] shadow-2xl py-2 z-50"
                >
                  <div className="px-4 py-2.5 border-b border-[var(--border-hairline)]">
                    <p className="text-xs font-bold text-[var(--text-primary)] truncate">
                      {displayName}
                    </p>
                    <p className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      {activeUser?.email || ""}
                    </p>
                    <p className="text-[10px] font-mono text-[#10B981] mt-1 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                      Verified Account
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
                      <Crown className="w-3.5 h-3.5 text-[#10B981]" />
                      <span>Upgrade Plan</span>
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
                      <span>{signingOut ? "Logging out..." : "Log Out"}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 px-4 sm:px-8 py-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
