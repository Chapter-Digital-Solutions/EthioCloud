"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import axios from "axios";
import {
  LayoutGrid,
  PlusSquare,
  Database,
  HardDrive,
  CreditCard,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { useTheme } from "../ThemeProvider";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export interface ConsoleUser {
  id?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
}

const NAV_ITEMS = [
  { label: "Overview", href: "/dashboard", icon: LayoutGrid },
  { label: "New Deployment", href: "/new", icon: PlusSquare },
  { label: "Databases", href: "/databases", icon: Database },
  { label: "Object Storage", href: "/storage", icon: HardDrive },
  { label: "Billing (ETB)", href: "/billing", icon: CreditCard },
  { label: "Settings", href: "/settings", icon: Settings },
] as const;

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard" || pathname.startsWith("/projects");
  }
  return pathname === href || pathname.startsWith(`${href}/`);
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
  const [mobileOpen, setMobileOpen] = useState(false);
  const [storedUser, setStoredUser] = useState<ConsoleUser | null>(null);
  const [signingOut, setSigningOut] = useState(false);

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
      const refreshToken = localStorage.getItem("refresh_token");
      if (refreshToken) {
        await axios.post(`${API_URL}/auth/logout`, { refreshToken }).catch(() => {});
      }
    } finally {
      localStorage.removeItem("token");
      localStorage.removeItem("access_token");
      localStorage.removeItem("refresh_token");
      localStorage.removeItem("user");
      sessionStorage.removeItem("semay_session_only");
      window.location.href = "/login";
    }
  };

  const navContent = (
    <div className="flex flex-col justify-between h-full py-5 px-4">
      <div className="space-y-6">
        {/* Brand */}
        <div className="flex items-center justify-between px-2">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2.5 outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] rounded-md"
          >
            <div className="w-7 h-7 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-xs">
              S
            </div>
            <span className="font-display font-bold text-sm tracking-tight text-[var(--text-primary)]">
              Semay
            </span>
          </Link>
          <span className="font-mono text-[10px] uppercase tracking-widest px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
            Console
          </span>
        </div>

        {/* Navigation Links */}
        <nav aria-label="Console Navigation" className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = isRouteActive(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between px-3 py-2.5 rounded-md text-xs font-medium transition-colors border ${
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
        </nav>
      </div>

      {/* Bottom Edge Telemetry */}
      <div className="pt-4 border-t border-[var(--border-hairline)] px-2 space-y-1 font-mono text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center gap-2 text-[#10B981]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
          <span>Addis Edge • Operational</span>
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">
          ET-ADD-1 • Caddy TLS 1.3
        </p>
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
            {/* Live Addis Ababa Edge Status Pill */}
            <div className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 font-mono text-[11px] text-[#10B981]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
              <span>Addis Edge Operational</span>
            </div>

            {/* Dark / Light Mode Toggle */}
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

            {/* User Profile Badge */}
            <Link
              href="/settings"
              className="hidden sm:inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors"
            >
              <span className="w-5 h-5 rounded-sm bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-mono text-[10px] font-bold flex items-center justify-center">
                {initials}
              </span>
              <span className="text-xs font-medium text-[var(--text-primary)] max-w-[130px] truncate">
                {displayName}
              </span>
            </Link>

            {/* Sign Out */}
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md semay-btn-secondary text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {signingOut ? "Signing out..." : "Sign Out"}
              </span>
            </button>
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
