"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";

export default function Register() {
  const [firstName, setFirstName] = useState("");
  const [lastName,  setLastName]  = useState("");
  const [email,     setEmail]     = useState("");
  const [password,  setPassword]  = useState("");
  const [showPass,  setShowPass]  = useState(false);
  const [loading,   setLoading]   = useState(false);
  const [step,      setStep]      = useState(0); // 0 = form, 1 = email sent

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    await new Promise((r) => setTimeout(r, 800));
    setLoading(false);
    setStep(1);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex flex-col lg:flex-row">

      {/* ── LEFT BRANDED PANEL ─────────────────────────── */}
      <div className="hidden lg:flex lg:w-1/2 bg-gradient-to-br from-purple-600 to-indigo-700 p-12 xl:p-20 flex-col justify-between text-white">
        
        {/* Logo */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center backdrop-blur-sm">
            <span className="font-black text-lg">E</span>
          </div>
          <span className="font-bold text-xl">EthioCloud</span>
        </div>

        {/* Main content */}
        <div className="my-12">
          <h2 className="font-extrabold text-4xl mb-4 leading-tight">
            How will you use<br />EthioCloud?
          </h2>
          <p className="text-purple-100 text-lg mb-10 leading-relaxed max-w-md">
            Whether you&apos;re a solo developer, startup, or enterprise — we have
            the right infrastructure plan for you.
          </p>

          <div className="space-y-4 max-w-md">
            {[
              { icon: "💻", label: "Individual Developer", desc: "Personal projects & experiments" },
              { icon: "🚀", label: "Startup Team",         desc: "Scale fast without DevOps overhead" },
              { icon: "🏢", label: "Enterprise",           desc: "Compliance, SLAs, and dedicated support" },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center gap-4 rounded-2xl bg-white/10 p-4 border border-white/10 backdrop-blur-sm"
              >
                <span className="text-2xl flex-shrink-0">{item.icon}</span>
                <div>
                  <p className="font-semibold text-base">{item.label}</p>
                  <p className="text-purple-200 text-sm mt-0.5">{item.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer note */}
        <p className="text-purple-200/60 text-sm">
          By signing up you agree to our Terms of Service and Privacy Policy.
        </p>
      </div>

      {/* ── RIGHT FORM PANEL ──────────────────────────────── */}
      <div className="flex-1 flex flex-col justify-center bg-slate-50 p-6 sm:p-12 lg:p-20">
        <div className="w-full max-w-md mx-auto">

          {step === 0 ? (
            <>
              {/* Step Indicator */}
              <div className="flex items-center gap-3 mb-10">
                <div className="w-8 h-8 rounded-full bg-purple-600 flex items-center justify-center text-white text-sm font-bold shadow-md shadow-purple-500/20">1</div>
                <span className="text-sm font-bold text-purple-700">Account Info</span>
                <div className="w-12 h-px bg-slate-200"></div>
                <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-slate-500 text-sm font-bold">2</div>
                <span className="text-sm font-medium text-slate-400">Verify Email</span>
              </div>

              {/* Heading */}
              <div className="mb-8">
                <h1 className="text-3xl font-extrabold text-slate-900">Create your account</h1>
                <p className="text-slate-500 text-base mt-2">Start building on EthioCloud today — free forever</p>
              </div>

              {/* Form */}
              <form onSubmit={handleRegister} className="space-y-5">
                
                {/* Name row */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-sm font-semibold text-slate-700">First Name</label>
                    <input
                      type="text"
                      placeholder="Abebe"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                      className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-sm font-semibold text-slate-700">Last Name</label>
                    <input
                      type="text"
                      placeholder="Bekele"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      required
                      className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
                    />
                  </div>
                </div>

                {/* Email */}
                <div className="space-y-1.5">
                  <label className="block text-sm font-semibold text-slate-700">Work Email</label>
                  <input
                    type="email"
                    placeholder="you@company.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
                  />
                </div>

                {/* Password */}
                <div className="space-y-1.5">
                  <label className="block text-sm font-semibold text-slate-700">Password</label>
                  <div className="relative">
                    <input
                      type={showPass ? "text" : "password"}
                      placeholder="Min. 8 characters"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      autoComplete="new-password"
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
                  <p className="text-xs text-slate-500 mt-1.5">Use a strong, unique password</p>
                </div>

                {/* Submit */}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center gap-2 hover:from-purple-700 hover:to-indigo-700 transition-all shadow-lg shadow-purple-500/30 disabled:opacity-70 mt-4"
                >
                  {loading ? (
                    <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                    </svg>
                  ) : null}
                  {loading ? "Creating Account…" : "Create Account"}
                </button>
              </form>

              <p className="text-center text-sm font-medium text-slate-600 mt-8">
                Already have an account?{" "}
                <Link href="/login" className="font-bold text-purple-700 hover:text-purple-800 hover:underline">
                  Sign in
                </Link>
              </p>
            </>
          ) : (
            /* ── Success State ── */
            <div className="text-center py-12 px-6 bg-white rounded-3xl border border-slate-200 shadow-sm">
              <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6 text-4xl">✉️</div>
              <h2 className="text-2xl font-extrabold text-slate-900 mb-3">Check your inbox</h2>
              <p className="text-slate-600 text-base mb-8 max-w-sm mx-auto leading-relaxed">
                We sent a verification link to <br/>
                <span className="font-bold text-slate-900">{email}</span>
              </p>
              <button
                onClick={() => setStep(0)}
                className="h-11 px-8 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-50 transition-colors shadow-sm"
              >
                Use a different email
              </button>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
