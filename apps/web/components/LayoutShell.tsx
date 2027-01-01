"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { Navbar } from "./Navbar";
import { ConsoleShell } from "./console/ConsoleShell";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../lib/site";
import { PublicChatWidget } from "./PublicChatWidget";

const AUTH_ROUTES = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/invite",
];

const CONSOLE_OR_AUTH_ROUTES = [
  ...AUTH_ROUTES,
  "/dashboard",
  "/projects",
  "/deployments",
  "/checks",
  "/new",
  "/templates",
  "/domains",
  "/compute",
  "/pipelines",
  "/model-router",
  "/network",
  "/monitoring",
  "/traces",
  "/edge-cache",
  "/security-center",
  "/toggles",
  "/copilot",
  "/support",
  "/teams",
  "/audit-logs",
  "/api-keys",
  "/notifications",
  "/billing",
  "/settings",
  "/admin",
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  // Databases/storage are the only console pages that don't render their
  // own ConsoleShell, so the shell is supplied here.
  if (pathname === "/databases" || pathname?.startsWith("/databases/")) {
    return <ConsoleShell breadcrumb="Databases">{children}</ConsoleShell>;
  }
  if (pathname === "/storage" || pathname?.startsWith("/storage/")) {
    return <ConsoleShell breadcrumb="Storage">{children}</ConsoleShell>;
  }

  const isBareRoute = CONSOLE_OR_AUTH_ROUTES.some(
    (route) => pathname === route || pathname?.startsWith(`${route}/`),
  );

  if (isBareRoute) {
    const isAuthRoute = AUTH_ROUTES.some(
      (route) => pathname === route || pathname?.startsWith(`${route}/`),
    );
    return (
      <main className="flex-1 flex flex-col min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
        {/* Public Semay Bot helps visitors on auth pages too; the
            authenticated console has its own Copilot page instead. */}
        {isAuthRoute && <PublicChatWidget />}
      </main>
    );
  }

  return (
    <>
      <Navbar />
      <main className="flex-1 flex flex-col pt-16 min-h-screen overflow-x-clip relative bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
      </main>
      {pathname !== "/" && (
        <footer className="border-t border-[var(--border-hairline)] px-4 sm:px-6 lg:px-8 py-8">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-mono text-[var(--text-muted)]">
            <span className="text-[var(--text-primary)] font-semibold">Semay</span>
            <Link href="/about" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">About</Link>
            <Link href="/#ch-pricing" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Pricing (ETB)</Link>
            <Link href="/contact" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Contact</Link>
            <Link href="/privacy" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Privacy Policy</Link>
            <Link href="/terms" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Terms of Service</Link>
            <a href={SUPPORT_MAILTO} className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">{SUPPORT_EMAIL}</a>
            <span className="ml-auto">Addis Ababa, Ethiopia</span>
          </div>
        </footer>
      )}
      <PublicChatWidget />
    </>
  );
}
