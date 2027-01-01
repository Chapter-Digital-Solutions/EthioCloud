"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "../../lib/api";
import {
  HardDrive,
  Plus,
  ArrowLeft,
  ExternalLink,
  Copy,
  Check,
  Trash2,
  Lock,
  Globe,
  FolderOpen,
  X,
  ShieldCheck,
  Zap,
  Server
} from "lucide-react";
import { useOrgRole } from "../../hooks/useOrgRole";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { StatCard } from "../../components/console/StatCard";
import { EmptyState } from "../../components/console/EmptyState";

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
  const { canMutate } = useOrgRole();
  const [buckets, setBuckets] = useState<StorageBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [bucketName, setBucketName] = useState("");
  const [tier, setTier] = useState<"STARTER_1GB" | "PRO_20GB" | "SCALE_100GB">("STARTER_1GB");
  const [isPublic, setIsPublic] = useState(true);
  const [creating, setCreating] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");

  const fetchBuckets = async () => {
    const user = localStorage.getItem("user");
    if (!user) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get(`/storage/buckets`);
      if (Array.isArray(res.data)) {
        setBuckets(res.data);
      }
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      setErrorMsg(
        err?.response?.data?.message ||
          "Failed to load storage buckets. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBuckets();
  }, []);

  const handleCreateBucket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bucketName) return;
    setCreating(true);
    setErrorMsg("");
    try {
      await api.post(`/storage/buckets`, {
        name: bucketName.trim().toLowerCase(),
        tier,
        visibility: isPublic ? "public" : "private",
      });
      setBucketName("");
      setShowCreateModal(false);
      await fetchBuckets();
    } catch (err: any) {
      setErrorMsg(err.response?.data?.message || "Failed to create storage bucket");
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteBucket = async (bucketId: string, name: string) => {
    if (!confirm(`Are you sure you want to permanently delete bucket '${name}' and all its files?`)) {
      return;
    }
    try {
      await api.delete(`/storage/buckets/${bucketId}`);
      setBuckets((prev) => prev.filter((b) => b.id !== bucketId));
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to delete bucket");
    }
  };

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const totalAllocatedGb = (
    buckets.reduce((acc, b) => acc + b.sizeMb, 0) / 1024
  ).toFixed(1);
  const totalUsedMb = buckets.reduce((acc, b) => acc + (b.usedMb || 0), 0).toFixed(2);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-[var(--text-muted)] tracking-wider">
          Loading cloud storage buckets...
        </p>
      </div>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Storage"
        description="S3-compatible MinIO buckets for static assets, uploads, and database backups."
        action={
          canMutate ? (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create bucket</span>
            </button>
          ) : undefined
        }
      />

      {errorMsg && !showCreateModal && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
          {errorMsg}
        </div>
      )}

      {/* 3 Real Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
        <StatCard label="Total buckets" value={buckets.length} />
        <StatCard label="Allocated capacity" value={`${totalAllocatedGb} GB`} />
        <StatCard label="Data stored" value={`${totalUsedMb} MB`} />
      </div>

      {/* Buckets List */}
      {buckets.length === 0 ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <EmptyState
            icon={<HardDrive className="w-5 h-5" />}
            title="No storage buckets yet"
            description="Create your first S3-compatible bucket to store images, assets, documents, and backups."
            action={
              canMutate ? (
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create bucket</span>
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {buckets.map((b) => {
              const usedPercent = Math.min(100, Math.round(((b.usedMb || 0) / b.sizeMb) * 100));
              return (
                <div
                  key={b.id}
                  className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-blue-500/40 rounded-md p-5  transition-all flex flex-col justify-between space-y-5 group"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-md bg-blue-600/10 border border-blue-500/20 text-[#10B981] flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
                          <HardDrive className="w-4 h-4" />
                        </div>
                        <div>
                          <Link
                            href={`/storage/${b.id}`}
                            className="font-semibold text-[var(--text-primary)] text-sm hover:text-[#0EA5E9] transition"
                          >
                            {b.name}
                          </Link>
                          <p className="text-[10px] text-[var(--text-muted)] font-mono">
                            {new Date(b.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          b.isPublic
                            ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        }`}
                      >
                        {b.isPublic ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        {b.isPublic ? "Public CDN" : "Private"}
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1.5 pt-2">
                      <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                        <span>Usage</span>
                        <span className="font-mono text-white font-semibold">
                          {(b.usedMb || 0).toFixed(1)} MB / {(b.sizeMb / 1024).toFixed(0)} GB
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[var(--bg-surface)] rounded-full overflow-hidden border border-[var(--border-hairline)]">
                        <div
                          className="h-full bg-gradient-to-r from-blue-500 to-emerald-400 rounded-full transition-all"
                          style={{ width: `${Math.max(3, usedPercent)}%` }}
                        />
                      </div>
                    </div>

                    {/* Endpoint Copy Box */}
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[11px] font-mono text-[var(--text-muted)]">
                      <span className="truncate pr-2">{b.endpointUrl}</span>
                      <button
                        onClick={() => copyText(b.endpointUrl, b.id)}
                        className="p-1 hover:text-white transition"
                        title="Copy endpoint"
                      >
                        {copiedKey === b.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
                    <Link
                      href={`/storage/${b.id}`}
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md semay-btn-secondary font-semibold text-xs transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Manage Files</span>
                    </Link>

                    {canMutate && (
                      <button
                        onClick={() => handleDeleteBucket(b.id, b.name)}
                        className="p-2 rounded-md bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 transition"
                        title="Delete Bucket"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Create Bucket Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-lg rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-2xl">
              <div className="mb-5 flex items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
                    <HardDrive className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-[#0EA5E9]">
                      Object storage
                    </span>
                    <h3 className="mt-1 font-display text-lg font-semibold text-[var(--text-primary)]">
                      Create S3 Storage Bucket
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      Provision S3-compatible object storage for your workspace
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label="Close create bucket"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {errorMsg && (
                <div className="mb-4 p-3 rounded-md bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleCreateBucket} className="space-y-5 text-xs">
                <div>
                  <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Bucket name <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={bucketName}
                    onChange={(e) => setBucketName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                    placeholder="e.g. assets-store, media-uploads"
                    className="w-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-md px-3.5 py-2.5 text-white font-mono focus:outline-none focus:border-blue-500 transition"
                    required
                  />
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    Lowercase letters, numbers, and hyphens only (e.g. my-app-assets)
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Storage plan tier
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setTier("STARTER_1GB")}
                      className={`p-3 rounded-md border text-left transition cursor-pointer ${
                        tier === "STARTER_1GB"
                          ? "bg-[#0EA5E9]/10 border-[#0EA5E9] text-[var(--text-primary)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-semibold text-xs text-[var(--text-primary)]">Starter</p>
                      <p className="text-[11px] text-[var(--text-muted)] font-medium">1 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">Free forever</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTier("PRO_20GB")}
                      className={`p-3 rounded-md border text-left transition cursor-pointer ${
                        tier === "PRO_20GB"
                          ? "bg-[#0EA5E9]/10 border-[#0EA5E9] text-[var(--text-primary)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-semibold text-xs text-[var(--text-primary)]">Pro</p>
                      <p className="text-[11px] text-[var(--text-muted)] font-medium">20 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">Starter+ quota</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTier("SCALE_100GB")}
                      className={`p-3 rounded-md border text-left transition cursor-pointer ${
                        tier === "SCALE_100GB"
                          ? "bg-[#0EA5E9]/10 border-[#0EA5E9] text-[var(--text-primary)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-semibold text-xs text-[var(--text-primary)]">Scale</p>
                      <p className="text-[11px] text-[var(--text-muted)] font-medium">100 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">Pro quota</p>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Access policy
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsPublic(true)}
                      className={`p-2.5 rounded-md border flex items-center gap-2 transition cursor-pointer ${
                        isPublic
                          ? "bg-[#0EA5E9]/10 border-[#0EA5E9] text-[var(--text-primary)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      <Globe className="w-4 h-4 text-[var(--text-muted)]" />
                      <div className="text-left">
                        <p className="font-semibold text-xs text-[var(--text-primary)]">Public CDN</p>
                        <p className="text-[10px] text-[var(--text-muted)]">Fast direct downloads</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsPublic(false)}
                      className={`p-2.5 rounded-md border flex items-center gap-2 transition cursor-pointer ${
                        !isPublic
                          ? "bg-[#0EA5E9]/10 border-[#0EA5E9] text-[var(--text-primary)]"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      <Lock className="w-4 h-4 text-[var(--text-muted)]" />
                      <div className="text-left">
                        <p className="font-semibold text-xs text-[var(--text-primary)]">Private S3</p>
                        <p className="text-[10px] text-[var(--text-muted)]">Signed URL access only</p>
                      </div>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="cursor-pointer rounded-md border border-[var(--border-hairline)] px-4 py-2 text-xs font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creating || !bucketName}
                    className="semay-btn-primary cursor-pointer rounded-md px-5 py-2 text-xs font-semibold transition disabled:opacity-50"
                  >
                    {creating ? "Provisioning..." : "Provision Bucket"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
    </PageContainer>
  );
}
