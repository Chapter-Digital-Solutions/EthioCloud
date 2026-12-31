"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Database, HardDrive, Link2, CheckCircle2 } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";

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
  isPublic?: boolean;
  storageAvailable?: boolean;
  usageSource?: string;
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
  const [attachedBucketName, setAttachedBucketName] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const failed: string[] = [];
    const [dbRes, bRes, attachRes] = await Promise.all([
      api.get<DbOption[]>("/databases").catch(() => { failed.push("databases"); return { data: [] as DbOption[] }; }),
      api.get<BucketOption[]>("/storage/buckets").catch(() => { failed.push("storage buckets"); return { data: [] as BucketOption[] }; }),
      api.get<{ bucketName: string | null }>(`/projects/${projectId}/storage/attachment`).catch(() => { failed.push("bucket attachment state"); return { data: { bucketName: null } }; }),
    ]);
    setDbs(Array.isArray(dbRes.data) ? dbRes.data : []);
    setBuckets(Array.isArray(bRes.data) ? bRes.data : []);
    setAttachedBucketName(attachRes.data?.bucketName ?? null);
    setErrMsg(
      failed.length > 0
        ? `Could not load ${failed.join(" and ")} — those lists may be incomplete, not empty.`
        : "",
    );
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const attachDb = async (db: DbOption) => {
    if (!window.confirm(`Connect database "${db.name}" to this project? Its connection env vars will be injected.`)) return;
    setAttachingId(db.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/attach`, { projectId });
      setMsg(res.data?.message || `Attached ${db.name} to project.`);
      onAttached();
    } catch (err) {
      setErrMsg(getApiErrorMessage(err, "Failed to attach database."));
    } finally {
      setAttachingId(null);
    }
  };

  const detachDb = async (db: DbOption) => {
    if (!window.confirm(`Disconnect database "${db.name}" from this project? Its injected connection env vars will be removed; the database itself is not deleted.`)) return;
    setAttachingId(db.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/databases/${db.id}/detach`, { projectId });
      setMsg(res.data?.message || `Disconnected ${db.name}. Redeploy for the change to take effect.`);
      onAttached();
    } catch (err) {
      setErrMsg(getApiErrorMessage(err, "Failed to disconnect database."));
    } finally {
      setAttachingId(null);
    }
  };

  const attachBucket = async (b: BucketOption) => {
    if (!window.confirm(`Connect bucket "${b.name}" to this project? Its storage env vars will be injected.`)) return;
    setAttachingId(b.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/projects/${projectId}/storage/attach-bucket`, {
        bucketId: b.id,
      });
      setMsg(res.data?.message || `Attached bucket ${b.name} to project.`);
      setAttachedBucketName(b.name);
      onAttached();
    } catch (err) {
      setErrMsg(getApiErrorMessage(err, "Failed to attach bucket."));
    } finally {
      setAttachingId(null);
    }
  };

  const detachBucket = async (b: BucketOption) => {
    if (!window.confirm(`Disconnect bucket "${b.name}" from this project? Its injected S3_* / SEMAY_STORAGE_* env vars will be removed; the bucket and its objects are not deleted.`)) return;
    setAttachingId(b.id);
    setMsg("");
    setErrMsg("");
    try {
      const res = await api.post(`/projects/${projectId}/storage/detach-bucket`, {
        bucketId: b.id,
      });
      setMsg(res.data?.message || `Disconnected bucket ${b.name}. Redeploy for the change to take effect.`);
      setAttachedBucketName(null);
      onAttached();
    } catch (err) {
      setErrMsg(getApiErrorMessage(err, "Failed to disconnect bucket."));
    } finally {
      setAttachingId(null);
    }
  };

  const storageDown = buckets.length > 0 && buckets.some((b) => b.storageAvailable === false);

  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          Project Storage &amp; Databases
        </h3>
        <p className="text-xs text-[var(--text-muted)]">
          Connect workspace Postgres, Redis, MySQL, MongoDB, or S3 storage buckets directly to inject connection env vars and join private Docker networks.
          Changes apply on the next deployment. One bucket can be attached at a time (connecting another replaces the injected storage env vars).
        </p>
        {storageDown && (
          <p role="alert" className="text-xs text-amber-400 mt-1">
            Object storage (MinIO) did not answer just now — bucket usage below is the last recorded value, not live, and uploads/downloads may fail until it is back.
          </p>
        )}
        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Read-only VIEWER access: connecting or disconnecting resources needs an Owner or Developer.
          </p>
        )}
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs text-[#10B981]">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {errMsg && (
        <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-400 flex flex-wrap items-center gap-2">
          <span>{errMsg}</span>
          <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Managed Databases */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-[#10B981]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Managed Databases
              </span>
            </div>
            {canMutate && (
              <Link href="/databases/new" className="text-xs text-[#10B981] hover:underline">
                + New DB
              </Link>
            )}
          </div>
          {loading ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">Loading databases...</p>
          ) : dbs.length === 0 ? (
            <p className="p-4 text-sm text-[var(--text-muted)]">No databases in this workspace yet.{canMutate ? " Use \u201c+ New DB\u201d above to provision one." : ""}</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {dbs.map((db) => (
                <div key={db.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">{db.name}</p>
                    <p className="font-mono text-xs text-[var(--text-muted)]">
                      {db.type} · {db.status}
                    </p>
                  </div>
                  {canMutate && (
                    <span className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={attachingId === db.id}
                        onClick={() => attachDb(db)}
                        className="semay-btn-secondary min-h-10 px-3 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Link2 className="w-3 h-3 text-[#10B981]" />
                        {attachingId === db.id ? "Working..." : "Connect"}
                      </button>
                      <button
                        type="button"
                        disabled={attachingId === db.id}
                        onClick={() => detachDb(db)}
                        className="min-h-10 px-3 rounded border border-[var(--border-hairline)] text-xs text-[var(--text-muted)] hover:text-rose-400 cursor-pointer disabled:opacity-50"
                      >
                        Disconnect
                      </button>
                    </span>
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
              <HardDrive className="w-4 h-4 text-[#10B981]" />
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                S3 Storage Buckets
              </span>
            </div>
            <Link href="/storage" className="text-xs text-[#10B981] hover:underline">
              Manage buckets
            </Link>
          </div>
          {loading ? (
            <p className="p-4 text-xs text-[var(--text-muted)]">Loading buckets...</p>
          ) : buckets.length === 0 ? (
            <p className="p-4 text-sm text-[var(--text-muted)]">No storage buckets in this workspace yet.{canMutate ? " Use \u201cManage buckets\u201d above to create one." : ""}</p>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {buckets.map((b) => {
                const attached = attachedBucketName === b.name;
                return (
                <div key={b.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[var(--text-primary)] truncate">
                      <Link href={`/storage/${b.id}`} className="hover:underline">{b.name}</Link>
                      {attached && (
                        <span className="ml-2 px-1.5 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 font-mono text-[11px] text-[#10B981]">Connected</span>
                      )}
                    </p>
                    <p className="font-mono text-xs text-[var(--text-muted)]">
                      {b.tier.replace("_", " ")} · {b.isPublic ? "public read" : "private"} · {Number(b.usedMb || 0).toFixed(1)} / {b.sizeMb} MB recorded usage
                    </p>
                  </div>
                  {canMutate && (
                    attached ? (
                      <button
                        type="button"
                        disabled={attachingId === b.id}
                        onClick={() => detachBucket(b)}
                        className="min-h-10 px-3 rounded border border-[var(--border-hairline)] text-xs text-[var(--text-muted)] hover:text-rose-400 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {attachingId === b.id ? "Working..." : "Disconnect"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={attachingId === b.id}
                        onClick={() => attachBucket(b)}
                        className="semay-btn-secondary min-h-10 px-3 rounded text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        <Link2 className="w-3 h-3 text-[#10B981]" />
                        {attachingId === b.id ? "Attaching..." : "Connect"}
                      </button>
                    )
                  )}
                </div>
                );
              })}
            </div>
          )}
          {buckets.length > 0 && (
            <p className="px-4 py-3 text-xs text-[var(--text-muted)] border-t border-[var(--border-hairline)]">
              Usage is the last recorded value (refreshed when a bucket is opened or uploaded to in Storage), not a live measurement. Tier size caps console uploads; open a bucket in Storage to browse files and get presigned download links.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
