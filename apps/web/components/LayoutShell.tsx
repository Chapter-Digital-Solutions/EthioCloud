"use client";

import { usePathname } from "next/navigation";
import { Navbar } from "./Navbar";
import { ConsoleShell } from "./console/ConsoleShell";

const CONSOLE_OR_AUTH_ROUTES = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/invite",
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

  if (pathname?.startsWith("/databases")) {
    return <ConsoleShell breadcrumb="Databases">{children}</ConsoleShell>;
  }

  if (pathname?.startsWith("/storage")) {
    return <ConsoleShell breadcrumb="Storage">{children}</ConsoleShell>;
  }

  const isBareRoute = CONSOLE_OR_AUTH_ROUTES.some((route) =>
    pathname?.startsWith(route),
  );

  if (isBareRoute) {
    return (
      <main className="flex-1 flex flex-col min-h-screen overflow-x-clip bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
      </main>
    );
  }

  return (
    <>
      <Navbar />
      <main className="flex-1 flex flex-col pt-16 min-h-screen overflow-x-clip relative bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        {children}
      </main>
    </>
  );
}
