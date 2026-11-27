"use client";

import { useEffect, useState, FormEvent } from "react";
import Link from "next/link";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import {
  OAuthButtons,
  OtpCodeInput,
} from "../../components/auth/AuthPrimitives";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    const msg = err.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
  }
  return fallback;
}

export default function Register() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [resendMsg, setResendMsg] = useState("");
  const [error, setError] = useState("");
  const [step, setStep] = useState<0 | 1>(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const isPasswordStrong =
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password);

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (!isPasswordStrong) {
      setError("Password must satisfy all 5 security matrix rules.");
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
      setCooldown(60);
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Registration failed. Please try again."));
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
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Invalid or expired verification code."));
    } finally {
      setVerifying(false);
    }
  };

  const handleResendEmail = async () => {
    if (cooldown > 0) return;
    setError("");
    setResendMsg("");
    setResending(true);
    try {
      await axios.post(`${API_URL}/auth/resend-verification`, { email });
      setResendMsg("A new 6-digit OTP has been sent.");
      setCooldown(60);
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Failed to resend code."));
    } finally {
      setResending(false);
    }
  };

  const handleOAuth = (provider: "google" | "github") => {
    window.location.href = `${API_URL}/auth/${provider}`;
  };

  const blueprintPane = (
    <>
      <div className="flex items-center justify-between font-mono text-xs">
        <span className="inline-flex items-center gap-2 text-[#10B981]">
          <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />
          LIVE WORKSPACE BLUEPRINT
        </span>
        <span className="text-[var(--text-muted)]">ADDIS-POP-01</span>
      </div>

      <div className="pt-6 border-t border-[var(--border-hairline)] flex items-center justify-between font-mono text-xs text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-2 text-[#10B981]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
          Auth Gateway Ready • TLS 1.3
        </span>
        <span>{step === 1 ? "AWAITING OTP" : "STEP 01 / 02"}</span>
      </div>
    </>
  );

  return (
    <AuthShell rightPane={blueprintPane}>
      <AnimatePresence mode="wait">
        {step === 0 ? (
          <motion.div
            key="step-0"
            initial={{ opacity: 0, x: -14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 14 }}
            transition={{ duration: 0.22 }}
            className="space-y-6"
          >
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
                Step 01 / 02 · Provisioning
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Provision your{" "}
                <span className="font-serif italic font-normal text-[#10B981]">cloud</span>{" "}
                workspace.
              </h1>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <OAuthButtons onOAuth={handleOAuth} dividerLabel="OR REGISTER WITH WORK EMAIL" />

            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    First Name
                  </label>
                  <input
                    type="text"
                    placeholder="Sara"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    Last Name
                  </label>
                  <input
                    type="text"
                    placeholder="Tadesse"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Work Email
                </label>
                <input
                  type="email"
                  placeholder="sara@shegerpay.et"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    placeholder="Create a strong password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 pr-11 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? "Hide password" : "Show password"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{loading ? "Provisioning..." : "Create Account"}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <p className="text-xs text-[var(--text-muted)] font-mono pt-1">
              Already have an account?{" "}
              <Link href="/login" className="text-[var(--text-primary)] hover:text-[#10B981] underline underline-offset-4">
                Sign in
              </Link>
            </p>
          </motion.div>
        ) : (
          <motion.div
            key="step-1"
            initial={{ opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -14 }}
            transition={{ duration: 0.22 }}
            className="space-y-6"
          >
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
                Step 02 / 02 · Verify Gmail OTP
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Activate your{" "}
                <span className="font-serif italic font-normal text-[#10B981]">workspace</span>.
              </h1>
              <p className="text-sm text-[var(--text-muted)]">
                Enter the 6-digit code sent to{" "}
                <span className="font-mono text-[var(--text-primary)]">{email}</span>
              </p>
            </div>

            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {resendMsg && (
              <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
                {resendMsg}
              </div>
            )}

            <form onSubmit={handleVerifyOtp} className="space-y-6">
              <OtpCodeInput value={otp} onChange={setOtp} />

              <button
                type="submit"
                disabled={verifying || otp.length < 6}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{verifying ? "Activating..." : "Verify & Activate Workspace"}</span>
                {!verifying && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="flex items-center justify-between font-mono text-xs pt-2 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={handleResendEmail}
                disabled={resending || cooldown > 0}
                className="text-[var(--text-muted)] hover:text-[#10B981] cursor-pointer disabled:opacity-50"
              >
                {resending ? "Sending..." : cooldown > 0 ? `Resend OTP (${cooldown}s)` : "Resend OTP"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(0);
                  setError("");
                }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Change email
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </AuthShell>
  );
}
