"use client";

import { useCallback, useEffect, useState } from "react";
import { api, getApiErrorMessage } from "../../lib/api";

const card = "rounded-2xl border border-white/10 bg-white/[0.03] p-5";
const btn = "rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-black disabled:opacity-50";
const ghost = "rounded-lg border border-white/15 px-3 py-2 text-sm disabled:opacity-50";
const input = "w-full rounded-lg border border-white/15 bg-black/40 px-3 py-2 text-sm";

export function AdminMustHavePanel() {
  const [summary, setSummary] = useState<any>(null);
  const [orgs, setOrgs] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [abuse, setAbuse] = useState<any>({ flags: [], reports: [] });
  const [errors, setErrors] = useState<any[]>([]);
  const [emails, setEmails] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async (q = "") => {
    try {
      const [s, o, a, e, m] = await Promise.all([
        api.get("/admin/ops-summary"),
        api.get(`/admin/organizations${q ? `?search=${encodeURIComponent(q)}` : ""}`),
        api.get("/admin/abuse"),
        api.get("/admin/errors"),
        api.get("/admin/email-deliveries"),
      ]);
      setSummary(s.data); setOrgs(o.data || []); setAbuse(a.data || { flags: [], reports: [] });
      setErrors(e.data || []); setEmails(m.data || []);
    } catch (e: any) { setErr(getApiErrorMessage(e, "Could not load operations data.")); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function act(id: string, fn: () => Promise<any>, ok: string) {
    setBusy(id); setErr(""); setMsg("");
    try { await fn(); setMsg(ok); await load(search); }
    catch (e: any) { setErr(getApiErrorMessage(e, "Action failed.")); }
    finally { setBusy(""); }
  }

  return (
    <div className="space-y-6">
      {msg && <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">{msg}</div>}
      {err && <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">{err}</div>}

      <section className={card}>
        <h2 className="text-lg font-bold">Platform operations (24h)</h2>
        {!summary ? <p className="mt-2 text-sm opacity-70">Loading…</p> : (
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Workspaces", summary.organizations], ["Suspended", summary.suspendedOrganizations],
              ["Failed deploys", summary.failedDeployments24h], ["Queued/building", summary.queuedOrBuilding],
              ["AI calls", summary.aiCalls24h ?? "—"], ["AI spend USD", summary.aiSpendUsd24h ?? "—"],
              ["Open abuse flags", summary.openAbuseFlags], ["Open errors", summary.openErrors24h],
              ["Failed emails", summary.failedEmails24h],
            ].map(([k, v]: any) => (
              <div key={k} className="rounded-xl bg-black/30 p-3"><div className="text-xs opacity-60">{k}</div><div className="text-xl font-bold">{v}</div></div>
            ))}
          </div>
        )}
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold">Workspaces</h2>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void load(search); }}>
          <input className={input} placeholder="Search name, slug or owner email" value={search} onChange={(e) => setSearch(e.target.value)} />
          <button className={btn} type="submit">Search</button>
        </form>
        <div className="mt-4 space-y-3">
          {orgs.length === 0 && <p className="text-sm opacity-70">No workspaces found.</p>}
          {orgs.map((o) => (
            <div key={o.id} className="rounded-xl bg-black/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold">{o.name} <span className="text-xs opacity-60">/{o.slug}</span></div>
                  <div className="text-xs opacity-70">{o.owner?.email} · plan {o.subscriptions?.[0]?.planId || "free"} · credit {o.creditBalanceEtb} ETB · {o._count?.projects ?? 0} projects</div>
                  {o.suspendedAt && <div className="text-xs text-red-300">Suspended: {o.suspendReason}</div>}
                </div>
                <div className="flex flex-wrap gap-2">
                  {o.suspendedAt ? (
                    <button className={ghost} disabled={busy === o.id} onClick={() => act(o.id, () => api.patch(`/admin/organizations/${o.id}/suspension`, { suspended: false }), "Workspace restored.")}>Unsuspend</button>
                  ) : (
                    <button className={ghost} disabled={busy === o.id} onClick={() => {
                      const reason = window.prompt("Suspension reason (required, shown to workspace):");
                      if (reason) void act(o.id, () => api.patch(`/admin/organizations/${o.id}/suspension`, { suspended: true, reason }), "Workspace suspended. Deploys and changes are blocked.");
                    }}>Suspend</button>
                  )}
                  <button className={ghost} disabled={busy === o.id} onClick={() => {
                    const planId = window.prompt("Plan override (free/starter/pro):", "pro");
                    const reason = planId && window.prompt("Reason (required):");
                    if (planId && reason) void act(o.id, () => api.post(`/admin/organizations/${o.id}/plan-override`, { planId, days: 30, reason }), "Plan override applied for 30 days.");
                  }}>Plan override</button>
                  <button className={ghost} disabled={busy === o.id} onClick={() => {
                    const amount = window.prompt("Credit amount ETB:");
                    const reason = amount && window.prompt("Reason (required):");
                    if (amount && reason) void act(o.id, () => api.post(`/admin/organizations/${o.id}/credit`, { amountEtb: Number(amount), reason }), "Credit granted; it applies at next checkout.");
                  }}>Grant credit</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold">Abuse queue</h2>
        {(abuse.flags || []).length === 0 && (abuse.reports || []).length === 0 && <p className="mt-2 text-sm opacity-70">No abuse flags or reports.</p>}
        {(abuse.flags || []).map((f: any) => (
          <div key={f.id} className="mt-3 rounded-xl bg-black/30 p-4 text-sm">
            <div className="font-semibold">{f.kind} · {f.severity} · {f.status}</div>
            <div className="opacity-80">{f.detail}</div>
            {f.status === "OPEN" && (
              <div className="mt-2 flex gap-2">
                <button className={ghost} disabled={busy === f.id} onClick={() => act(f.id, () => api.post(`/admin/abuse/flags/${f.id}/review`, { action: "DISMISS" }), "Flag dismissed.")}>Dismiss</button>
                <button className={btn} disabled={busy === f.id} onClick={() => {
                  if (window.confirm("Takedown: stop the project, remove routing and block its domains?")) {
                    void act(f.id, () => api.post(`/admin/abuse/flags/${f.id}/review`, { action: "TAKEDOWN" }), "Takedown complete.");
                  }
                }}>Takedown</button>
              </div>
            )}
          </div>
        ))}
        {(abuse.reports || []).map((r: any) => (
          <div key={r.id} className="mt-3 rounded-xl bg-black/30 p-4 text-sm">
            <div className="font-semibold">Report: {r.target} · {r.category} · {r.status}</div>
            <div className="opacity-80">{r.description}</div>
          </div>
        ))}
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold">Errors</h2>
        {errors.length === 0 && <p className="mt-2 text-sm opacity-70">No recorded server errors.</p>}
        {errors.map((e: any) => (
          <div key={e.id} className="mt-3 rounded-xl bg-black/30 p-4 text-sm">
            <div className="font-semibold">{e.status} · ×{e.count} · {e.route || ""}</div>
            <div className="break-words opacity-80">{e.message}</div>
            {e.status === "OPEN" && (
              <button className={`${ghost} mt-2`} disabled={busy === e.id}
                onClick={() => act(e.id, () => api.post(`/admin/errors/${e.id}/resolve`, {}), "Error resolved.")}>Resolve</button>
            )}
          </div>
        ))}
      </section>

      <section className={card}>
        <h2 className="text-lg font-bold">Email deliveries</h2>
        {emails.length === 0 && <p className="mt-2 text-sm opacity-70">No emails sent yet.</p>}
        {emails.slice(0, 50).map((m: any) => (
          <div key={m.id} className="mt-2 flex flex-wrap justify-between gap-2 rounded-xl bg-black/30 p-3 text-sm">
            <span>{m.template} → {m.to}</span>
            <span className={m.status === "FAILED" ? "text-red-300" : "text-emerald-300"}>{m.status} via {m.provider}</span>
            {m.error && <span className="w-full text-xs opacity-70">{m.error}</span>}
          </div>
        ))}
      </section>
    </div>
  );
}
