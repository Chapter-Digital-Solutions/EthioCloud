"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Laptop,
  Lock,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api, clearClientSessionStorage, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import type { SettingsOrg, SettingsProfile } from "./SettingsGeneralTab";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "/api/v1";

interface SessionRecord {
  id: string;
  userAgent?: string | null;
  ipAddress?: string | null;
  lastActiveAt: string;
  createdAt: string;
  expiresAt: string;
  /** True for the session this browser is using (API marks it). */
  current?: boolean;
}

export function SettingsSecurityTab({
  profile,
  activeOrg,
  onRefresh,
}: {
  profile: SettingsProfile;
  activeOrg: SettingsOrg | null;
  onRefresh: () => Promise<void>;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passMsg, setPassMsg] = useState("");
  const [passErr, setPassErr] = useState("");

  // 2FA state
  const [totpSecret, setTotpSecret] = useState("");
  const [otpauthUrl, setOtpauthUrl] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [twoFaBusy, setTwoFaBusy] = useState(false);
  const [twoFaMsg, setTwoFaMsg] = useState("");
  const [twoFaErr, setTwoFaErr] = useState("");
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [showDisable2fa, setShowDisable2fa] = useState(false);
  const [disableCode, setDisableCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");

  // Active sessions
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [sessionsError, setSessionsError] = useState("");
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const [togglingPolicy, setTogglingPolicy] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    setSessionsError("");
    try {
      const res = await api.get<SessionRecord[]>("/auth/sessions");
      setSessions(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setSessionsError(
        getApiErrorMessage(err, "Active sessions could not be loaded."),
      );
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    loadSessions();
  }, [loadSessions]);

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPassMsg("");
    setPassErr("");
    if (newPassword !== confirmPassword) {
      setPassErr("New passwords do not match.");
      return;
    }
    if (
      !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,128}$/.test(
        newPassword,
      )
    ) {
      setPassErr(
        "Password must be 8–128 characters with uppercase, lowercase, a number, and a special character.",
      );
      return;
    }
    setSavingPassword(true);
    try {
      await api.post("/auth/change-password", {
        ...(profile.hasPassword ? { currentPassword } : {}),
        newPassword,
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      // The API revokes every session on password change, including this
      // one, so refreshing would bounce to /login unexplained. Say so and
      // go to sign-in deliberately.
      setPassMsg(
        profile.hasPassword
          ? "Password changed. You are signed out on every device — taking you to sign in with the new password…"
          : "Password set. You are signed out on every device — taking you to sign in…",
      );
      clearClientSessionStorage();
      window.setTimeout(() => {
        window.location.href = "/login";
      }, 3000);
    } catch (err: any) {
      setPassErr(
        getApiErrorMessage(err, "Failed to update password."),
      );
    } finally {
      setSavingPassword(false);
    }
  };

  const handleUnlinkOAuth = async (provider: string) => {
    if (unlinking) return;
    if (
      !window.confirm(
        `Disconnect ${provider === "GITHUB" ? "GitHub" : "Google"}? You will no longer be able to sign in with it.`,
      )
    ) {
      return;
    }
    setUnlinking(provider);
    setPassErr("");
    setPassMsg("");
    try {
      await api.delete(`/auth/oauth/${provider}`);
      setPassMsg(`${provider === "GITHUB" ? "GitHub" : "Google"} disconnected. You can no longer sign in with it.`);
      await onRefresh();
    } catch (err: any) {
      setPassErr(getApiErrorMessage(err, `Failed to unlink ${provider}.`));
    } finally {
      setUnlinking(null);
    }
  };

  const handleStart2fa = async () => {
    setTwoFaBusy(true);
    setTwoFaErr("");
    setTwoFaMsg("");
    try {
      const res = await api.post<{ secret: string; otpauthUrl: string }>(
        "/auth/2fa/setup",
      );
      setTotpSecret(res.data.secret);
      setOtpauthUrl(res.data.otpauthUrl);
    } catch (err: any) {
      setTwoFaErr(getApiErrorMessage(err, "Failed to initialize 2FA."));
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleVerifyEnable2fa = async (e: FormEvent) => {
    e.preventDefault();
    setTwoFaBusy(true);
    setTwoFaErr("");
    try {
      const res = await api.post<{ enabled: boolean; backupCodes: string[] }>(
        "/auth/2fa/enable",
        { secret: totpSecret, code: totpCode },
      );
      setBackupCodes(res.data.backupCodes || []);
      setTotpSecret("");
      setOtpauthUrl("");
      setTotpCode("");
      setTwoFaMsg("2FA is on. Save the backup codes below — they are shown only once.");
      await onRefresh();
    } catch (err: any) {
      setTwoFaErr(
        getApiErrorMessage(err, "Invalid 6-digit verification code."),
      );
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleDisable2fa = async (e: FormEvent) => {
    e.preventDefault();
    if (!disableCode.trim() && !disablePassword) {
      setTwoFaErr("Enter a 6-digit 2FA/backup code or your current password.");
      return;
    }
    setTwoFaBusy(true);
    setTwoFaErr("");
    try {
      await api.post("/auth/2fa/disable", {
        ...(disableCode.trim() ? { code: disableCode.trim() } : {}),
        ...(disablePassword ? { password: disablePassword } : {}),
      });
      setBackupCodes([]);
      setShowDisable2fa(false);
      setDisableCode("");
      setDisablePassword("");
      setTwoFaMsg("2FA is off. Your account now needs only your password to sign in.");
      await onRefresh();
    } catch (err: any) {
      setTwoFaErr(getApiErrorMessage(err, "Failed to disable 2FA."));
    } finally {
      setTwoFaBusy(false);
    }
  };

  const handleToggleWorkspace2fa = async () => {
    if (!activeOrg || activeOrg.role !== "OWNER" || togglingPolicy) return;
    if (activeOrg.require2fa) {
      if (
        !window.confirm(
          `Stop requiring 2FA for ${activeOrg.name}? Members without 2FA will be able to access the workspace with only a password.`,
        )
      ) {
        return;
      }
    }
    setTogglingPolicy(true);
    setTwoFaErr("");
    try {
      await api.patch(`/organizations/${activeOrg.id}`, {
        require2fa: !activeOrg.require2fa,
      });
      setTwoFaMsg(
        !activeOrg.require2fa
          ? `Everyone in ${activeOrg.name} must now use 2FA. Members without it will be asked to turn it on.`
          : `${activeOrg.name} no longer requires 2FA.`,
      );
      await onRefresh();
    } catch (err: any) {
      setTwoFaErr(
        getApiErrorMessage(err, "Failed to update workspace 2FA policy."),
      );
    } finally {
      setTogglingPolicy(false);
    }
  };

  const handleRevokeSession = async (session: SessionRecord) => {
    if (revokingId) return;
    if (
      !window.confirm(
        session.current
          ? "This is the device you are using now. Sign it out? You will have to sign in again."
          : "Sign out that device? Whoever is using it will have to sign in again.",
      )
    ) {
      return;
    }
    setRevokingId(session.id);
    setSessionsError("");
    try {
      await api.delete(`/auth/sessions/${session.id}`);
      if (session.current) {
        clearClientSessionStorage();
        window.location.href = "/login";
        return;
      }
      setSessions((prev) => prev.filter((x) => x.id !== session.id));
    } catch (err) {
      setSessionsError(
        getApiErrorMessage(err, "That session could not be revoked."),
      );
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Password & Login Methods */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
        <div className="flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            {"Password and sign-in"}
          </h2>
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          {profile.hasPassword
            ? "Changing your password signs you out on every device, including this one."
            : "You sign in with Google or GitHub. Set a password here if you also want to sign in with email and password. Setting it signs you out on every device."}
        </p>

        <form onSubmit={handleChangePassword} className="space-y-4 max-w-lg">
          {profile.hasPassword && (
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Current password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                New password
              </label>
              <input
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Confirm password
              </label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>
          </div>
          <p className="text-[12px] text-[var(--text-muted)]">
            Use 8–128 characters: big letter, small letter, number, and a symbol (like ! or #).
          </p>
          {passErr && <p role="alert" className="text-xs text-red-400">{passErr}</p>}
          {passMsg && <p className="text-xs text-emerald-400">{passMsg}</p>}
          <button
            type="submit"
            disabled={savingPassword}
            className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
          >
            {savingPassword
              ? "Saving…"
              : profile.hasPassword
                ? "Change password and sign me out everywhere"
                : "Set password and sign me out everywhere"}
          </button>
        </form>

        <div className="border-t border-[var(--border-hairline)] pt-4 space-y-2">
          <p className="text-xs font-medium text-[var(--text-secondary)]">
            Google and GitHub sign-in
          </p>
          <div className="flex flex-wrap gap-2">
            {(["GITHUB", "GOOGLE"] as const).map((provider) => {
              const linked = profile.linkedProviders.includes(provider);
              return (
                <div
                  key={provider}
                  className="flex items-center gap-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 text-xs"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {provider === "GITHUB" ? "GitHub" : "Google"}
                  </span>
                  {linked ? (
                    <>
                      <span className="text-emerald-400">Connected</span>
                      {(() => {
                        const onlyMethod =
                          !profile.hasPassword &&
                          profile.linkedProviders.length <= 1;
                        return (
                          <button
                            type="button"
                            disabled={unlinking === provider || onlyMethod}
                            title={
                              onlyMethod
                                ? "This is your only way to sign in. Set a password above first."
                                : undefined
                            }
                            onClick={() => void handleUnlinkOAuth(provider)}
                            className="min-h-9 text-red-400 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline"
                          >
                            {unlinking === provider ? "Disconnecting…" : "Disconnect"}
                          </button>
                        );
                      })()}
                    </>
                  ) : (
                    <a
                      href={`${API_URL}/auth/${provider.toLowerCase()}?mode=link&next=${encodeURIComponent("/settings?tab=security")}`}
                      className="text-[#10B981] hover:underline"
                    >
                      Connect
                    </a>
                  )}
                  {linked &&
                    !profile.hasPassword &&
                    profile.linkedProviders.length <= 1 && (
                      <span className="text-[var(--text-muted)]">
                        Your only way to sign in — set a password above before disconnecting.
                      </span>
                    )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Two-Factor Authentication */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {"Two-factor login (2FA)"}
            </h2>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[12px] font-medium border ${
              profile.twoFactorEnabled
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            {profile.twoFactorEnabled ? "On" : "Off"}
          </span>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          A 6-digit code from an authenticator app, asked for after your password. It keeps your account safe if your password leaks.
        </p>
        {twoFaErr && <p role="alert" className="text-xs text-red-400">{twoFaErr}</p>}
        {twoFaMsg && <p className="text-xs text-emerald-400">{twoFaMsg}</p>}

        {!profile.twoFactorEnabled && !totpSecret && (
          <button
            type="button"
            disabled={twoFaBusy}
            onClick={handleStart2fa}
            className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold"
          >
            {twoFaBusy ? "Starting…" : "Turn on 2FA"}
          </button>
        )}

        {totpSecret && (
          <form
            onSubmit={handleVerifyEnable2fa}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-3"
          >
            <p className="text-xs text-[var(--text-secondary)]">
              In your authenticator app (Google Authenticator, Authy, 1Password…),
              add an account with this secret key, then type the 6-digit code it shows:
            </p>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 font-mono text-xs text-[var(--text-primary)] break-all">
              Secret: {totpSecret}
            </div>
            <p className="font-mono text-[12px] text-[var(--text-muted)] break-all">
              {otpauthUrl}
            </p>
            <div className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="h-9 w-36 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-sm text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={twoFaBusy || totpCode.trim().length !== 6}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                {twoFaBusy ? "Checking code…" : "Check code and turn on 2FA"}
              </button>
              <button
                type="button"
                disabled={twoFaBusy}
                onClick={() => {
                  setTotpSecret("");
                  setOtpauthUrl("");
                  setTotpCode("");
                  setTwoFaErr("");
                }}
                className="h-9 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-muted)] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {backupCodes.length > 0 && (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-amber-300">
                Save these backup codes now — shown only once
              </p>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(backupCodes.join("\n"));
                    setCopiedCodes(true);
                    setTimeout(() => setCopiedCodes(false), 1500);
                  } catch {
                    setTwoFaErr("Could not copy automatically — write the codes down or copy them manually.");
                  }
                }}
                className="inline-flex items-center gap-1 text-xs text-amber-300 hover:underline"
              >
                {copiedCodes ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedCodes ? "Copied" : "Copy all"}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs text-[var(--text-primary)]">
              {backupCodes.map((c) => (
                <div
                  key={c}
                  className="rounded bg-[var(--bg-canvas)] px-2 py-1 text-center"
                >
                  {c}
                </div>
              ))}
            </div>
          </div>
        )}

        {profile.twoFactorEnabled && !showDisable2fa && (
          <button
            type="button"
            disabled={twoFaBusy}
            onClick={() => {
              setTwoFaErr("");
              setShowDisable2fa(true);
            }}
            className="h-8 px-3 rounded-md border border-red-500/40 text-xs font-medium text-red-400 hover:bg-red-500/10"
          >
            Turn off 2FA
          </button>
        )}

        {profile.twoFactorEnabled && showDisable2fa && (
          <form
            onSubmit={handleDisable2fa}
            className="rounded-md border border-red-500/30 bg-[var(--bg-canvas)] p-4 space-y-3"
          >
            <p className="text-xs text-[var(--text-secondary)]">
              To turn off 2FA, enter an authenticator/backup code
              {profile.hasPassword ? " or your current password" : ""}:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="6-digit TOTP or backup code"
                className="h-8 w-44 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
              />
              {profile.hasPassword && (
                <input
                  type="password"
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  placeholder="Or current password"
                  className="h-8 w-44 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                />
              )}
              <button
                type="submit"
                disabled={twoFaBusy}
                className="h-8 px-3 rounded border border-red-500/50 bg-red-500/15 text-xs font-semibold text-red-300 hover:bg-red-500/25 disabled:opacity-50"
              >
                {twoFaBusy ? "Turning off…" : "Turn off 2FA"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowDisable2fa(false);
                  setDisableCode("");
                  setDisablePassword("");
                }}
                className="h-8 px-3 rounded border border-[var(--border-hairline)] text-xs text-[var(--text-muted)]"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {activeOrg && (
          <div className="border-t border-[var(--border-hairline)] pt-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-[var(--text-primary)] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#10B981]" />
                <span>Everyone in this workspace must use 2FA</span>
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                {activeOrg.role !== "OWNER"
                  ? `Only the Owner of ${activeOrg.name} can change this. It is currently ${activeOrg.require2fa ? "required" : "not required"}.`
                  : !activeOrg.require2fa && !profile.twoFactorEnabled
                    ? "Turn on your own 2FA above first, then you can require it for everyone."
                    : `Applies to every member of ${activeOrg.name}.`}
              </p>
            </div>
            <button
              type="button"
              disabled={
                activeOrg.role !== "OWNER" ||
                togglingPolicy ||
                (!activeOrg.require2fa && !profile.twoFactorEnabled)
              }
              aria-pressed={Boolean(activeOrg.require2fa)}
              onClick={() => void handleToggleWorkspace2fa()}
              className={`h-7 px-3 rounded-full text-xs font-semibold border transition disabled:opacity-50 ${
                activeOrg.require2fa
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                  : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]"
              }`}
            >
              {togglingPolicy
                ? "Saving…"
                : activeOrg.require2fa
                  ? "Required — click to stop requiring"
                  : "Not required — click to require"}
            </button>
          </div>
        )}
      </section>

      {/* {"Active Sessions"} */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Laptop className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            Devices signed in
          </h2>
        </div>

        <p className="text-xs text-[var(--text-muted)]">
          Every browser or device signed in to your account. Sign out any you do not recognize.
        </p>
        {sessionsError && (
          <div role="alert" className="rounded-md border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-400 flex flex-wrap items-center gap-3">
            <span>{sessionsError}</span>
            <button type="button" onClick={() => void loadSessions()} className="underline font-medium cursor-pointer min-h-8">
              Retry
            </button>
          </div>
        )}
        {loadingSessions ? (
          <p className="text-xs text-[var(--text-muted)]">
            Loading…
          </p>
        ) : sessions.length === 0 && sessionsError ? (
          <p className="text-xs text-[var(--text-muted)]">
            Sessions unavailable — this does not mean you have none.
          </p>
        ) : sessions.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            No signed-in devices found.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
            {sessions.map((s) => (
              <div
                key={s.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-[var(--text-primary)] truncate">
                    {s.userAgent || "Web browser"}
                    {s.current && (
                      <span className="ml-2 rounded border border-[#10B981]/35 bg-[#10B981]/10 px-1.5 py-0.5 text-[12px] font-medium text-[#10B981]">
                        This device
                      </span>
                    )}
                  </p>
                  <p className="text-[var(--text-muted)]">
                    IP: {s.ipAddress || "unknown"} · Last active{" "}
                    {formatRelativeTime(s.lastActiveAt)}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={revokingId === s.id}
                  onClick={() => void handleRevokeSession(s)}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/30 px-2.5 py-1 text-xs font-medium text-red-400 hover:bg-red-500/10 shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>
                    {revokingId === s.id
                      ? "Signing out…"
                      : s.current
                        ? "Sign out this device"
                        : "Sign out"}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
