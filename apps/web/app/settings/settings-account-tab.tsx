"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, KeyRound, Mail, MonitorSmartphone, Bell } from "lucide-react";
import { api, clearClientSessionStorage, getApiErrorMessage } from "../../lib/api";

/**
 * Account-level settings that were missing vs Vercel/Railway: email change
 * with re-verification, notification email preferences, data export,
 * revoke-other-sessions, and 2FA backup-code regeneration. Lives under
 * app/settings/ (Slice C edit scope); the older tab components stay as-is.
 */
export function SettingsAccountTab({
  profile,
}: {
  profile: { email: string; twoFactorEnabled?: boolean; hasPassword?: boolean };
  onRefresh: () => Promise<void> | void;
}) {
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [otp, setOtp] = useState("");

  const [prefs, setPrefs] = useState<Record<string, boolean> | null>(null);
  const [prefsError, setPrefsError] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [regenPassword, setRegenPassword] = useState("");
  const [regenCode, setRegenCode] = useState("");

  const loadPrefs = useCallback(async () => {
    setPrefsError("");
    try {
      const res = await api.get("/auth/notification-preferences");
      setPrefs(res.data);
    } catch (err) {
      setPrefs(null);
      setPrefsError(
        getApiErrorMessage(err, "Email preferences could not be loaded."),
      );
    }
  }, []);

  useEffect(() => {
    void loadPrefs();
  }, [loadPrefs]);

  const run = async (key: string, fn: () => Promise<string>) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      setNotice(await fn());
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "That action failed. Try again."));
    } finally {
      setBusy("");
    }
  };

  const inputCls =
    "w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]";
  const cardCls =
    "rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3";
  const btnCls =
    "inline-flex min-h-9 items-center gap-1.5 rounded semay-btn-primary px-3 text-xs font-semibold disabled:opacity-50 cursor-pointer";

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-400">
          {notice}
        </div>
      )}

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <Mail className="w-4 h-4" /> {"Change email"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {`You sign in with ${profile.email}. We email a 6-digit code to the new address (it works for 15 minutes). After the change you are signed out everywhere and must sign in with the new email.`}
        </p>
        {!pendingEmail ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">{"New email"}</span>
              <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className={inputCls} autoComplete="email" />
            </label>
            {profile.hasPassword !== false && (
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">{"Your password"}</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="current-password" />
              </label>
            )}
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">
                {profile.hasPassword === false
                  ? "2FA / backup code (if 2FA is on)"
                  : "Or 2FA / backup code"}
              </span>
              <input type="text" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} autoComplete="one-time-code" />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">
                {`Code sent to ${pendingEmail}`}
              </span>
              <input type="text" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} className={inputCls} autoComplete="one-time-code" />
            </label>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!pendingEmail ? (
            <button
              type="button"
              disabled={busy === "email" || !newEmail.trim()}
              className={btnCls}
              onClick={() =>
                void run("email", async () => {
                  const res = await api.post("/auth/email/change", {
                    newEmail: newEmail.trim(),
                    ...(password ? { password } : {}),
                    ...(code.trim() ? { code: code.trim() } : {}),
                  });
                  setPendingEmail(res.data.pendingEmail);
                  setPassword("");
                  setCode("");
                  return res.data.message;
                })
              }
            >
              {busy === "email" ? "Sending code…" : "Send code to new email"}
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={busy === "email" || otp.trim().length !== 6}
                className={btnCls}
                onClick={() =>
                  void run("email", async () => {
                    const res = await api.post("/auth/email/change/confirm", {
                      newEmail: pendingEmail,
                      otp: otp.trim(),
                    });
                    setPendingEmail("");
                    setOtp("");
                    setNewEmail("");
                    // The API revoked every session (including this one) and
                    // cleared the auth cookies, so refreshing settings would
                    // just bounce to /login with no explanation. Say what
                    // happened, then go to sign-in deliberately.
                    clearClientSessionStorage();
                    window.setTimeout(() => {
                      window.location.href = "/login";
                    }, 3000);
                    return `Email changed to ${res.data.email}. You are signed out everywhere — taking you to sign in with the new email…`;
                  })
                }
              >
                {busy === "email"
                  ? "Changing email…"
                  : "Change my email and sign me out"}
              </button>
              <button
                type="button"
                className="min-h-9 rounded border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)] cursor-pointer"
                onClick={() => { setPendingEmail(""); setOtp(""); }}
              >
                {"Cancel"}
              </button>
            </>
          )}
        </div>
      </section>

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <Bell className="w-4 h-4" /> {"Notification emails"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {"Choose which emails Semay sends you. Security emails stay on, so you always hear if your password, email, or 2FA changes."}
        </p>
        {prefs === null && prefsError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-xs text-rose-400">
            <span>{prefsError}</span>
            <button type="button" onClick={() => void loadPrefs()} className="min-h-8 underline font-medium cursor-pointer">
              {"Try again"}
            </button>
          </div>
        ) : prefs === null ? (
          <p className="text-xs text-[var(--text-muted)]">{"Loading…"}</p>
        ) : (
          <div className="space-y-2">
            {(
              [
                ["emailBilling", "Billing and plan changes"],
                ["emailSupport", "Replies to my support tickets"],
                ["emailSecurity", "Security alerts (always on)"],
                ["emailProduct", "Product news"],
              ] as Array<[string, string]>
            ).map(([key, label]) => (
              <label key={key} className="flex min-h-9 items-center justify-between gap-3 text-xs text-[var(--text-primary)]">
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(prefs[key])}
                  disabled={key === "emailSecurity" || busy === "prefs"}
                  onChange={(e) =>
                    void run("prefs", async () => {
                      const res = await api.patch("/auth/notification-preferences", {
                        [key]: e.target.checked,
                      });
                      setPrefs(res.data);
                      return "Email choices saved.";
                    })
                  }
                  className="h-4 w-4 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
            ))}
          </div>
        )}
      </section>

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <MonitorSmartphone className="w-4 h-4" /> {"Other devices & your data"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {"Sign out every other device (this one stays signed in), or download a copy of your account data. Passwords, 2FA secrets, and API key values are never in the download."}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy === "sessions"}
            className={btnCls}
            onClick={() => {
              if (
                !window.confirm(
                  "Sign out every other device now? Anyone using your account elsewhere will have to sign in again. This device stays signed in.",
                )
              ) {
                return;
              }
              void run("sessions", async () => {
                const res = await api.post("/auth/sessions/revoke-others");
                return res.data.revoked > 0
                  ? `Signed out ${res.data.revoked} other device(s). This device stays signed in.`
                  : "No other devices were signed in. Nothing changed.";
              });
            }}
          >
            {busy === "sessions" ? "Signing out…" : "Sign out other devices"}
          </button>
          <button
            type="button"
            disabled={busy === "export"}
            className={btnCls}
            onClick={() =>
              void run("export", async () => {
                let res;
                try {
                  res = await api.get("/auth/account/export", { responseType: "blob" });
                } catch (err) {
                  // With responseType blob, an API error body arrives as a
                  // Blob, so the normal error reader cannot see its message.
                  const data = (err as { response?: { data?: unknown } })?.response?.data;
                  if (data instanceof Blob) {
                    const parsed = await data
                      .text()
                      .then((t) => JSON.parse(t))
                      .catch(() => null);
                    if (typeof parsed?.message === "string" && parsed.message) {
                      throw new Error(parsed.message);
                    }
                  }
                  throw err;
                }
                const url = URL.createObjectURL(new Blob([res.data], { type: "application/json" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = "semay-account-export.json";
                a.click();
                URL.revokeObjectURL(url);
                return "Downloaded semay-account-export.json with your account data.";
              })
            }
          >
            <Download className="w-3.5 h-3.5" />
            {busy === "export" ? "Preparing download…" : "Download my account data"}
          </button>
        </div>
      </section>

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <KeyRound className="w-4 h-4" /> {"2FA backup codes"}
        </h2>
        {profile.twoFactorEnabled ? (
          <>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              {"Lost your backup codes? Make new ones. The old codes stop working right away, and the new ones are shown only once."}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {profile.hasPassword !== false && (
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--text-muted)]">{"Your password"}</span>
                  <input type="password" value={regenPassword} onChange={(e) => setRegenPassword(e.target.value)} className={inputCls} autoComplete="current-password" />
                </label>
              )}
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">
                  {profile.hasPassword === false ? "2FA / backup code" : "Or 2FA / backup code"}
                </span>
                <input type="text" value={regenCode} onChange={(e) => setRegenCode(e.target.value)} className={inputCls} autoComplete="one-time-code" />
              </label>
            </div>
            <button
              type="button"
              disabled={busy === "backup"}
              className={btnCls}
              onClick={() => {
                if (
                  !window.confirm(
                    "Make new backup codes? Your old backup codes will stop working immediately.",
                  )
                ) {
                  return;
                }
                void run("backup", async () => {
                  const res = await api.post("/auth/2fa/backup-codes/regenerate", {
                    ...(regenPassword ? { password: regenPassword } : {}),
                    ...(regenCode.trim() ? { code: regenCode.trim() } : {}),
                  });
                  setBackupCodes(res.data.backupCodes || []);
                  setRegenPassword("");
                  setRegenCode("");
                  return res.data.message;
                });
              }}
            >
              {busy === "backup" ? "Making new codes…" : "Make new backup codes"}
            </button>
            {backupCodes.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-amber-300">
                    {"Save these now — they will not be shown again:"}
                  </p>
                  <button
                    type="button"
                    className="min-h-8 text-xs text-amber-300 underline cursor-pointer"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(backupCodes.join("\n"));
                        setNotice("Backup codes copied. Store them somewhere safe.");
                        setError("");
                      } catch {
                        setError("Could not copy automatically — write the codes down or copy them by hand.");
                      }
                    }}
                  >
                    {"Copy all codes"}
                  </button>
                </div>
                <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-xs text-[var(--text-primary)]">
                  {backupCodes.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            {"2FA is not enabled yet. Turn it on in the Security tab first — backup codes come with it."}
          </p>
        )}
      </section>
    </div>
  );
}
