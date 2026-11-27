"use client";

import { usePathname } from "next/navigation";
import { Navbar } from "./Navbar";

const CONSOLE_OR_AUTH_ROUTES = [
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/dashboard",
  "/projects",
  "/databases",
  "/storage",
  "/new",
  "/billing",
  "/settings",
];

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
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
