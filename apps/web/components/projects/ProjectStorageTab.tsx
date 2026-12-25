"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Database, HardDrive, Link2, CheckCircle2 } from "lucide-react";
import { api } from "../../lib/api";

interface DbOption {
  id: string;
  name: string;
  type: string;
  status: string;
}

interface BucketOption {
  id: string;
  name: string;
  tier: string;
  sizeMb: number;
  usedMb: number;
}

export function ProjectStorageTab({
  projectId,
  canMutate,
  onAttached,
}: {
  projectId: string;
  canMutate: boolean;
  onAttached: () => void;
}) {
  const [dbs, setDbs] = useState<DbOption[]>([]);
  const [buckets, setBuckets] = useState<BucketOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [attachingId, setAttachingId] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [errMsg, setErrMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [dbRes, bRes] = await Promise.all([
        api.get<DbOption[]>("/databases").catch(() => ({ data: [] as DbOption[] })),
        api.get<BucketOption[]>("/storage/buckets").catch(() => ({ data: [] as BucketOption[] })),
      ]);
      setDbs(Array.isArray(dbRes.data) ? dbRes.data : []);
      setBuckets(Array.isArray(bRes.data) ? bRes.data : []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const attachDb = async (db: DbOption) => {
    setAttachingId(db.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/attach`, { projectId });
      setMsg(res.data?.message || `Attached ${db.name} to project.`);
      onAttached();
    } catch (err: any) {
      setErrMsg(err?.response?.data?.message || "Failed to attach database.");
    } finally {
      setAttachingId(null);
    }
  };

  const attachBucket = async (b: BucketOption) => {
    setAttachingId(b.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/projects/${projectId}/storage/attach-bucket`, {
        bucketId: b.id,
      });
      setMsg(res.data?.message || `Attached bucket ${b.name} to project.`);
      onAttached();
    } catch (err: any) {
      setErrMsg(err?.response?.data?.message || "Failed to attach bucket.");
    } finally {
      setAttachingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          Project Storage &amp; Databases
        </h3>
        <p className="text-xs text-[var(--text-muted)]">
          Connect workspace Postgres, Redis, MySQL, MongoDB, or S3 storage buckets directly to inject connection env vars and join private Docker networks.
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#10B981]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {errMsg && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400">
          {errMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Managed Databases */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#0EA5E9]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Managed Databases
              </span>
            </div>
            <Link href="/databases/new" className="text-xs text-[#0EA5E9] hover:underline">
              + New DB
            </Link>
          </div>
          {loading ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">Loading databases...</p>
          ) : dbs.length === 0 ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">No databases in this workspace yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {dbs.map((db) => (
                <div key={db.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">{db.name}</p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)]">
                      {db.type} · {db.status}
                    </p>
                  </div>
                  {canMutate && (
                    <button
                      type="button"
                      disabled={attachingId === db.id}
                      onClick={() => attachDb(db)}
                      className="semay-btn-secondary h-7 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Link2 className="w-3 h-3 text-[#0EA5E9]" />
                      {attachingId === db.id ? "Attaching..." : "Connect"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* S3 Storage Buckets */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#0EA5E9]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                S3 Storage Buckets
              </span>
            </div>
            <Link href="/storage" className="text-xs text-[#0EA5E9] hover:underline">
              Manage buckets
            </Link>
          </div>
          {loading ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">Loading buckets...</p>
          ) : buckets.length === 0 ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">No storage buckets in this workspace yet.</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {buckets.map((b) => (
                <div key={b.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">{b.name}</p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)]">
                      {b.usedMb} / {b.sizeMb} MB
                    </p>
                  </div>
                  {canMutate && (
                    <button
                      type="button"
                      disabled={attachingId === b.id}
                      onClick={() => attachBucket(b)}
                      className="semay-btn-secondary h-7 px-2.5 rounded text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Link2 className="w-3 h-3 text-[#0EA5E9]" />
                      {attachingId === b.id ? "Attaching..." : "Connect"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
