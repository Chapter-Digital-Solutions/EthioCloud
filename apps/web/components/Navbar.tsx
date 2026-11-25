"use client";

import Link from 'next/link';
import { useState, useEffect } from 'react';

export function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);

  useEffect(() => {
    const token = typeof window !== 'undefined'
      ? (localStorage.getItem('token') || localStorage.getItem('access_token'))
      : null;
    setIsLoggedIn(Boolean(token));
  }, []);

  return (
    <nav className="fixed top-0 inset-x-0 h-16 z-50 glass">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-full">
        <div className="flex justify-between items-center h-full">
          
          {/* Logo */}
          <Link href="/" className="flex items-center gap-2.5 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded-lg">
            <div className="w-8 h-8 rounded-lg bg-gradient-brand flex items-center justify-center shadow-md shadow-purple-500/20">
              <span className="text-white font-black text-sm">E</span>
            </div>
            <span className="text-xl font-bold text-slate-900 tracking-tight">
              Ethio<span className="text-gradient">Cloud</span>
            </span>
          </Link>

          {/* Desktop Links */}
          <div className="hidden md:flex items-center gap-8">
            <Link href="/" className="text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-1 py-0.5">
              Home
            </Link>
            <Link href="/about" className="text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-1 py-0.5">
              About
            </Link>
            <Link href="/contact" className="text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-1 py-0.5">
              Contact
            </Link>
          </div>

          {/* Desktop Auth */}
          <div className="hidden md:flex items-center gap-4">
            {isLoggedIn ? (
              <Link
                href="/dashboard"
                className="text-sm font-bold text-white px-5 py-2 rounded-lg bg-gradient-brand hover:opacity-90 transition-opacity shadow-lg shadow-purple-500/20 outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
              >
                Go to Dashboard →
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  className="text-sm font-semibold text-slate-700 hover:text-slate-900 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-purple-500 rounded px-2 py-1"
                >
                  Log in
                </Link>
                <Link
                  href="/register"
                  className="text-sm font-bold text-white px-5 py-2 rounded-lg bg-gradient-brand hover:opacity-90 transition-opacity shadow-lg shadow-purple-500/20 outline-none focus-visible:ring-2 focus-visible:ring-purple-500 focus-visible:ring-offset-2"
                >
                  Get Started
                </Link>
              </>
            )}
          </div>

          {/* Mobile Toggle */}
          <button
            className="md:hidden p-2 -mr-2 text-slate-600 hover:text-slate-900 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
            onClick={() => setMobileOpen(!mobileOpen)}
            aria-label="Toggle menu"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              {mobileOpen ? (
                <path d="M18 6L6 18M6 6l12 12" />
              ) : (
                <path d="M4 6h16M4 12h16M4 18h16" />
              )}
            </svg>
          </button>

        </div>

        {/* Mobile Menu Dropdown */}
        {mobileOpen && (
          <div className="md:hidden absolute top-16 left-0 w-full bg-white border-b border-slate-200 shadow-xl shadow-slate-900/5 py-4 px-4 flex flex-col gap-4">
            <Link href="/" className="text-base font-medium text-slate-700 hover:text-purple-600" onClick={() => setMobileOpen(false)}>Home</Link>
            <Link href="/about" className="text-base font-medium text-slate-700 hover:text-purple-600" onClick={() => setMobileOpen(false)}>About</Link>
            <Link href="/contact" className="text-base font-medium text-slate-700 hover:text-purple-600" onClick={() => setMobileOpen(false)}>Contact</Link>
            <hr className="border-slate-100" />
            <div className="flex flex-col gap-3">
              {isLoggedIn ? (
                <Link href="/dashboard" className="flex items-center justify-center w-full h-11 rounded-lg bg-gradient-brand text-white font-bold shadow-md shadow-purple-500/20" onClick={() => setMobileOpen(false)}>
                  Go to Dashboard →
                </Link>
              ) : (
                <>
                  <Link href="/login" className="flex items-center justify-center w-full h-11 rounded-lg border border-slate-300 text-slate-700 font-semibold" onClick={() => setMobileOpen(false)}>
                    Log in
                  </Link>
                  <Link href="/register" className="flex items-center justify-center w-full h-11 rounded-lg bg-gradient-brand text-white font-bold shadow-md shadow-purple-500/20" onClick={() => setMobileOpen(false)}>
                    Get Started
                  </Link>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </nav>
  );
}
