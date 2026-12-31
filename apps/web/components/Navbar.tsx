"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import { SemayLogo } from "./SemayLogo";
import { Sun, Moon, ArrowRight, Menu, X } from "lucide-react";
import { useTheme } from "./ThemeProvider";
import { LanguageToggle, useLanguage } from "../lib/i18n";

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const { t } = useLanguage();
  const pathname = usePathname();

  // Re-check the session hint on navigation, tab focus, and cross-tab
  // storage changes so the CTA never offers "Log in" to a signed-in user
  // (or the reverse after sign-out in another tab).
  useEffect(() => {
    const sync = () => setIsLoggedIn(Boolean(localStorage.getItem("user")));
    sync();
    window.addEventListener("focus", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("focus", sync);
      window.removeEventListener("storage", sync);
    };
  }, [pathname]);

  // Close the mobile menu on route change and on Escape.
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  return (
    <header className="fixed top-0 inset-x-0 h-16 z-50 semay-header">
      <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between">
        {/* Left: Semay Monogram + Wordmark */}
        <Link
          href="/"
          className="flex min-h-10 items-center rounded-md semay-focusable" aria-label="Semay — home"
        >
          <SemayLogo />
        </Link>

        {/* Center Links */}
        <nav className="hidden md:flex items-center gap-7">
          <Link
            href="/#ch-simulator"
            className="inline-flex min-h-10 items-center text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors semay-focusable"
          >
            {t("nav.simulator")}
          </Link>
          <Link
            href="/#ch-tour"
            className="inline-flex min-h-10 items-center text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors semay-focusable"
          >
            {t("nav.platform")}
          </Link>
          <Link
            href="/#ch-why"
            className="inline-flex min-h-10 items-center text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors semay-focusable"
          >
            {t("nav.why")}
          </Link>
          <Link
            href="/#ch-pricing"
            className="inline-flex min-h-10 items-center text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors semay-focusable"
          >
            {t("nav.pricing")}
          </Link>
        </nav>

        {/* Right: Dark/Light Toggle + Start Deploying */}
        <div className="hidden md:flex items-center gap-2.5">
          <LanguageToggle className="semay-lang-toggle" />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-pressed={theme === "light"}
            className="w-10 h-10 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {!isLoggedIn && (
            <Link
              href="/login"
              className="h-10 px-3.5 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              {t("nav.login")}
            </Link>
          )}

          <Link
            href={isLoggedIn ? "/dashboard" : "/register"}
            className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center gap-1.5 text-xs font-semibold"
          >
            <span>{t("nav.start")}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {/* Mobile Controls */}
        <div className="md:hidden flex items-center gap-2">
          <span className="hidden min-[420px]:inline-flex">
            <LanguageToggle className="semay-lang-toggle" />
          </span>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-pressed={theme === "light"}
            className="w-10 h-10 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            aria-expanded={mobileOpen}
            aria-controls="semay-mobile-menu"
            className="w-10 h-10 rounded-md semay-btn-secondary flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
          >
            {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <nav id="semay-mobile-menu" aria-label="Mobile" className="md:hidden semay-glass-overlay semay-scroll mx-4 mt-2 max-h-[calc(100dvh-5.5rem)] overflow-y-auto rounded-md p-2">
          <Link
            href="/#ch-simulator"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            {t("nav.simulator")}
          </Link>
          <Link
            href="/#ch-tour"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            {t("nav.platform")}
          </Link>
          <Link
            href="/#ch-why"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            {t("nav.why")}
          </Link>
          <Link
            href="/#ch-pricing"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            {t("nav.pricing")}
          </Link>
          <Link
            href="/about"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            About
          </Link>
          <Link
            href="/contact"
            onClick={() => setMobileOpen(false)}
            className="flex min-h-11 items-center px-2 text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] semay-focusable"
          >
            Contact
          </Link>
          <div className="flex min-h-11 items-center justify-between px-2 min-[420px]:hidden">
            <span className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">Language</span>
            <LanguageToggle className="semay-lang-toggle" />
          </div>
          <div className="pt-3 pb-1 px-2 border-t border-[var(--border-hairline)] flex items-center gap-2">
            {!isLoggedIn && (
              <Link
                href="/login"
                onClick={() => setMobileOpen(false)}
                className="flex-1 h-11 rounded-md semay-btn-secondary flex items-center justify-center text-xs font-mono"
              >
                {t("nav.login")}
              </Link>
            )}
            <Link
              href={isLoggedIn ? "/dashboard" : "/register"}
              onClick={() => setMobileOpen(false)}
              className="flex-1 h-11 rounded-md semay-btn-primary flex items-center justify-center text-xs font-semibold"
            >
              {t("nav.start")} &rarr;
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
