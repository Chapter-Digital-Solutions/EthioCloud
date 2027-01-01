"use client";

import { useState, FormEvent, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import axios from "axios";
import { ArrowRight, Eye, EyeOff, AlertCircle, CheckCircle2 } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import { OtpCodeInput, PasswordChecklist, getAuthErrorMessage } from "../../components/auth/AuthPrimitives";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

function ResetPasswordContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") || "";
  const initialEmail = searchParams.get("email") || "";

  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  const isPasswordStrong =
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (!isPasswordStrong) {
      setError("Password must meet all 5 strength rules.");
      return;
    }

    setLoading(true);
    try {
      if (token) {
        await axios.post(`${API_URL}/auth/reset-password`, {
          token,
          ...(email.trim() ? { email: email.trim() } : {}),
          newPassword: password,
        });
      } else {
        await axios.post(`${API_URL}/auth/reset-password`, {
          email: email.trim(),
          otp: otp.trim(),
          newPassword: password,
        });
      }
      setSuccess(true);
      setTimeout(() => {
        window.location.href = "/login";
      }, 1200);
    } catch (err: unknown) {
      setError(getAuthErrorMessage(err, "Failed to reset password. The code or link may have expired."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      {success ? (
        <div className="space-y-5 py-6">
          <div className="inline-flex items-center gap-2 font-mono text-xs semay-accent-text">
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
        </div>
      ) : (
        <div className="space-y-6">
          <div className="space-y-2">
            <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
              Credential Recovery
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
            >
              Set new{" "}
              <span className="font-serif italic font-normal semay-accent-text">password</span>.
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Choose a strong, unique password for your Semay developer account.
            </p>
          </div>

          {error && (
            <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!token && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="reset-email" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    Work Email
                  </label>
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    inputMode="email"
                    placeholder="abebe@company.et"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    6-digit code from your email
                  </label>
                  <OtpCodeInput value={otp} onChange={setOtp} />
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor="reset-new-password" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                New Password
              </label>
              <div className="relative">
                <input
                  id="reset-new-password"
                  type={showPass ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Min. 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 pr-11 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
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

            <div className="space-y-1.5">
              <label htmlFor="reset-confirm-password" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                Confirm Password
              </label>
              <input
                id="reset-confirm-password"
                type={showPass ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Repeat new password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
              />
            </div>

            <button
              type="submit"
              disabled={loading || (!token && otp.length < 6)}
              className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
            >
              <span>{loading ? "Updating..." : "Update Password"}</span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          <p className="text-xs text-[var(--text-muted)] font-mono">
            <Link href="/forgot-password" className="hover:text-[var(--text-primary)] underline underline-offset-4">
              Request a new code
            </Link>
          </p>
        </div>
      )}
    </AuthShell>
  );
}

export default function ResetPassword() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg-canvas)]" />}>
      <ResetPasswordContent />
    </Suspense>
  );
}
