"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  HardDrive,
  Plus,
  Trash2,
  Globe,
  Lock,
  AlertCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";

interface StorageBucket {
  id: string;
  name: string;
  tier: "STARTER_1GB" | "PRO_20GB" | "SCALE_100GB";
  sizeMb: number;
  usedMb: number;
  accessKey: string;
  endpointUrl: string;
  isPublic: boolean;
  createdAt: string;
}

export default function StorageList() {
  const [buckets, setBuckets] = useState<StorageBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [bucketName, setBucketName] = useState("");
  const [tier, setTier] = useState<"STARTER_1GB" | "PRO_20GB" | "SCALE_100GB">("STARTER_1GB");
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const fetchBuckets = async () => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get("/storage/buckets");
      if (Array.isArray(res.data)) {
        setBuckets(res.data);
      }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        localStorage.clear();
        window.location.href = "/login";
        return;
      }
      setError("Failed to load storage buckets.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuckets();
  }, []);

  const handleCreateBucket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bucketName.trim()) return;
    setCreating(true);
    setError("");
    try {
      await api.post("/storage/buckets", {
        name: bucketName.trim().toLowerCase(),
        tier,
        visibility: isPublic ? "public" : "private",
      });
      setBucketName("");
      setShowCreate(false);
      await fetchBuckets();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to create storage bucket.");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteBucket = async (bucketId: string, name: string) => {
    if (!confirm(`Permanently delete bucket '${name}' and all its files?`)) return;
    try {
      await api.delete(`/storage/buckets/${bucketId}`);
      setBuckets((prev) => prev.filter((b) => b.id !== bucketId));
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to delete bucket.");
    }
  };

  return (
    <ConsoleShell breadcrumb="Object Storage">
      <div className="space-y-8">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              MINIO S3-COMPATIBLE STORAGE
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Object{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                Storage
              </span>
              .
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Create S3 buckets with presigned URLs, access keys, and local Addis Ababa edge delivery.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowCreate(!showCreate)}
            className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{showCreate ? "Close Form" : "New Bucket"}</span>
          </button>
        </section>

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Inline Bucket Creation */}
        {showCreate && (
          <form
            onSubmit={handleCreateBucket}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5"
          >
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Create S3 Bucket
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Bucket Name
                </label>
                <input
                  type="text"
                  value={bucketName}
                  onChange={(e) => setBucketName(e.target.value)}
                  placeholder="shegerpay-assets"
                  required
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Capacity Tier
                </label>
                <select
                  value={tier}
                  onChange={(e) =>
                    setTier(e.target.value as "STARTER_1GB" | "PRO_20GB" | "SCALE_100GB")
                  }
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                >
                  <option value="STARTER_1GB">STARTER_1GB (1 GB)</option>
                  <option value="PRO_20GB">PRO_20GB (20 GB)</option>
                  <option value="SCALE_100GB">SCALE_100GB (100 GB)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Visibility
                </label>
                <select
                  value={isPublic ? "public" : "private"}
                  onChange={(e) => setIsPublic(e.target.value === "public")}
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                >
                  <option value="public">Public Read</option>
                  <option value="private">Private (Presigned URLs)</option>
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={creating}
              className="h-10 px-5 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {creating ? "Creating Bucket..." : "Create Bucket"}
            </button>
          </form>
        )}

        {loading ? (
          <div className="rounded-md border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
            {[0, 1].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between">
                <div className="h-4 w-48 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
                <div className="h-4 w-24 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
              </div>
            ))}
          </div>
        ) : buckets.length === 0 ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-lg">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#10B981]">
                NO BUCKETS
              </p>
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                No S3 object storage buckets yet.
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Create a MinIO S3 bucket to store user uploads, media assets, or backups.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Bucket</span>
            </button>
          </div>
        ) : (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden divide-y divide-[var(--border-hairline)]">
            {buckets.map((b) => (
              <div
                key={b.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg-elevated)] transition-colors"
              >
                <Link href={`/storage/${b.id}`} className="flex-1 min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <HardDrive className="w-4 h-4 text-[var(--text-muted)]" />
                    <span className="font-display font-semibold text-sm text-[var(--text-primary)] hover:text-[#10B981] transition-colors">
                      {b.name}
                    </span>
                    <span className="font-mono text-[10px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                      {b.tier}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono text-[10px] px-2 py-0.5 rounded-md border ${
                        b.isPublic
                          ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      {b.isPublic ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                      <span>{b.isPublic ? "PUBLIC" : "PRIVATE"}</span>
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-[var(--text-muted)]">
                    {(b.usedMb || 0).toFixed(2)} MB / {b.sizeMb} MB · {b.endpointUrl}
                  </p>
                </Link>

                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDeleteBucket(b.id, b.name)}
                    aria-label={`Delete ${b.name}`}
                    className="p-2 rounded-md text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <Link
                    href={`/storage/${b.id}`}
                    className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 font-mono text-xs"
                  >
                    <span>Explore</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
