"use client";

import { useCallback, useEffect, useState } from "react";
import { Download, KeyRound, Mail, MonitorSmartphone, Bell } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { useLanguage } from "../../lib/i18n";

/**
 * Account-level settings that were missing vs Vercel/Railway: email change
 * with re-verification, notification email preferences, data export,
 * revoke-other-sessions, and 2FA backup-code regeneration. Lives under
 * app/settings/ (Slice C edit scope); the older tab components stay as-is.
 */
export function SettingsAccountTab({
  profile,
  onRefresh,
}: {
  profile: { email: string; twoFactorEnabled?: boolean; hasPassword?: boolean };
  onRefresh: () => Promise<void> | void;
}) {
  const { lang } = useLanguage();
  const am = lang === "am";
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [otp, setOtp] = useState("");

  const [prefs, setPrefs] = useState<Record<string, boolean> | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [regenPassword, setRegenPassword] = useState("");
  const [regenCode, setRegenCode] = useState("");

  const loadPrefs = useCallback(async () => {
    try {
      const res = await api.get("/auth/notification-preferences");
      setPrefs(res.data);
    } catch {
      setPrefs(null);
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
          <Mail className="w-4 h-4" /> {am ? "ኢሜይል ቀይር" : "Change email"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {am
            ? `አሁን ያለው ኢሜይል ${profile.email} ነው። ወደ አዲሱ አድራሻ የ6 አሃዝ ኮድ እንልካለን፤ እስኪያረጋግጡ ድረስ የድሮው ኢሜይል ይሠራል። ከተቀየረ በኋላ ሁሉም ክፍለ ጊዜዎች ይወጣሉ።`
            : `Current email: ${profile.email}. We send a 6-digit code to the new address; the old email keeps working until you enter it. After the change, every session is signed out and the old address is warned.`}
        </p>
        {!pendingEmail ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">{am ? "አዲስ ኢሜይል" : "New email"}</span>
              <input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className={inputCls} autoComplete="email" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">{am ? "የአሁኑ የይለፍ ቃል" : "Current password"}</span>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="current-password" />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">{am ? "ወይም የ2FA ኮድ" : "Or 2FA / backup code"}</span>
              <input type="text" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} autoComplete="one-time-code" />
            </label>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--text-muted)]">
                {am ? `ወደ ${pendingEmail} የተላከ ኮድ` : `Code sent to ${pendingEmail}`}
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
              {am ? "የማረጋገጫ ኮድ ላክ" : "Send verification code"}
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
                    await onRefresh();
                    return `${res.data.message} (${res.data.email})`;
                  })
                }
              >
                {am ? "አረጋግጥ እና ቀይር" : "Confirm email change"}
              </button>
              <button
                type="button"
                className="min-h-9 rounded border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)] cursor-pointer"
                onClick={() => { setPendingEmail(""); setOtp(""); }}
              >
                {am ? "ሰርዝ" : "Cancel"}
              </button>
            </>
          )}
        </div>
      </section>

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <Bell className="w-4 h-4" /> {am ? "የማሳወቂያ ኢሜይሎች" : "Notification emails"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {am
            ? "በመተግበሪያ ውስጥ ማሳወቂያዎች ሁልጊዜ ይመዘገባሉ። እነዚህ የኢሜይል ቅጂዎችን ይቆጣጠራሉ። የደህንነት ኢሜይል (የይለፍ ቃል/ኢሜይል/2FA ለውጦች) ሊጠፋ አይችልም።"
            : "In-app notifications are always recorded. These control email copies. Security email (password/email/2FA changes) cannot be turned off — it is the account-takeover alarm."}
        </p>
        {prefs === null ? (
          <p className="text-xs text-[var(--text-muted)]">{am ? "በመጫን ላይ…" : "Loading preferences…"}</p>
        ) : (
          <div className="space-y-2">
            {(
              [
                ["emailBilling", am ? "ክፍያ እና እቅድ ለውጦች" : "Billing and plan changes"],
                ["emailSupport", am ? "የድጋፍ ትኬት መልሶች" : "Support ticket replies"],
                ["emailSecurity", am ? "የደህንነት ማስጠንቅቂያዎች (ሁልጊዜ በርቷል)" : "Security alerts (always on)"],
                ["emailProduct", am ? "የምርት ዜና" : "Product news"],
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
                      return am ? "ምርጫዎች ተቀምጠዋል።" : "Preferences saved.";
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
          <MonitorSmartphone className="w-4 h-4" /> {am ? "ክፍለ ጊዜዎች እና ውሂብ" : "Sessions & your data"}
        </h2>
        <p className="text-xs text-[var(--text-muted)] leading-relaxed">
          {am
            ? "ሌሎች መሣሪያዎችን ወዲያውኑ ያውጡ (ይህ ክፍለ ጊዜ ይቆያል)፣ ወይም Semay ስለ መለያዎ የያዘውን ውሂብ ያውርዱ። ምስጢሮች (የይለፍ ቃል፣ የ2FA ምስጢር፣ የAPI ቁልፎች) በፍጹም አይወጡም።"
            : "Sign out every other device immediately (this session stays), or download what Semay holds about your account. Secrets — password hash, 2FA secret, API key values, env vars — are never exported."}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy === "sessions"}
            className={btnCls}
            onClick={() =>
              void run("sessions", async () => {
                const res = await api.post("/auth/sessions/revoke-others");
                return am
                  ? `${res.data.revoked} ሌሎች ክፍለ ጊዜዎች ተዘግተዋል።`
                  : `Revoked ${res.data.revoked} other session(s). This device stays signed in.`;
              })
            }
          >
            {am ? "ሌሎች ክፍለ ጊዜዎችን ዝጋ" : "Sign out other sessions"}
          </button>
          <button
            type="button"
            disabled={busy === "export"}
            className={btnCls}
            onClick={() =>
              void run("export", async () => {
                const res = await api.get("/auth/account/export", { responseType: "blob" });
                const url = URL.createObjectURL(new Blob([res.data], { type: "application/json" }));
                const a = document.createElement("a");
                a.href = url;
                a.download = "semay-account-export.json";
                a.click();
                URL.revokeObjectURL(url);
                return am ? "የመለያ ውሂብዎ ወርዷል።" : "Your account data export downloaded.";
              })
            }
          >
            <Download className="w-3.5 h-3.5" />
            {am ? "ውሂቤን አውርድ" : "Export my data"}
          </button>
        </div>
      </section>

      <section className={cardCls}>
        <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
          <KeyRound className="w-4 h-4" /> {am ? "የ2FA ምትኬ ኮዶች" : "2FA backup codes"}
        </h2>
        {profile.twoFactorEnabled ? (
          <>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              {am
                ? "አዳዲስ ኮዶችን ማመንጨት የድሮዎቹን ወዲያውኑ ያሰናክላል። አዳዲሶቹ አንድ ጊዜ ብቻ ይታያሉ።"
                : "Regenerating immediately invalidates the old codes. New codes are shown once — store them somewhere safe."}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">{am ? "የአሁኑ የይለፍ ቃል" : "Current password"}</span>
                <input type="password" value={regenPassword} onChange={(e) => setRegenPassword(e.target.value)} className={inputCls} autoComplete="current-password" />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">{am ? "ወይም የ2FA ኮድ" : "Or 2FA / backup code"}</span>
                <input type="text" value={regenCode} onChange={(e) => setRegenCode(e.target.value)} className={inputCls} autoComplete="one-time-code" />
              </label>
            </div>
            <button
              type="button"
              disabled={busy === "backup"}
              className={btnCls}
              onClick={() =>
                void run("backup", async () => {
                  const res = await api.post("/auth/2fa/backup-codes/regenerate", {
                    ...(regenPassword ? { password: regenPassword } : {}),
                    ...(regenCode.trim() ? { code: regenCode.trim() } : {}),
                  });
                  setBackupCodes(res.data.backupCodes || []);
                  setRegenPassword("");
                  setRegenCode("");
                  return res.data.message;
                })
              }
            >
              {am ? "አዳዲስ ምትኬ ኮዶች ፍጠር" : "Regenerate backup codes"}
            </button>
            {backupCodes.length > 0 && (
              <div className="rounded border border-amber-500/40 bg-amber-500/10 px-4 py-3">
                <p className="text-xs font-medium text-amber-300">
                  {am ? "እነዚህን አሁን ያስቀምጡ — እንደገና አይታዩም፦" : "Save these now — they will not be shown again:"}
                </p>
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
            {am
              ? "2FA ገና አልበራም። ምትኬ ኮዶች ለማግኘት በመጀመሪያ በደህንነት ትብ ውስጥ 2FA ያብሩ።"
              : "2FA is not enabled yet. Turn it on in the Security tab first — backup codes come with it."}
          </p>
        )}
      </section>
    </div>
  );
}
