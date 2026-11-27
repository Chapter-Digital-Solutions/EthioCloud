"use client";

import Link from "next/link";
import { useState, useEffect } from "react";
import { Sun, Moon, ArrowRight, Menu, X } from "lucide-react";
import { useTheme } from "./ThemeProvider";

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    const token =
      typeof window !== "undefined"
        ? localStorage.getItem("token") || localStorage.getItem("access_token")
        : null;
    setIsLoggedIn(Boolean(token));
  }, []);

  return (
    <header className="fixed top-0 inset-x-0 h-16 z-50 semay-header">
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between">
        {/* Left: Semay Monogram + Wordmark */}
        <Link
          href="/"
          className="flex items-center gap-2.5 outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-strong)] rounded-md"
        >
          <div className="w-7 h-7 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] flex items-center justify-center font-mono font-bold text-xs">
            S
          </div>
          <span className="text-sm font-semibold tracking-tight text-[var(--text-primary)]">
            Semay
          </span>
        </Link>

        {/* Center Links */}
        <nav className="hidden md:flex items-center gap-7">
          <Link
            href="/#ch-simulator"
            className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            Simulator
          </Link>
          <Link
            href="/#ch-tour"
            className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            Platform
          </Link>
          <Link
            href="/#ch-edge"
            className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            Addis Edge
          </Link>
          <Link
            href="/#ch-pricing"
            className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            Pricing
          </Link>
        </nav>

        {/* Right: Dark/Light Toggle + Start Deploying */}
        <div className="hidden md:flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Dark/Light Theme"
            className="w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {theme === "dark" ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {!isLoggedIn && (
            <Link
              href="/login"
              className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Log in
            </Link>
          )}

          <Link
            href={isLoggedIn ? "/dashboard" : "/register"}
            className="h-8 px-4 rounded-md semay-btn-primary inline-flex items-center gap-1.5 text-xs font-semibold"
          >
            <span>Start Deploying</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {/* Mobile Controls */}
        <div className="md:hidden flex items-center gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Dark/Light Theme"
            className="w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)]"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle menu"
            className="w-8 h-8 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)]"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="md:hidden semay-glass-overlay mx-4 mt-2 rounded-md p-4 space-y-2">
          <Link
            href="/#pipeline"
            onClick={() => setMobileOpen(false)}
            className="block py-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]"
          >
            Pipeline
          </Link>
          <Link
            href="/#canvas"
            onClick={() => setMobileOpen(false)}
            className="block py-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]"
          >
            Platform
          </Link>
          <Link
            href="/#edge"
            onClick={() => setMobileOpen(false)}
            className="block py-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]"
          >
            Addis Edge
          </Link>
          <Link
            href="/#pricing"
            onClick={() => setMobileOpen(false)}
            className="block py-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]"
          >
            Pricing
          </Link>
          <div className="pt-3 border-t border-[var(--border-hairline)] flex items-center gap-2">
            {!isLoggedIn && (
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="flex-1 h-9 rounded-md semay-btn-secondary flex items-center justify-center text-xs font-mono"
              >
                Log in
              </Link>
            )}
            <Link
              href={isLoggedIn ? "/dashboard" : "/register"}
              onClick={() => setMobileOpen(false)}
              className="flex-1 h-9 rounded-md semay-btn-primary flex items-center justify-center text-xs font-semibold"
            >
              Start Deploying &rarr;
            </Link>
          </div>
        </div>
      )}
    </header>
  );
}
