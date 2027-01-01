"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, getApiErrorMessage } from "../../lib/api";
import {
  HardDrive,
  Plus,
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
  Server,
  Loader2,
  RefreshCw,
  Search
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
  storageAvailable?: boolean;
  usageSource?: string;
}

type Tier = "STARTER_1GB" | "PRO_20GB" | "SCALE_100GB";

const TIERS: { id: Tier; name: string; size: string; note: string }[] = [
  { id: "STARTER_1GB", name: "Starter", size: "1 GB", note: "For small side projects" },
  { id: "PRO_20GB", name: "Pro", size: "20 GB", note: "For growing apps" },
  { id: "SCALE_100GB", name: "Scale", size: "100 GB", note: "For heavy media" }
];

export default function StorageList() {
  const { canMutate } = useOrgRole();
  const [buckets, setBuckets] = useState<StorageBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [bucketName, setBucketName] = useState("");
  const [tier, setTier] = useState<Tier>("STARTER_1GB");
  const [isPublic, setIsPublic] = useState(false);
  const [creating, setCreating] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [loadError, setLoadError] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<{ name: string; accessKey: string; secretKey: string } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "name" | "usage">("recent");

  const fetchBuckets = async () => {
    const user = localStorage.getItem("user");
    if (!user) {
      window.location.href = "/login";
      return;
    }
    setLoadError("");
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
      setLoadError(
        getApiErrorMessage(err, "Storage buckets could not be loaded."),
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
    if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucketName.trim())) {
      setErrorMsg("Bucket name must be 3–63 lowercase letters, numbers, or hyphens, starting and ending with a letter or number.");
      return;
    }
    setCreating(true);
    setErrorMsg("");
    try {
      const res = await api.post(`/storage/buckets`, {
        name: bucketName.trim().toLowerCase(),
        tier,
        visibility: isPublic ? "public" : "private",
      });
      if (res.data?.secretKey) {
        setCreatedSecret({
          name: res.data.name,
          accessKey: res.data.accessKey,
          secretKey: res.data.secretKey,
        });
        setCopiedSecret(false);
      }
      setBucketName("");
      setShowCreateModal(false);
      await fetchBuckets();
    } catch (err: any) {
      setErrorMsg(getApiErrorMessage(err, "Failed to create storage bucket"));
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteBucket = async (bucketId: string, name: string) => {
    if (deletingId) return;
    if (!confirm(`Permanently delete bucket '${name}' and ALL its files? This cannot be undone.`)) {
      return;
    }
    setDeletingId(bucketId);
    setLoadError("");
    try {
      await api.delete(`/storage/buckets/${bucketId}`);
      setBuckets((prev) => prev.filter((b) => b.id !== bucketId));
    } catch (err: any) {
      setLoadError(getApiErrorMessage(err, "Failed to delete bucket"));
    } finally {
      setDeletingId(null);
    }
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setLoadError(`Could not copy automatically. Copy manually: ${text}`);
    }
  };

  const filteredBuckets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = buckets.filter((b) => !q || b.name.toLowerCase().includes(q));
    return [...rows].sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : sort === "usage"
          ? (b.usedMb || 0) - (a.usedMb || 0)
          : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [buckets, searchQuery, sort]);

  const totalAllocatedGb = (
    buckets.reduce((acc, b) => acc + b.sizeMb, 0) / 1024
  ).toFixed(1);
  const totalUsedMb = buckets.reduce((acc, b) => acc + (b.usedMb || 0), 0).toFixed(2);

  const selectedTier = TIERS.find((t) => t.id === tier) || TIERS[0];
  const canSubmit = !creating && bucketName.trim().length >= 3;

  if (loading) {
    return (
      <PageContainer>
        <div className="space-y-4" aria-label="Loading storage buckets">
          <div className="h-9 w-48 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="grid md:grid-cols-3 gap-4">
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          </div>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Storage"
        description="Folders (buckets) for your files — images, uploads and backups — that your app can read and write. First step: create a bucket, then upload files or connect it to a project."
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

      {loadError && (
        <div role="alert" className="rounded-md border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-400 flex flex-wrap items-center gap-3">
          <span className="break-all">{loadError}</span>
          <button type="button" onClick={() => void fetchBuckets()} className="underline font-medium cursor-pointer min-h-8">
            Retry
          </button>
        </div>
      )}

      {createdSecret && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 space-y-2 text-xs">
          <p className="font-semibold text-amber-300">
            Bucket “{createdSecret.name}” created — save its S3 secret key now.
          </p>
          <p className="text-[var(--text-muted)]">
            Access key <code className="font-mono text-[var(--text-primary)]">{createdSecret.accessKey}</code>.
            Treat this secret like a password: copy it into your app&apos;s env vars now. It stays masked
            in the console and is only revealed explicitly to Owners/Developers on the bucket page.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-[220px] break-all rounded bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[var(--text-primary)]">
              {createdSecret.secretKey}
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(createdSecret.secretKey);
                  setCopiedSecret(true);
                } catch {
                  setLoadError("Could not copy automatically — select the secret key and copy it manually.");
                }
              }}
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] cursor-pointer"
            >
              {copiedSecret ? "Copied" : "Copy secret"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (copiedSecret || confirm("Dismiss without copying? You will need to reveal the secret again from the bucket page (Owners/Developers only).")) {
                  setCreatedSecret(null);
                }
              }}
              className="h-9 px-3 rounded-md text-[var(--text-muted)] cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* 3 Real Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]">
        <StatCard label="Total buckets" value={loadError && buckets.length === 0 ? "—" : buckets.length} />
        <StatCard label="Allocated capacity" value={loadError && buckets.length === 0 ? "—" : `${totalAllocatedGb} GB`} />
        <StatCard label="Data stored (last recorded)" value={loadError && buckets.length === 0 ? "—" : `${totalUsedMb} MB`} />
      </div>
      {buckets.some((b) => b.storageAvailable === false) && (
        <p role="alert" className="text-xs text-amber-400">
          Object storage (MinIO) did not answer just now — usage figures are last recorded values, not live, and uploads/downloads may fail until it is back.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search buckets..." aria-label="Search buckets"
              className="h-10 w-full sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]" />
          </div>
          <label className="sr-only" htmlFor="bucket-sort">Sort buckets</label>
          <select id="bucket-sort" value={sort} onChange={(e) => setSort(e.target.value as "recent" | "name" | "usage")}
            className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
            <option value="recent">Newest first</option>
            <option value="name">Name A–Z</option>
            <option value="usage">Most used</option>
          </select>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-[var(--text-muted)]">{filteredBuckets.length} of {buckets.length}</span>
          <button type="button" onClick={() => void fetchBuckets()}
            className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>
      </div>
      {!canMutate && (
        <p className="text-xs text-[var(--text-muted)]">
          Read-only VIEWER access: you can browse buckets and download via signed URLs, but creating, uploading, or deleting needs an Owner or Developer. Bucket secrets are hidden for your role.
        </p>
      )}

      {/* Buckets List */}
      {buckets.length === 0 && loadError ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <EmptyState
            icon={<HardDrive className="w-5 h-5" />}
            title="Couldn't load buckets"
            description="Use Retry above — do not assume you have no buckets."
          />
        </div>
      ) : buckets.length > 0 && filteredBuckets.length === 0 ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <EmptyState
            icon={<HardDrive className="w-5 h-5" />}
            title="No buckets match"
            description={`No bucket name matches \u201c${searchQuery.trim()}\u201d.`}
            action={
              <button type="button" onClick={() => setSearchQuery("")}
                className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                Clear search
              </button>
            }
          />
        </div>
      ) : buckets.length === 0 ? (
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
            {filteredBuckets.map((b) => {
              const usedPercent = Math.min(100, Math.round(((b.usedMb || 0) / b.sizeMb) * 100));
              return (
                <div
                  key={b.id}
                  className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-[#10B981]/40 rounded-md p-5  transition-all flex flex-col justify-between space-y-5 group"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-md bg-[#10B981]/10 border border-[#10B981]/25 text-[#10B981] flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition-transform">
                          <HardDrive className="w-4 h-4" />
                        </div>
                        <div>
                          <Link
                            href={`/storage/${b.id}`}
                            className="font-semibold text-[var(--text-primary)] text-sm hover:text-[#10B981] transition"
                          >
                            {b.name}
                          </Link>
                          <p className="text-[12px] text-[var(--text-muted)] font-mono">
                            {new Date(b.createdAt).toLocaleDateString()}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full ${
                          b.isPublic
                            ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                            : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                        }`}
                      >
                        {b.isPublic ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        {b.isPublic ? "Public" : "Private"}
                      </span>
                    </div>

                    {/* Progress Bar */}
                    <div className="space-y-1.5 pt-2">
                      <div className="flex justify-between text-[12px] text-[var(--text-muted)]">
                        <span>Usage</span>
                        <span className="font-mono text-[var(--text-primary)] font-semibold">
                          {(b.usedMb || 0).toFixed(1)} MB / {(b.sizeMb / 1024).toFixed(0)} GB
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-[var(--bg-surface)] rounded-full overflow-hidden border border-[var(--border-hairline)]">
                        <div
                          className="h-full bg-[#10B981] rounded-full transition-all"
                          style={{ width: `${usedPercent}%` }}
                        />
                      </div>
                    </div>

                    {/* Endpoint Copy Box */}
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[12px] font-mono text-[var(--text-muted)]">
                      <span className="truncate pr-2">{b.endpointUrl}</span>
                      <button
                        onClick={() => copyText(b.endpointUrl, b.id)}
                        className="p-1 hover:text-[var(--text-primary)] transition"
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
                        type="button"
                        disabled={deletingId === b.id}
                        onClick={() => void handleDeleteBucket(b.id, b.name)}
                        className="min-h-10 min-w-10 inline-flex items-center justify-center rounded-md bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 transition cursor-pointer disabled:opacity-50"
                        title="Delete Bucket"
                        aria-label={`Delete bucket ${b.name}`}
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
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-bucket-title"
            onKeyDown={(e) => {
              if (e.key === "Escape") setShowCreateModal(false);
            }}
          >
            <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-lg border border-white/10 bg-[#0E0E13] shadow-2xl">
              {/* Header */}
              <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#10B981]/25 bg-[#10B981]/10 text-[#10B981]">
                    <HardDrive className="w-5 h-5" />
                  </div>
                  <div>
                    <span className="font-mono text-[12px] uppercase tracking-[0.14em] text-[#10B981]">
                      Object storage
                    </span>
                    <h3
                      id="create-bucket-title"
                      className="mt-1 font-display text-lg font-semibold text-[var(--text-primary)]"
                    >
                      Create S3 Storage Bucket
                    </h3>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      S3-compatible storage for files in your workspace.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-md p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)] cursor-pointer"
                  aria-label="Close create bucket"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateBucket} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
                  {errorMsg && (
                    <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
                      {errorMsg}
                    </div>
                  )}

                  {/* Name */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label
                        htmlFor="bucket-name"
                        className="text-xs font-medium text-[var(--text-primary)]"
                      >
                        Bucket name <span className="text-red-400">*</span>
                      </label>
                      <span className="font-mono text-[12px] text-[var(--text-muted)]">
                        {bucketName.length}/63
                      </span>
                    </div>
                    <input
                      id="bucket-name"
                      type="text"
                      value={bucketName}
                      maxLength={63}
                      onChange={(e) =>
                        setBucketName(
                          e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")
                        )
                      }
                      placeholder="assets-store"
                      autoFocus
                      className="h-10 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 font-mono text-sm text-[var(--text-primary)] transition placeholder:font-sans placeholder:text-[var(--text-muted)] focus:border-[#10B981] focus:outline-none focus:ring-2 focus:ring-[#10B981]/20"
                      required
                      minLength={3}
                    />
                    <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                      <ShieldCheck className="w-3 h-3 text-[#10B981]" />
                      Use 3–63 lowercase letters, numbers and hyphens. Names
                      starting with &quot;semay-&quot; are reserved for platform storage.
                    </p>
                  </div>

                  {/* Tier */}
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--text-primary)]">
                        Storage plan
                      </span>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        Allocation counts against your plan storage quota
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {TIERS.map((t) => {
                        const active = tier === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setTier(t.id)}
                            aria-pressed={active}
                            className={`relative rounded-md border p-3 text-left transition cursor-pointer ${
                              active
                                ? "border-[#10B981] bg-[#10B981]/15 ring-1 ring-[#10B981]/40"
                                : "border-[var(--border-hairline)] bg-[#15151B] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-[var(--text-primary)]">
                                {t.name}
                              </span>
                              {active && (
                                <Check className="h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                              )}
                            </div>
                            <p className="mt-0.5 font-mono text-sm font-semibold text-[var(--text-primary)]">
                              {t.size}
                            </p>
                            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                              Counts against plan quota
                            </p>
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">
                      {selectedTier.note}
                    </p>
                  </div>

                  {/* Access policy */}
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[var(--text-primary)]">
                      Access policy
                    </span>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {[
                        {
                          value: false,
                          label: "Private (recommended)",
                          desc: "Signed URL access only — files are not publicly reachable",
                          icon: Lock
                        },
                        {
                          value: true,
                          label: "Public",
                          desc: "Anyone with a file URL can download it, no auth",
                          icon: Globe
                        }
                      ].map((opt) => {
                        const active = isPublic === opt.value;
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => setIsPublic(opt.value)}
                            aria-pressed={active}
                            className={`flex items-start gap-2.5 rounded-md border p-3 text-left transition cursor-pointer ${
                              active
                                ? "border-[#10B981] bg-[#10B981]/15 ring-1 ring-[#10B981]/40"
                                : "border-[var(--border-hairline)] bg-[#15151B] hover:border-[var(--border-strong)]"
                            }`}
                          >
                            <Icon
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                active ? "text-[#10B981]" : "text-[var(--text-muted)]"
                              }`}
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-[var(--text-primary)]">
                                {opt.label}
                              </p>
                              <p className="text-[12px] text-[var(--text-muted)]">
                                {opt.desc}
                              </p>
                            </div>
                            {active && (
                              <Check className="ml-auto mt-0.5 h-3.5 w-3.5 shrink-0 text-[#10B981]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Footer */}
                <div className="flex shrink-0 flex-col gap-3 border-t border-[var(--border-hairline)] bg-[#0B0B0F] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Visibility is set at creation and cannot be changed later — create a new bucket to switch.
                  </p>
                  <p className="font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                    {selectedTier.name} · {selectedTier.size} ·{" "}
                    {isPublic ? "Public — anyone with a URL can download" : "Private S3"}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(false)}
                      className="semay-btn-secondary h-9 cursor-pointer rounded-md px-4 text-xs font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!canSubmit}
                      className="semay-btn-primary inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md px-5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {creating ? "Provisioning..." : "Provision Bucket"}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}
    </PageContainer>
  );
}
