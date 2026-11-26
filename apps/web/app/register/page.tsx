"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";
import axios from "axios";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function Register() {
  const [firstName, setFirstName] = useState("");
  const [lastName,  setLastName]  = useState("");
  const [email,     setEmail]     = useState("");
  const [password,  setPassword]  = useState("");
  const [otp,       setOtp]       = useState("");
  const [showPass,  setShowPass]  = useState(false);
  const [loading,   setLoading]   = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState("");
  const [error,     setError]     = useState("");
  const [step,      setStep]      = useState(0); // 0 = form, 1 = OTP verification

  const passwordChecks = {
    length: password.length >= 8,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    digit: /\d/.test(password),
    special: /[^A-Za-z0-9]/.test(password),
  };
  const isPasswordStrong = Object.values(passwordChecks).every(Boolean);

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isPasswordStrong) {
      setError("Password must be at least 8 characters and include uppercase, lowercase, number, and special character.");
      return;
    }
    setLoading(true);
    try {
      await axios.post(`${API_URL}/auth/register`, {
        email,
        password,
        firstName,
        lastName,
      });
      setStep(1);
    } catch (err: any) {
      const message = err.response?.data?.message || "Registration failed. Please try again.";
      setError(Array.isArray(message) ? message.join(", ") : message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setResendMsg("");
    setVerifying(true);
    try {
      await axios.post(`${API_URL}/auth/verify-otp`, {
        email,
        otp: otp.trim(),
      });
      window.location.href = "/login?verified=true";
    } catch (err: any) {
      const message = err.response?.data?.message || "Invalid or expired verification code.";
      setError(Array.isArray(message) ? message.join(", ") : message);
    } finally {
      setVerifying(false);
    }
  };

  const handleResendEmail = async () => {
    setError("");
    setResendMsg("");
    setResending(true);
    try {
      await axios.post(`${API_URL}/auth/resend-verification`, { email });
      setResendMsg("A new 6-digit verification code has been sent to your email.");
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to resend code. Please try again later.");
    } finally {
      setResending(false);
    }
  };

  const handleOAuth = (provider: 'google' | 'github') => {
    window.location.href = `${API_URL}/auth/${provider}`;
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

              {/* OAuth buttons */}
              <div className="grid grid-cols-2 gap-3 mb-6">
                <button
                  type="button"
                  onClick={() => handleOAuth('google')}
                  className="flex items-center justify-center gap-2 h-11 border border-slate-300 rounded-xl bg-white text-slate-700 font-bold hover:bg-slate-50 transition-colors shadow-sm"
                >
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                    <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                    <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                  </svg>
                  Google
                </button>
                <button
                  type="button"
                  onClick={() => handleOAuth('github')}
                  className="flex items-center justify-center gap-2 h-11 border border-slate-300 rounded-xl bg-white text-slate-700 font-bold hover:bg-slate-50 transition-colors shadow-sm"
                >
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                    <path fillRule="evenodd" clipRule="evenodd" d="M12 2C6.477 2 2 6.477 2 12c0 4.42 2.865 8.166 6.839 9.489.5.092.682-.217.682-.482 0-.237-.008-.866-.013-1.7-2.782.603-3.369-1.34-3.369-1.34-.454-1.156-1.11-1.464-1.11-1.464-.908-.62.069-.608.069-.608 1.003.07 1.531 1.03 1.531 1.03.892 1.529 2.341 1.087 2.91.831.092-.646.35-1.086.636-1.336-2.22-.253-4.555-1.11-4.555-4.943 0-1.091.39-1.984 1.029-2.683-.103-.253-.446-1.27.098-2.647 0 0 .84-.269 2.75 1.025A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.294 2.747-1.025 2.747-1.025.546 1.377.203 2.394.1 2.647.64.699 1.028 1.592 1.028 2.683 0 3.842-2.339 4.687-4.566 4.935.359.309.678.919.678 1.852 0 1.336-.012 2.415-.012 2.743 0 .267.18.579.688.481C19.137 20.164 22 16.418 22 12c0-5.523-4.477-10-10-10z" />
                  </svg>
                  GitHub
                </button>
              </div>

              {/* Divider */}
              <div className="relative my-6 flex items-center justify-center">
                <hr className="w-full border-slate-200" />
                <span className="absolute bg-slate-50 px-3 text-xs font-bold text-slate-400 tracking-wider uppercase">Or continue with</span>
              </div>

              {/* Error Alert */}
              {error && (
                <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
                  <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  {error}
                </div>
              )}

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
                      placeholder="e.g. Cloud@2026"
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
                  <div className="grid grid-cols-2 gap-1.5 mt-2 text-xs">
                    <span className={passwordChecks.length ? "text-emerald-600 font-semibold" : "text-slate-400"}>✓ 8+ characters</span>
                    <span className={passwordChecks.upper ? "text-emerald-600 font-semibold" : "text-slate-400"}>✓ Uppercase (A-Z)</span>
                    <span className={passwordChecks.lower ? "text-emerald-600 font-semibold" : "text-slate-400"}>✓ Lowercase (a-z)</span>
                    <span className={passwordChecks.digit ? "text-emerald-600 font-semibold" : "text-slate-400"}>✓ Number (0-9)</span>
                    <span className={passwordChecks.special ? "text-emerald-600 font-semibold" : "text-slate-400"}>✓ Special (@$!%*?&#)</span>
                  </div>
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
            /* ── OTP Verification Step ── */
            <div className="py-10 px-6 sm:px-8 bg-white rounded-3xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-3 mb-8">
                <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white text-sm font-bold">✓</div>
                <span className="text-sm font-bold text-emerald-700">Account Info</span>
                <div className="w-12 h-px bg-purple-300"></div>
                <div className="w-8 h-8 rounded-full bg-purple-600 flex items-center justify-center text-white text-sm font-bold shadow-md shadow-purple-500/20">2</div>
                <span className="text-sm font-bold text-purple-700">Verify OTP</span>
              </div>

              <div className="text-center mb-6">
                <div className="w-16 h-16 bg-purple-100 rounded-full flex items-center justify-center mx-auto mb-4 text-3xl">✉️</div>
                <h2 className="text-2xl font-extrabold text-slate-900 mb-2">Enter verification code</h2>
                <p className="text-slate-600 text-sm max-w-sm mx-auto leading-relaxed">
                  We&apos;ve sent a 6-digit OTP to <span className="font-bold text-slate-900">{email}</span>
                </p>
              </div>

              {error && (
                <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
                  {error}
                </div>
              )}
              {resendMsg && (
                <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-700 px-4 py-3 rounded-xl text-sm font-medium">
                  {resendMsg}
                </div>
              )}

              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold text-slate-700 mb-1.5">6-Digit OTP</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="482910"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))}
                    required
                    className="block w-full h-12 px-4 text-center text-2xl font-mono tracking-[0.4em] rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={verifying || otp.length < 6}
                  className="w-full h-11 px-8 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-sm font-bold hover:from-purple-700 hover:to-indigo-700 transition-colors shadow-md disabled:opacity-60"
                >
                  {verifying ? "Verifying..." : "Verify & Continue"}
                </button>
              </form>

              <div className="space-y-3 mt-4">
                <button
                  type="button"
                  onClick={handleResendEmail}
                  disabled={resending}
                  className="w-full h-10 px-6 rounded-xl border border-purple-200 bg-purple-50 text-purple-700 text-sm font-bold hover:bg-purple-100 transition-colors"
                >
                  {resending ? "Resending..." : "Resend OTP"}
                </button>
                <button
                  type="button"
                  onClick={() => { setStep(0); setOtp(""); setError(""); }}
                  className="w-full h-10 px-6 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-50 transition-colors"
                >
                  Use a different email
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
