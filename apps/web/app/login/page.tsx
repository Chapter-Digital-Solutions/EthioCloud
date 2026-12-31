"use client";

import { useState, FormEvent, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import axios from "axios";
import { ArrowRight, Eye, EyeOff, CheckCircle2, AlertCircle, ShieldCheck } from "lucide-react";
import { AuthShell } from "../../components/auth/AuthShell";
import { OAuthButtons } from "../../components/auth/AuthPrimitives";
import { useAuthStore } from "../../store/useAuthStore";
import { useLanguage } from "../../lib/i18n";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

function getErrorMessage(err: unknown, fallback: string): string {
  if (axios.isAxiosError(err)) {
    if (!err.response) {
      return "Cannot reach the server. Check that the API is running, then try again.";
    }
    const msg = err.response?.data?.message;
    if (Array.isArray(msg)) return msg.join(", ");
    if (typeof msg === "string") return msg;
  }
  return fallback;
}

function LoginContent() {
  const { t } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isVerified = searchParams.get("verified") === "true";
  const oauthErrParam = searchParams.get("oauth_error") || "";
  const twoFactorTokenParam = searchParams.get("twoFactorToken") || "";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendMsg, setResendMsg] = useState("");
  const [error, setError] = useState(oauthErrParam);
  const [needsVerification, setNeedsVerification] = useState(false);
  const [twoFactorToken, setTwoFactorToken] = useState(twoFactorTokenParam);
  const [twoFactorCode, setTwoFactorCode] = useState("");

  const completeSessionRedirect = (user: any) => {
    localStorage.removeItem("semay_org_id");
    localStorage.removeItem("semay_org_role");
    sessionStorage.removeItem("semay_shell_cache");
    useAuthStore.getState().setAuth(user);
    if (!remember) {
      localStorage.setItem("semay_session_only", "1");
      sessionStorage.setItem("semay_session_only", "1");
    } else {
      localStorage.removeItem("semay_session_only");
      sessionStorage.removeItem("semay_session_only");
    }
    if (user?.mustChangePassword) { router.push("/change-password"); return; }
    const nextPath = searchParams.get("next");
    const isSuperAdmin = user?.role === "SUPER_ADMIN";
    const safeNext =
      nextPath && nextPath.startsWith("/") && !nextPath.startsWith("//")
        ? nextPath
        : isSuperAdmin
          ? "/admin"
          : "/dashboard";
    router.push(safeNext);
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setResendMsg("");
    setNeedsVerification(false);
    setLoading(true);
    try {
      const response = await axios.post(
        `${API_URL}/auth/login`,
        { email, password, remember },
        { withCredentials: true },
      );
      const payload = response.data?.data ?? response.data;
      if (payload?.requiresTwoFactor && payload?.twoFactorToken) {
        setTwoFactorToken(payload.twoFactorToken);
        setTwoFactorCode("");
        return;
      }
      const user = payload?.user ?? payload;
      if (!user) {
        throw new Error("Missing user profile in login response.");
      }
      completeSessionRedirect(user);
    } catch (err: unknown) {
      const text = getErrorMessage(err, "Invalid email or password. Please try again.");
      setError(text);
      if (axios.isAxiosError(err) && err.response?.status === 403) {
        setNeedsVerification(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyTwoFactor = async (e: FormEvent) => {
    e.preventDefault();
    if (!twoFactorToken || !twoFactorCode.trim()) return;
    setError("");
    setLoading(true);
    try {
      const response = await axios.post(
        `${API_URL}/auth/login/2fa`,
        { twoFactorToken, code: twoFactorCode.trim(), remember },
        { withCredentials: true },
      );
      const payload = response.data?.data ?? response.data;
      const user = payload?.user ?? payload;
      if (!user) {
        throw new Error("Missing user profile in 2FA response.");
      }
      completeSessionRedirect(user);
    } catch (err: unknown) {
      setError(getErrorMessage(err, "Invalid 2FA verification or backup code."));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!email) return;
    setResending(true);
    setResendMsg("");
    try {
      await axios.post(`${API_URL}/auth/resend-verification`, { email });
      setResendMsg("6-digit verification OTP sent. Check your inbox.");
    } catch {
      setResendMsg("Could not resend verification OTP. Please try again.");
    } finally {
      setResending(false);
    }
  };

  const handleOAuth = (provider: "google" | "github") => {
    window.location.href = `${API_URL}/auth/${provider}`;
  };

  return (
    <AuthShell>
      <div className="space-y-6">
        <div className="space-y-2">
          <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
            Workspace Access
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.9rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
          >
            {t("auth.signInTitle")}
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            {t("auth.signInSub")}
          </p>
        </div>

        {isVerified && (
          <div role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono semay-accent-text flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>Email verified. Sign in to launch your workspace.</span>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs space-y-2.5">
            <div className="flex items-start gap-2.5 semay-error-text">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {needsVerification && (
              <div className="pl-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={resending}
                  className="inline-flex min-h-10 items-center px-1 font-mono text-[12px] semay-accent-text hover:underline cursor-pointer disabled:opacity-50 semay-focusable"
                >
                  {resending ? "Sending OTP..." : "Resend 6-digit OTP"}
                </button>
                <Link
                  href={`/verify-email?email=${encodeURIComponent(email)}`}
                  className="inline-flex min-h-10 items-center px-1 font-mono text-[12px] text-[var(--text-primary)] hover:underline semay-focusable"
                >
                  Enter OTP &rarr;
                </Link>
              </div>
            )}
            {resendMsg && <p role="status" className="pl-6 font-mono text-[12px] semay-accent-text">{resendMsg}</p>}
          </div>
        )}

        {twoFactorToken ? (
          <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
            <div className="rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-4 py-3 text-xs text-[var(--text-primary)] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 semay-accent-text shrink-0 mt-0.5" />
              <span>
                Two-Factor Authentication is enabled on your account. Enter the 6-digit code from your authenticator app or a recovery backup code.
              </span>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="login-2fa-code" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                Verification or Backup Code
              </label>
              <input
                id="login-2fa-code"
                type="text"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="123456 or ABCD-EF12"
                value={twoFactorCode}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                autoFocus
                required
                className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-sm tracking-widest text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{loading ? "Verifying..." : "Verify & Sign in"}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTwoFactorToken("");
                  setTwoFactorCode("");
                  setError("");
                }}
                className="h-11 px-4 rounded-md semay-btn-secondary text-xs font-mono cursor-pointer"
              >
                Back
              </button>
            </div>
          </form>
        ) : (
          <>
            <OAuthButtons onOAuth={handleOAuth} />

            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                  {t("auth.email")}
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="abebe@company.et"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="login-password" className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    {t("auth.password")}
                  </label>
                  <Link
                    href="/forgot-password"
                    className="inline-flex min-h-10 items-center px-1 -my-2 font-mono text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors semay-focusable"
                  >
                    {t("auth.forgot")}
                  </Link>
                </div>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPass ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder={t("auth.passwordPlaceholder")}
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
              </div>

              <label className="inline-flex min-h-10 items-center gap-2.5 text-xs text-[var(--text-muted)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="w-5 h-5 rounded-sm accent-[#10B981]"
                />
                <span>{t("auth.remember")}</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{loading ? t("auth.signingIn") : t("auth.signIn")}</span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </>
        )}

        <p className="text-xs text-[var(--text-muted)] font-mono pt-2">
          {t("auth.newTo")}{" "}
          <Link href="/register" className="text-[var(--text-primary)] semay-accent-hover underline underline-offset-4">
            {t("auth.createAccount")}
          </Link>
        </p>
      </div>
    </AuthShell>
  );
}

export default function Login() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[var(--bg-canvas)]" />}>
      <LoginContent />
    </Suspense>
  );
}
