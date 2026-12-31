"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export default function StatusPage() {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.get("/status").then((r) => setData(r.data)).catch(() => setErr("Status check could not reach the API."));
  }, []);
  const current = data?.current;
  const color = current?.status === "ok" ? "text-emerald-300" : current?.status === "degraded" ? "text-amber-300" : "text-red-300";
  return (
    <main className="mx-auto min-h-screen max-w-3xl px-4 py-12 text-white">
      <h1 className="text-4xl font-bold">Semay status</h1>
      <p className="mt-2 opacity-70">Live checks of the API, database, queue and storage. History is recorded from real checks, not invented.</p>
      {err && <div className="mt-6 rounded-2xl border border-red-500/40 bg-red-500/10 p-5">{err}</div>}
      {!data && !err && <p className="mt-6 opacity-70">Checking…</p>}
      {current && (
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
          <div className={`text-2xl font-bold capitalize ${color}`}>{current.status}</div>
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {Object.entries(current.components || {}).map(([k, v]: any) => (
              <div key={k} className="rounded-xl bg-black/30 p-4 capitalize">
                <div className="text-xs opacity-60">{k}</div><div className="font-bold">{String(v)}</div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs opacity-60">Checked {new Date(current.timestamp).toLocaleString()}</p>
        </section>
      )}
      {data?.history?.length > 0 && (
        <section className="mt-6 rounded-2xl border border-white/10 bg-white/[0.03] p-6">
          <h2 className="font-bold">Recent checks</h2>
          <div className="mt-3 space-y-2 text-sm">
            {data.history.map((h: any) => (
              <div key={h.id} className="flex justify-between rounded-lg bg-black/30 px-3 py-2">
                <span className="capitalize">{h.overall}</span>
                <span className="opacity-60">{new Date(h.checkedAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
