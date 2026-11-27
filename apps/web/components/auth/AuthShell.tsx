"use client";

import Link from "next/link";
import { Sun, Moon } from "lucide-react";
import { useTheme } from "../ThemeProvider";
import { Auth3DBackdrop } from "./Auth3DBackdrop";

export function AuthShell({
  children,
}: {
  children: React.ReactNode;
  rightPane?: React.ReactNode;
}) {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="relative min-h-screen flex flex-col justify-between bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-clip px-6 sm:px-14 lg:px-16 py-8 sm:py-10">
      {/* Full-Viewport Architectural Grid + 3D Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-[0.04]"
        style={{
          backgroundImage:
            "linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />
      <div className="pointer-events-none fixed inset-0 z-0 opacity-75">
        <Auth3DBackdrop />
      </div>

      {/* Top Bar: Semay Emblem + Dark/Light Toggle */}
      <header className="relative z-10 flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] rounded-md"
        >
          <div className="w-7 h-7 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-xs">
            S
          </div>
          <span className="font-display font-bold text-sm tracking-tight text-[var(--text-primary)]">
            Semay
          </span>
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label="Toggle Dark/Light Theme"
          className="w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </header>

      {/* Centered Transparent Form */}
      <main className="relative z-10 w-full max-w-md mx-auto my-auto py-8 bg-transparent">
        {children}
      </main>

      {/* Minimal Footer */}
      <footer className="relative z-10 flex items-center justify-between font-mono text-[11px] text-[var(--text-muted)]">
        <span>&copy; 2026 Semay Cloud</span>
        <span>Addis Ababa, ET</span>
      </footer>
    </div>
  );
}
