"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";
import axios from "axios";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function ForgotPassword() {
  const [email, setEmail]             = useState("");
  const [otp, setOtp]                 = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm]         = useState("");
  const [showPass, setShowPass]       = useState(false);
  const [loading, setLoading]         = useState(false);
  const [resending, setResending]     = useState(false);
  const [step, setStep]               = useState<"email" | "otp" | "done">("email");
  const [error, setError]             = useState("");
  const [infoMsg, setInfoMsg]         = useState("");

  const passwordChecks = {
    length: newPassword.length >= 8,
    upper: /[A-Z]/.test(newPassword),
    lower: /[a-z]/.test(newPassword),
    digit: /\d/.test(newPassword),
    special: /[^A-Za-z0-9]/.test(newPassword),
  };
  const isPasswordStrong = Object.values(passwordChecks).every(Boolean);

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setLoading(true);
    try {
      await axios.post(`${API_URL}/auth/forgot-password`, { email });
      setStep("otp");
    } catch (err: any) {
      const message = err.response?.data?.message || "Something went wrong. Please try again.";
      setError(Array.isArray(message) ? message.join(", ") : message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendOtp = async () => {
    setError("");
    setInfoMsg("");
    setResending(true);
    try {
      await axios.post(`${API_URL}/auth/forgot-password`, { email });
      setInfoMsg("If that email is registered, a new 6-digit OTP has been sent.");
    } catch {
      setError("Failed to resend OTP. Please try again.");
    } finally {
      setResending(false);
    }
  };

  const handleResetWithOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");

    if (newPassword !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (!isPasswordStrong) {
      setError("Password must be at least 8 characters and include uppercase, lowercase, number, and special character.");
      return;
    }

    setLoading(true);
    try {
      await axios.post(`${API_URL}/auth/reset-password`, {
        email,
        otp: otp.trim(),
        newPassword,
      });
      setStep("done");
    } catch (err: any) {
      const message = err.response?.data?.message || "Invalid or expired OTP.";
      setError(Array.isArray(message) ? message.join(", ") : message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50 flex items-center justify-center p-6">
      <div className="w-full max-w-md">

        {step === "email" && (
          <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-12 shadow-xl shadow-slate-200/50">
            <div className="w-14 h-14 bg-purple-100 rounded-2xl flex items-center justify-center mb-8">
              <svg className="w-7 h-7 text-purple-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
              </svg>
            </div>

            <h1 className="text-2xl font-extrabold text-slate-900 mb-2">Forgot your password?</h1>
            <p className="text-slate-500 text-sm mb-8 leading-relaxed">
              Enter your email address and we&apos;ll send you a 6-digit OTP to reset your password.
            </p>

            {error && (
              <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium flex items-center gap-2">
                <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                {error}
              </div>
            )}

            <form onSubmit={handleRequestOtp} className="space-y-5">
              <div className="space-y-1.5">
                <label className="block text-sm font-semibold text-slate-700">Email address</label>
                <input
                  type="email"
                  placeholder="abebe@company.et"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 transition-all shadow-sm"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-12 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center gap-2 hover:from-purple-700 hover:to-indigo-700 transition-all shadow-lg shadow-purple-500/30 disabled:opacity-70"
              >
                {loading ? "Sending OTP…" : "Send Reset OTP"}
              </button>
            </form>

            <p className="text-center text-sm text-slate-500 mt-8">
              Remember your password?{" "}
              <Link href="/login" className="font-bold text-purple-700 hover:underline">
                Back to Sign In
              </Link>
            </p>
          </div>
        )}

        {step === "otp" && (
          <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-10 shadow-xl shadow-slate-200/50">
            <h2 className="text-2xl font-extrabold text-slate-900 mb-2">Enter OTP &amp; New Password</h2>
            <p className="text-slate-600 text-sm mb-6 leading-relaxed">
              We sent a 6-digit OTP to <span className="font-bold text-slate-900">{email}</span>.
            </p>

            {error && (
              <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
                {error}
              </div>
            )}
            {infoMsg && (
              <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-700 px-4 py-3 rounded-xl text-sm font-medium">
                {infoMsg}
              </div>
            )}

            <form onSubmit={handleResetWithOtp} className="space-y-4">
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
                  className="block w-full h-12 px-4 text-center text-2xl font-mono tracking-[0.4em] rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">New Password</label>
                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    placeholder="e.g. Cloud@2026"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    className="block w-full h-11 px-4 pr-12 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500 hover:text-slate-700"
                  >
                    {showPass ? "Hide" : "Show"}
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

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">Confirm Password</label>
                <input
                  type={showPass ? "text" : "password"}
                  placeholder="Repeat your new password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  className="block w-full h-11 px-4 rounded-xl border border-slate-300 bg-white text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length < 6}
                className="w-full h-11 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-sm hover:from-purple-700 hover:to-indigo-700 transition-colors disabled:opacity-60"
              >
                {loading ? "Resetting..." : "Reset Password"}
              </button>
            </form>

            <div className="space-y-2 mt-4">
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resending}
                className="w-full h-10 rounded-xl border border-purple-200 bg-purple-50 text-purple-700 font-bold text-sm hover:bg-purple-100 transition-colors"
              >
                {resending ? "Resending..." : "Resend OTP"}
              </button>
              <button
                type="button"
                onClick={() => { setStep("email"); setOtp(""); setError(""); }}
                className="w-full h-10 rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-sm hover:bg-slate-50 transition-colors"
              >
                Use a different email
              </button>
            </div>
          </div>
        )}

        {step === "done" && (
          <div className="bg-white border border-slate-200 rounded-3xl p-8 sm:p-12 shadow-xl shadow-slate-200/50 text-center">
            <div className="w-20 h-20 bg-emerald-100 rounded-full flex items-center justify-center mx-auto mb-6 text-4xl">🔓</div>
            <h2 className="text-2xl font-extrabold text-slate-900 mb-3">Password Reset!</h2>
            <p className="text-slate-600 text-sm mb-8 leading-relaxed">
              Your password has been updated. You can now sign in with your new password.
            </p>
            <Link
              href="/login"
              className="w-full h-12 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center hover:from-purple-700 hover:to-indigo-700 transition-all"
            >
              Sign In Now
            </Link>
          </div>
        )}

      </div>
    </div>
  );
}
