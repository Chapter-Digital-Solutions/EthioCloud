"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";

export default function Login() {
  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState("");

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await new Promise((r) => setTimeout(r, 800));
      // TODO: api.post('/auth/login')
    } catch {
      setError("Invalid email or password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row">

      {/* ── LEFT BRANDED PANEL ────────────────────── */}
      <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-purple-600 to-indigo-700 p-12 xl:p-20 flex-col justify-between text-white">
        
        {/* Logo */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center backdrop-blur-sm">
            <span className="font-black text-lg">E</span>
          </div>
          <span className="font-bold text-xl">EthioCloud</span>
        </div>

        {/* Quote */}
        <div className="my-12">
          <blockquote className="font-extrabold text-3xl leading-snug mb-8 max-w-lg">
            &ldquo;The infrastructure platform that grows with your ambitions.&rdquo;
          </blockquote>
          
          <div className="flex items-center gap-4 mb-12">
            <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center text-white font-bold text-base backdrop-blur-sm border border-white/10">AB</div>
            <div>
              <p className="font-bold text-base">Abebe Bekele</p>
              <p className="text-purple-200 text-sm">CTO, StartupEthiopia</p>
            </div>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-3 gap-4 max-w-lg">
            {[
              { value: "99.9%", label: "Uptime" },
              { value: "50ms",  label: "Latency" },
              { value: "500+",  label: "Teams" },
            ].map((s) => (
              <div
                key={s.label}
                className="rounded-2xl bg-white/10 p-4 border border-white/10 backdrop-blur-sm text-center"
              >
                <p className="font-extrabold text-xl">{s.value}</p>
                <p className="text-purple-200 text-sm mt-1">{s.label}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-purple-200/60 text-sm">© 2025 EthioCloud, Inc. All rights reserved.</p>
      </div>

      {/* ── RIGHT FORM PANEL ─────────────────────────── */}
      <div className="flex-1 flex flex-col justify-center bg-slate-50 p-6 sm:p-12 lg:p-20">
        <div className="w-full max-w-md mx-auto">

          {/* Heading */}
          <div className="mb-10">
            <h1 className="text-3xl font-extrabold text-slate-900">Welcome back</h1>
            <p className="text-slate-500 text-base mt-2">Sign in to your EthioCloud account</p>
          </div>

          {/* Error */}
          {error && (
            <div className="mb-6 bg-red-50 border border-red-200 rounded-xl px-5 py-4 text-sm text-red-700 font-medium">
              {error}
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleLogin} className="space-y-5">

            {/* Email */}
            <div className="space-y-1.5">
              <label className="block text-sm font-semibold text-slate-700">Email address</label>
              <input
                type="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
              />
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="block text-sm font-semibold text-slate-700">Password</label>
                <Link href="/forgot-password" className="text-sm font-bold text-purple-700 hover:text-purple-800 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  type={showPass ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                  className="block w-full h-11 px-4 pr-12 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPass(!showPass)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 focus:outline-none"
                >
                  {showPass ? (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                  ) : (
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                  )}
                </button>
              </div>
            </div>

            {/* Remember me */}
            <div className="pt-1 pb-2">
              <label className="inline-flex items-center gap-3 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 rounded border-slate-300 text-purple-600 focus:ring-purple-500" />
                <span className="text-sm font-medium text-slate-700">Remember me</span>
              </label>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={loading}
              className="w-full h-12 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center gap-2 hover:from-purple-700 hover:to-indigo-700 transition-all shadow-lg shadow-purple-500/30 disabled:opacity-70"
            >
              {loading ? (
                <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                </svg>
              ) : null}
              {loading ? "Signing in…" : "Sign In"}
            </button>
          </form>

          <p className="text-center text-sm font-medium text-slate-600 mt-8">
            Don&apos;t have an account?{" "}
            <Link href="/register" className="font-bold text-purple-700 hover:text-purple-800 hover:underline">
              Create one free
            </Link>
          </p>

        </div>
      </div>
    </div>
  );
}
