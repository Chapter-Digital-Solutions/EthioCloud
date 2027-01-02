"use client";

import Link from "next/link";
import { Sun, Moon } from "lucide-react";
import { useTheme } from "../ThemeProvider";
import { SemayLogo } from "../SemayLogo";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";
import dynamic from "next/dynamic";

const Auth3DBackdrop = dynamic(
  () => import("./Auth3DBackdrop").then((m) => m.Auth3DBackdrop),
  { ssr: false },
);

export function AuthShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="relative min-h-screen flex flex-col justify-between bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip px-4 sm:px-14 lg:px-16 py-6 sm:py-10">
      {/* Architectural grid + 3D backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.04]"
        style={{
          backgroundImage:
            "linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
      <div className="pointer-events-none fixed inset-0 z-0 opacity-75" aria-hidden="true">
        <Auth3DBackdrop />
      </div>

      {/* Top bar: Semay emblem + language + theme */}
      <header className="relative z-10 flex items-center justify-between gap-3">
        <Link
          href="/"
          aria-label="Semay — home"
          className="inline-flex min-h-10 items-center rounded-md semay-focusable"
        >
          <SemayLogo />
        </Link>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-pressed={theme === "light"}
            className="w-10 h-10 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Centered form */}
      <main className="relative z-10 w-full max-w-md mx-auto my-auto py-8 bg-transparent">
        {children}
      </main>

      {/* Footer: real routes + real support inbox, 40px targets */}
      <footer className="relative z-10 flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[12px] text-[var(--text-muted)]">
        <span>© 2026 Semay · Addis Ababa, ET</span>
        <span className="ml-auto flex flex-wrap items-center gap-x-5">
          <Link href="/privacy" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">
            Privacy
          </Link>
          <Link href="/terms" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">
            Terms
          </Link>
          <a href={SUPPORT_MAILTO} className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">
            {SUPPORT_EMAIL}
          </a>
        </span>
      </footer>
    </div>
  );
}
