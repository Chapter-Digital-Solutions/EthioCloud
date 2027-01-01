"use client";

import { useEffect, useRef, useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import axios from "axios";
import Link from "next/link";
import { ArrowRight, CheckCircle2, AlertCircle } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import { OtpCodeInput, getAuthErrorMessage } from "../../components/auth/AuthPrimitives";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");
  const code = searchParams.get("code");
  const oauth = searchParams.get("oauth");
  const initialEmail = searchParams.get("email") || "";

  const [emailInput, setEmailInput] = useState(initialEmail);
  const [otpInput, setOtpInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState<"loading" | "otp" | "success" | "error">(
    token || (oauth === "true" && code) ? "loading" : "otp"
  );
  const [errorMsg, setErrorMsg] = useState("");
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [resendMsg, setResendMsg] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleResend = async () => {
    if (cooldown > 0) return;
    if (!emailInput.trim()) {
      setErrorMsg("Enter your email above first, then resend the code.");
      return;
    }
    setErrorMsg("");
    setResendMsg("");
    setResending(true);
    try {
      await axios.post(`${API_URL}/auth/resend-verification`, {
        email: emailInput.trim(),
      });
      setResendMsg("A new 6-digit code has been sent. Check your inbox.");
      setCooldown(60);
    } catch (err: unknown) {
      setErrorMsg(getAuthErrorMessage(err, "Could not resend the code. Please try again."));
    } finally {
      setResending(false);
    }
  };
  const ranRef = useRef(false);

  useEffect(() => {
    if (ranRef.current) return;
    if (!token && !(oauth === "true" && code)) return;
    ranRef.current = true;

    const verify = async () => {
      try {
        if (oauth === "true" && code) {
          const response = await axios.post(
            `${API_URL}/auth/oauth/exchange`,
            { code },
            { withCredentials: true },
          );
          const payload = response.data.data;
          if (payload?.requiresTwoFactor && payload?.twoFactorToken) {
            window.location.href = `/login?twoFactorToken=${encodeURIComponent(payload.twoFactorToken)}`;
            return;
          }
          const { user } = payload;
          localStorage.removeItem("semay_org_id");
          localStorage.removeItem("semay_org_role");
          sessionStorage.removeItem("semay_shell_cache");
          localStorage.setItem("user", JSON.stringify(user));
          const targetUrl =
            user?.role === "SUPER_ADMIN" ? "/admin" : "/dashboard";
          setStatus("success");
          setTimeout(() => {
            window.location.href = targetUrl;
          }, 900);
        } else if (oauth === "true" && token) {
          const res = await axios.get(`${API_URL}/auth/profile`, {
            headers: { Authorization: `Bearer ${token}` },
            withCredentials: true,
          });
          localStorage.removeItem("semay_org_id");
          localStorage.removeItem("semay_org_role");
          sessionStorage.removeItem("semay_shell_cache");
          const oauthUser = res.data.data;
          localStorage.setItem("user", JSON.stringify(oauthUser));
          const targetUrl =
            oauthUser?.role === "SUPER_ADMIN" ? "/admin" : "/dashboard";
          setStatus("success");
          setTimeout(() => {
            window.location.href = targetUrl;
          }, 900);
        } else {
          const verifyParams = new URLSearchParams({ token: token ?? "" });
          if (initialEmail) verifyParams.set("email", initialEmail);
          await axios.get(`${API_URL}/auth/verify?${verifyParams.toString()}`);
          setStatus("success");
          setTimeout(() => {
            window.location.href = "/login?verified=true";
          }, 1100);
        }
      } catch (err: unknown) {
        setStatus("error");
        setErrorMsg(getAuthErrorMessage(err, "Failed to verify. The code or link may have expired."));
      }
    };
    verify();
  }, [token, code, oauth]);

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSubmitting(true);
    try {
      await axios.post(`${API_URL}/auth/verify-otp`, {
        email: emailInput.trim(),
        otp: otpInput.trim(),
      });
      setStatus("success");
      setTimeout(() => {
        window.location.href = "/login?verified=true";
      }, 900);
    } catch (err: unknown) {
      setErrorMsg(getAuthErrorMessage(err, "That code is wrong or has expired. Request a new one."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className="space-y-6">
        {status === "loading" && (
          <div className="space-y-4 py-8 font-mono text-xs">
            <div className="inline-flex items-center gap-2.5 semay-accent-text">
              <span className="w-2 h-2 rounded-full bg-[#10B981] animate-ping" />
              <span>AUTHENTICATING SESSION...</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              Checking your sign-in…
            </h1>
            <p className="text-[var(--text-muted)]">
              Taking you to your Semay workspace…
            </p>
          </div>
        )}

        {status === "success" && (
          <div className="space-y-4 py-8">
            <div className="inline-flex items-center gap-2 font-mono text-xs semay-accent-text">
              <CheckCircle2 className="w-4 h-4" />
              <span>VERIFIED</span>
            </div>
            <h1 className="font-display text-2xl font-bold text-[var(--text-primary)]">
              Email confirmed.
            </h1>
            <p className="text-sm text-[var(--text-muted)] font-mono">
              Taking you to your workspace…
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="space-y-5 py-6">
            <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs">
              <button
                type="button"
                onClick={() => setStatus("otp")}
                className="h-11 px-5 rounded-md semay-btn-primary cursor-pointer"
              >
                Enter code manually
              </button>
              <Link href="/login" className="inline-flex min-h-10 items-center px-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] semay-focusable">
                Back to Sign in
              </Link>
            </div>
          </div>
        )}

        {status === "otp" && (
          <>
            <div className="space-y-2">
              <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
                Email Verification
              </p>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.4rem)", letterSpacing: "-0.03em" }}
              >
                Verify your{" "}
                <span className="font-serif italic font-normal semay-accent-text">email</span>.
              </h1>
              <p className="text-sm text-[var(--text-muted)]">
                Enter your work email and the 6-digit code sent to your inbox.
              </p>
            </div>

            {errorMsg && (
              <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs semay-error-text flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleOtpSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <label htmlFor="verify-email" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                  Work Email
                </label>
                <input
                  id="verify-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="abebe@company.et"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                  6-digit code from your email
                </label>
                <OtpCodeInput value={otpInput} onChange={setOtpInput} />
              </div>

              <button
                type="submit"
                disabled={submitting || otpInput.length < 6}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{submitting ? "Verifying..." : "Verify & Continue"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {resendMsg && (
              <div role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono semay-accent-text">
                {resendMsg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 font-mono text-xs">
              <button
                type="button"
                onClick={handleResend}
                disabled={resending || cooldown > 0}
                className="inline-flex min-h-10 items-center px-1 text-[var(--text-muted)] semay-accent-hover cursor-pointer disabled:opacity-50 semay-focusable"
              >
                {resending ? "Sending..." : cooldown > 0 ? `Resend code (${cooldown}s)` : "Resend code"}
              </button>
              <span className="text-[var(--text-muted)]">Code expired? Send a fresh one.</span>
            </div>

            <p className="text-xs text-[var(--text-muted)] font-mono">
              Already verified?{" "}
              <Link href="/login" className="text-[var(--text-primary)] semay-accent-hover underline underline-offset-4">
                Sign in
              </Link>
            </p>
          </>
        )}
      </div>
    </AuthShell>
  );
}

export default function VerifyEmail() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg-canvas)]" />}>
      <VerifyEmailContent />
    </Suspense>
  );
}
