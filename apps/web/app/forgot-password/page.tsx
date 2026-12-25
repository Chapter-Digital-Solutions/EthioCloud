"use client";

import { useState, FormEvent } from "react";
import Link from "next/link";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Eye, EyeOff, AlertCircle, CheckCircle2 } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import { OtpCodeInput, PasswordChecklist } from "../../components/auth/AuthPrimitives";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const msg = err.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
  }
  return fallback;
}

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [step, setStep] = useState<"email" | "otp" | "done">("email");
  const [error, setError] = useState("");
  const [infoMsg, setInfoMsg] = useState("");

  const isPasswordStrong =
    newPassword.length >= 8 &&
    /[A-Z]/.test(newPassword) &&
    /[a-z]/.test(newPassword) &&
    /\d/.test(newPassword) &&
    /[^A-Za-z0-9]/.test(newPassword);

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfoMsg("");
    setLoading(true);
    try {
      await axios.post(`${API_URL}/auth/forgot-password`, { email });
      setStep("otp");
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Something went wrong. Please try again."));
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
      setInfoMsg("If registered, a new 6-digit OTP has been sent.");
    } catch {
      setError("Failed to resend OTP.");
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
      setError("Password must meet all 5 strength rules.");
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
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Invalid or expired OTP."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <AnimatePresence mode="wait">
        {step === "email" && (
          <motion.div
            key="fp-email"
            initial={{ opacity: 0, x: -12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 12 }}
            transition={{ duration: 0.2 }}
            className="space-y-6"
          >
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
                Step 01 / 02 · Recovery
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Reset your{" "}
                <span className="font-serif italic font-normal text-[#10B981]">password</span>.
              </h1>
              <p className="text-sm text-[var(--text-muted)]">
                Enter your email and we&apos;ll send a 6-digit recovery OTP.
              </p>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Work Email
                </label>
                <input
                  type="email"
                  placeholder="abebe@company.et"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{loading ? "Sending OTP..." : "Send 6-digit OTP"}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <p className="text-xs text-[var(--text-muted)] font-mono">
              Remembered it?{" "}
              <Link href="/login" className="text-[var(--text-primary)] hover:text-[#10B981] underline underline-offset-4">
                Back to Sign in
              </Link>
            </p>
          </motion.div>
        )}

        {step === "otp" && (
          <motion.div
            key="fp-otp"
            initial={{ opacity: 0, x: 12 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -12 }}
            transition={{ duration: 0.2 }}
            className="space-y-6"
          >
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
                Step 02 / 02 · New Password
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Verify &amp;{" "}
                <span className="font-serif italic font-normal text-[#10B981]">update</span>.
              </h1>
              <p className="text-sm text-[var(--text-muted)]">
                Enter the 6-digit OTP sent to <span className="font-mono text-[var(--text-primary)]">{email}</span>.
              </p>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {infoMsg && (
              <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
                {infoMsg}
              </div>
            )}

            <form onSubmit={handleResetWithOtp} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  6-Digit OTP
                </label>
                <OtpCodeInput value={otp} onChange={setOtp} />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  New Password
                </label>
                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    placeholder="Enter new password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 pr-11 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordChecklist password={newPassword} />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Confirm Password
                </label>
                <input
                  type={showPass ? "text" : "password"}
                  placeholder="Repeat new password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <button
                type="submit"
                disabled={loading || otp.length < 6}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{loading ? "Updating..." : "Reset Password"}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="flex items-center justify-between font-mono text-xs pt-2 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={resending}
                className="text-[var(--text-muted)] hover:text-[#10B981] cursor-pointer disabled:opacity-50"
              >
                {resending ? "Sending..." : "Resend OTP"}
              </button>
              <button
                type="button"
                onClick={() => setStep("email")}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Change email
              </button>
            </div>
          </motion.div>
        )}

        {step === "done" && (
          <motion.div
            key="fp-done"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-5 py-6"
          >
            <div className="inline-flex items-center gap-2 font-mono text-xs text-[#10B981]">
              <CheckCircle2 className="w-4 h-4" />
              <span>PASSWORD UPDATED</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              Your password has been reset.
            </h1>
            <Link
              href="/login"
              className="h-11 px-6 rounded-md semay-btn-primary inline-flex items-center gap-2 text-sm font-semibold"
            >
              <span>Sign in to Semay</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  );
}
