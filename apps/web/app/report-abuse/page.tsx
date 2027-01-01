"use client";

import { FormEvent, useState } from "react";
import { api, getApiErrorMessage } from "../../lib/api";

export default function ReportAbusePage() {
  const [target, setTarget] = useState("");
  const [category, setCategory] = useState("PHISHING");
  const [description, setDescription] = useState("");
  const [reporterEmail, setReporterEmail] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const input = "w-full rounded-xl border border-white/15 bg-black/40 px-4 py-3";

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(""); setMsg(""); setBusy(true);
    try {
      const r = await api.post("/report-abuse", { target, category, description, reporterEmail: reporterEmail || undefined });
      setMsg(r.data?.message || "Report received.");
      setTarget(""); setDescription("");
    } catch (e: any) { setErr(getApiErrorMessage(e, "Could not send the report.")); }
    finally { setBusy(false); }
  }

  return (
    <main className="mx-auto min-h-screen max-w-xl px-4 py-12 text-white">
      <h1 className="text-4xl font-bold">Report abuse</h1>
      <p className="mt-2 opacity-70">Tell us about a bad site hosted on Semay — a fake login page, harmful software, spam, or someone pretending to be another person. First step: paste the site address below. A person reviews every report, and confirmed abuse is taken down.</p>
      <form onSubmit={submit} className="mt-6 space-y-3">
        {msg && <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm">{msg}</div>}
        {err && <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm">{err}</div>}
        <input className={input} placeholder="Site URL or domain (e.g. example.semay.et)" value={target} onChange={(e) => setTarget(e.target.value)} required />
        <select className={input} value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="PHISHING">Phishing</option><option value="MALWARE">Malware</option>
          <option value="SPAM">Spam</option><option value="IMPERSONATION">Impersonation</option>
          <option value="OTHER">Other</option>
        </select>
        <textarea className={input} rows={5} placeholder="What is happening? Include evidence links if you have them." value={description} onChange={(e) => setDescription(e.target.value)} required />
        <input className={input} type="email" placeholder="Your email (optional, for follow-up)" value={reporterEmail} onChange={(e) => setReporterEmail(e.target.value)} />
        <button className="w-full rounded-xl bg-emerald-500 py-3 font-bold text-black disabled:opacity-50" disabled={busy}>
          {busy ? "Sending…" : "Send this report"}
        </button>
      </form>
    </main>
  );
}
