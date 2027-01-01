"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { api, getApiErrorMessage } from "../../lib/api";

export default function ChangePasswordPage() {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,128}$/.test(next)) { setErr("Password must be 8–128 characters with uppercase, lowercase, a number, and a special character."); return; }
    if (next !== confirm) { setErr("Passwords do not match."); return; }
    if (next === current) { setErr("New password must be different from the current one."); return; }
    setBusy(true);
    try {
      await api.post("/auth/change-password", { currentPassword: current, newPassword: next });
      setDone(true);
    } catch (e: any) { setErr(getApiErrorMessage(e, "Could not change password.")); }
    finally { setBusy(false); }
  }

  const input = "w-full rounded-xl border border-white/15 bg-black/40 px-4 py-3";
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-10 text-white">
      <h1 className="text-3xl font-bold">Set a new password</h1>
      <p className="mt-2 text-sm opacity-70">This account was created for you by the server administrator. First step: choose your own password below, then turn on two-factor sign-in for extra safety.</p>
      {done ? (
        <div className="mt-6 space-y-3 rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-5">
          <p className="font-semibold">Password changed. All other sessions were signed out.</p>
          <p className="text-sm opacity-80">Strongly recommended: enable 2FA now in Settings → Security, especially for admin accounts.</p>
          <div className="flex gap-2">
            <button className="rounded-lg bg-emerald-500 px-4 py-2 font-semibold text-black" onClick={() => router.push("/settings?tab=security")}>Enable 2FA</button>
            <button className="rounded-lg border border-white/20 px-4 py-2" onClick={() => router.push("/dashboard")}>Go to my dashboard</button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="mt-6 space-y-3">
          {err && <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">{err}</div>}
          <input className={input} type="password" placeholder="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} required autoComplete="current-password" />
          <input className={input} type="password" placeholder="New password (8+ chars, mixed case, number, symbol)" value={next} onChange={(e) => setNext(e.target.value)} required autoComplete="new-password" />
          <input className={input} type="password" placeholder="Confirm new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required autoComplete="new-password" />
          <button className="w-full rounded-xl bg-emerald-500 py-3 font-bold text-black disabled:opacity-50" disabled={busy}>
            {busy ? "Changing…" : "Change password"}
          </button>
        </form>
      )}
    </main>
  );
}
