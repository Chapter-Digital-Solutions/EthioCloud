"use client";

import { useEffect, useState, FormEvent, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";
import { ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import {
  OAuthButtons,
  OtpCodeInput,
  PasswordChecklist,
  getAuthErrorMessage,
} from "../../components/auth/AuthPrimitives";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

const PLAN_LABELS: Record<string, string> = {
  free: "Free · 0 ETB/mo",
  starter: "Starter · 450 ETB/mo",
  pro: "Pro · 1,800 ETB/mo",
};

function RegisterContent() {
  const searchParams = useSearchParams();
  const intendedPlan = searchParams.get("plan") || "";
  const intendedPlanLabel = PLAN_LABELS[intendedPlan];
  const nextParam = searchParams.get("next");
  const safeNext =
    nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//")
      ? nextParam
      : null;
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
      if (intendedPlanLabel) {
        try {
          localStorage.setItem("semay_intended_plan", intendedPlan);
        } catch {}
      }
      setStep(1);
      setCooldown(60);
    } catch (err: unknown) {
      setError(getAuthErrorMessage(err, "Registration failed. Please try again."));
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
      window.location.href = safeNext
        ? `/login?verified=true&next=${encodeURIComponent(safeNext)}`
        : "/login?verified=true";
    } catch (err: unknown) {
      setError(getAuthErrorMessage(err, "Invalid or expired verification code."));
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
      setResendMsg("A new 6-digit code has been sent.");
      setCooldown(60);
    } catch (err: unknown) {
      setError(getAuthErrorMessage(err, "Failed to resend code."));
    } finally {
      setResending(false);
    }
  };

  const handleOAuth = (provider: "google" | "github") => {
    window.location.href = `${API_URL}/auth/${provider}`;
  };

  return (
    <AuthShell>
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
              <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
                Step 1 of 2 · Create your account
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                {"Create your Semay workspace."}
              </h1>
              <p className="text-sm text-[var(--text-muted)]">Free to start. First step: fill in your name, email and a password — then we email you a 6-digit code to confirm it is you.</p>
              {intendedPlanLabel && (
                <p role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono semay-accent-text">
                  You picked {intendedPlanLabel}. Your workspace starts on Free —
                  activate {intendedPlanLabel.split(" ·")[0]} in Billing after
                  sign-up, paid via Chapa or Telebirr. No charge now.
                </p>
              )}
            </div>

            {error && (
              <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <OAuthButtons onOAuth={handleOAuth} dividerLabel="OR REGISTER WITH WORK EMAIL" />

            <form onSubmit={handleRegister} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="register-first-name" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    {"First Name"}
                  </label>
                  <input
                    id="register-first-name"
                    type="text"
                    autoComplete="given-name"
                    placeholder="Sara"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="register-last-name" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    {"Last Name"}
                  </label>
                  <input
                    id="register-last-name"
                    type="text"
                    autoComplete="family-name"
                    placeholder="Tadesse"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="register-email" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                  {"Work Email"}
                </label>
                <input
                  id="register-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="sara@your-company.example"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="register-password" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                  {"Password"}
                </label>
                <div className="relative">
                  <input
                    id="register-password"
                    type={showPass ? "text" : "password"}
                    autoComplete="new-password"
                    placeholder={"Create a strong password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 pr-11 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass(!showPass)}
                    aria-label={showPass ? "Hide password" : "Show password"}
                    aria-pressed={showPass}
                    className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer semay-focusable"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <PasswordChecklist password={password} />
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

            <p className="text-[12px] text-[var(--text-muted)]">
              By creating an account you agree to the{" "}
              <Link href="/terms" className="underline underline-offset-4 hover:text-[var(--text-primary)]">Terms of Service</Link>{" "}
              and{" "}
              <Link href="/privacy" className="underline underline-offset-4 hover:text-[var(--text-primary)]">Privacy Policy</Link>.
            </p>

            <p className="text-xs text-[var(--text-muted)] font-mono pt-1">
              {"Already have an account?"}{" "}
              <Link href="/login" className="text-[var(--text-primary)] semay-accent-hover underline underline-offset-4">
                {"Sign in"}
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
              <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
                Step 02 / 02 · Check your email code
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Activate your{" "}
                <span className="font-serif italic font-normal semay-accent-text">workspace</span>.
              </h1>
              <p className="text-sm text-[var(--text-muted)]">
                Enter the 6-digit code sent to{" "}
                <span className="font-mono text-[var(--text-primary)]">{email}</span>
              </p>
            </div>

            {error && (
              <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {resendMsg && (
              <div role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono semay-accent-text">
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
                <span>{verifying ? "Activating..." : "Check code and open my workspace"}</span>
                {!verifying && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="flex items-center justify-between font-mono text-xs pt-2 border-t border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={handleResendEmail}
                disabled={resending || cooldown > 0}
                className="inline-flex min-h-10 items-center px-1 text-[var(--text-muted)] semay-accent-hover cursor-pointer disabled:opacity-50 semay-focusable"
              >
                {resending ? "Sending..." : cooldown > 0 ? `Resend code (${cooldown}s)` : "Resend code"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setStep(0);
                  setError("");
                }}
                className="inline-flex min-h-10 items-center px-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer semay-focusable"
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

export default function Register() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg-canvas)]" />}>
      <RegisterContent />
    </Suspense>
  );
}
