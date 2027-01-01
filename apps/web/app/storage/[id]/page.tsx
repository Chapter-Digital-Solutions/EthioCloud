"use client";

import { useEffect, useMemo, useState, useCallback, use } from "react";
import Link from "next/link";
import { api, getApiErrorMessage } from "../../../lib/api";
import { useOrgRole } from "../../../hooks/useOrgRole";
import {
  ArrowLeft,
  HardDrive,
  Upload,
  Copy,
  Check,
  Trash2,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Key,
  Eye,
  EyeOff,
  Globe,
  Lock,
  RefreshCw,
  Download,
  Search
} from "lucide-react";
import { PageContainer } from "../../../components/console/PageContainer";

interface StorageFile {
  key: string;
  size: number;
  lastModified: string;
  // Direct unsigned URL only for public buckets; private files get a
  // presigned URL on demand, so the API sends null here.
  url: string | null;
}

interface StorageBucket {
  id: string;
  name: string;
  tier: string;
  sizeMb: number;
  usedMb: number;
  accessKey: string;
  secretKey?: string;
  endpointUrl: string;
  isPublic: boolean;
  createdAt: string;
  files: StorageFile[];
  // false when MinIO could not list objects: files/usedMb are not live.
  filesAvailable?: boolean;
  usageLive?: boolean;
}

export default function BucketExplorer({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const { canMutate } = useOrgRole();
  const [bucket, setBucket] = useState<StorageBucket | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionMsg, setActionMsg] = useState("");
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [fileSearch, setFileSearch] = useState("");
  const [fileSort, setFileSort] = useState<"recent" | "name" | "size">("recent");
  const [visibleFiles, setVisibleFiles] = useState(25);
  const [dragOver, setDragOver] = useState(false);
  const [deletingBucket, setDeletingBucket] = useState(false);

  const fetchBucket = useCallback(async () => {
    const user = localStorage.getItem("user");
    if (!user) {
      window.location.href = "/login";
      return;
    }
    setLoadError("");
    try {
      const res = await api.get(`/storage/buckets/${resolvedParams.id}`);
      setBucket(res.data);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      setLoadError(getApiErrorMessage(err, "Bucket could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id]);

  useEffect(() => {
    fetchBucket();
  }, [fetchBucket]);

  const uploadFiles = async (files: File[]) => {
    if (!bucket || uploading || files.length === 0) return;
    const tooBig = files.filter((f) => f.size > 100 * 1024 * 1024);
    const accepted = files.filter((f) => f.size <= 100 * 1024 * 1024);
    if (accepted.length === 0) {
      setActionError("Every selected file is larger than the 100 MB upload limit.");
      return;
    }
    setUploading(true);
    setActionError("");
    setActionMsg("");
    const failures: string[] = tooBig.map((f) => `${f.name} (over 100 MB)`);
    let uploaded = 0;
    for (const file of accepted) {
      const formData = new FormData();
      formData.append("file", file);
      try {
        await api.post(`/storage/buckets/${bucket.id}/upload`, formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        uploaded += 1;
      } catch (err: any) {
        failures.push(`${file.name} (${getApiErrorMessage(err, "upload failed")})`);
      }
    }
    if (uploaded > 0) {
      setActionMsg(`Uploaded ${uploaded} file${uploaded === 1 ? "" : "s"} to ${bucket.name}.`);
    }
    if (failures.length > 0) {
      setActionError(`Could not upload: ${failures.join("; ")}`);
    }
    setSelectedFile(null);
    const input = document.getElementById("bucket-file-input") as HTMLInputElement | null;
    if (input) input.value = "";
    await fetchBucket();
    setUploading(false);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFile) await uploadFiles([selectedFile]);
  };

  const handleDeleteBucket = async () => {
    if (!bucket || deletingBucket) return;
    const typed = prompt(
      `Permanently delete bucket '${bucket.name}' and ALL its files? Type "${bucket.name}" to confirm:`,
    );
    if (typed === null) return;
    if (typed !== bucket.name) {
      setActionError(`Bucket not deleted — you typed "${typed}", not "${bucket.name}".`);
      return;
    }
    setDeletingBucket(true);
    try {
      await api.delete(`/storage/buckets/${bucket.id}`);
      window.location.href = "/storage";
    } catch (err: any) {
      setActionError(getApiErrorMessage(err, "Failed to delete bucket"));
      setDeletingBucket(false);
    }
  };

  const handleDeleteFile = async (fileKey: string) => {
    if (!bucket || deletingKey) return;
    if (!confirm(`Delete '${fileKey}' from bucket '${bucket.name}'? This cannot be undone.`)) return;
    setDeletingKey(fileKey);
    setActionError("");
    setActionMsg("");
    try {
      await api.delete(`/storage/buckets/${bucket.id}/files/${encodeURIComponent(fileKey)}`);
      setActionMsg(`Deleted ${fileKey}.`);
      await fetchBucket();
    } catch (err: any) {
      setActionError(getApiErrorMessage(err, "Failed to delete file"));
    } finally {
      setDeletingKey(null);
    }
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      setActionError(`Could not copy automatically. Copy manually: ${text}`);
    }
  };

  const handleOpenFile = async (fileKey: string, fallbackUrl: string | null) => {
    if (bucket?.isPublic && fallbackUrl) {
      window.open(fallbackUrl, "_blank", "noopener,noreferrer");
      return;
    }
    if (busyKey) return;
    setBusyKey(fileKey);
    setActionError("");
    try {
      const res = await api.get(
        `/storage/buckets/${bucket?.id}/files/${encodeURIComponent(fileKey)}/url`
      );
      if (!res.data?.url) throw new Error("No signed URL returned.");
      window.open(res.data.url, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setActionError(
        getApiErrorMessage(err, "Could not get a signed download URL for this private file."),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyFileUrl = async (fileKey: string, fallbackUrl: string | null) => {
    if (bucket?.isPublic && fallbackUrl) {
      await copyText(fallbackUrl, fileKey);
      return;
    }
    if (busyKey) return;
    setBusyKey(fileKey);
    setActionError("");
    try {
      const res = await api.get(
        `/storage/buckets/${bucket?.id}/files/${encodeURIComponent(fileKey)}/url`
      );
      if (!res.data?.url) throw new Error("No signed URL returned.");
      await copyText(res.data.url, fileKey);
      setActionMsg("Copied a signed URL (expires in about 1 hour).");
    } catch (err: any) {
      setActionError(
        getApiErrorMessage(err, "Could not get a signed URL for this private file — nothing was copied."),
      );
    } finally {
      setBusyKey(null);
    }
  };

  const visibleFileRows = useMemo(() => {
    const files = bucket?.files ?? [];
    const q = fileSearch.trim().toLowerCase();
    const rows = files.filter((f) => !q || f.key.toLowerCase().includes(q));
    return [...rows].sort((a, b) =>
      fileSort === "name"
        ? a.key.localeCompare(b.key)
        : fileSort === "size"
          ? b.size - a.size
          : new Date(b.lastModified || 0).getTime() - new Date(a.lastModified || 0).getTime(),
    );
  }, [bucket, fileSearch, fileSort]);

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  if (loading) {
    return (
      <PageContainer>
        <div className="space-y-4" aria-label="Loading bucket">
          <div className="h-9 w-56 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-48 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        </div>
      </PageContainer>
    );
  }

  if (!bucket) {
    return (
      <PageContainer>
      <div className="flex flex-col justify-center items-center gap-3 text-[var(--text-primary)] px-4 py-16 text-center">
        <p className="text-base font-bold">
          {loadError ? "Couldn't load this bucket" : "Bucket not found"}
        </p>
        {loadError && (
          <p role="alert" className="max-w-md text-xs text-red-400">{loadError}</p>
        )}
        <div className="flex items-center gap-2">
          {loadError && (
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void fetchBucket();
              }}
              className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          )}
          <Link href="/storage" className="inline-flex h-10 items-center px-4 rounded-md semay-btn-secondary text-xs font-semibold">
            Back to Storage
          </Link>
        </div>
      </div>
      </PageContainer>
    );
  }

  const usedPercent = Math.min(100, Math.round(((bucket.usedMb || 0) / bucket.sizeMb) * 100));

  return (
    <PageContainer>
      <div className="space-y-6">
        {/* Navigation & Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/storage"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition"
              title="Back to all buckets"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight">{bucket.name}</h1>
                <span className="bg-[#10B981]/10 border border-[#10B981]/25 text-[#10B981] text-[12px] font-bold px-2.5 py-0.5 rounded-full uppercase">
                  {bucket.tier.replace("_", " ")}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[12px] font-bold px-2 py-0.5 rounded-full ${
                    bucket.isPublic
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                  }`}
                >
                  {bucket.isPublic ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  {bucket.isPublic ? "Anyone can read" : "Private"}
                </span>
              </div>
              <p className="text-sm text-[var(--text-muted)] mt-1">Files in this bucket. First step: upload a file, or copy the address below into your app.</p>
              <p className="text-xs text-[var(--text-muted)] mt-1 font-mono">
                Address (endpoint): {bucket.endpointUrl}
              </p>
            </div>
          </div>

          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchBucket()}
              className="flex items-center gap-2 min-h-10 px-3 py-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-xs font-semibold transition cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
            {canMutate && (
              <button
                type="button"
                disabled={deletingBucket}
                onClick={() => void handleDeleteBucket()}
                className="flex items-center gap-2 min-h-10 px-3 py-2 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingBucket ? "Deleting..." : "Delete bucket"}</span>
              </button>
            )}
          </span>
        </div>

        {actionError && (
          <div role="alert" className="rounded-md border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-400 break-all">
            {actionError}
          </div>
        )}
        {actionMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
            {actionMsg}
          </div>
        )}

        {/* 2 Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: File Explorer (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Upload Box */}
            {canMutate && (
              <div
                className={`bg-[var(--bg-surface)] border rounded-md p-5 space-y-4 ${dragOver ? "border-[#10B981] bg-[#10B981]/5" : "border-[var(--border-hairline)]"}`}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  void uploadFiles(Array.from(e.dataTransfer.files));
                }}
              >
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#10B981]" />
                  Upload objects
                </h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Drag &amp; drop files here, or pick one below. Max 100 MB per file; uploads run one at a time and each result is reported.
                </p>

                <form onSubmit={handleUpload} className="flex flex-col sm:flex-row items-center gap-3">
                  <input
                    id="bucket-file-input"
                    type="file"
                    aria-label="Choose a file to upload (max 100 MB)"
                    multiple
                    onChange={(e) => { const files = Array.from(e.target.files || []); if (files.length > 1) void uploadFiles(files); else setSelectedFile(files[0] || null); }}
                    className="w-full text-xs text-[var(--text-muted)] file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-[#10B981]/15 file:text-[#10B981] hover:file:bg-[#10B981]/25 cursor-pointer"
                  />
                  <button
                    type="submit"
                    disabled={uploading || !selectedFile}
                    className="w-full sm:w-auto flex-shrink-0 flex items-center justify-center gap-2 px-5 py-2.5 rounded-md semay-btn-primary disabled:opacity-50 text-[var(--text-primary)] font-semibold text-xs transition cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? "Uploading..." : "Upload File"}</span>
                  </button>
                </form>
              </div>
            )}

            {/* Objects Table */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5  space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Objects in Bucket</h3>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {visibleFileRows.length} of {bucket.files?.length || 0} files shown
                  </p>
                </div>
                <span className="text-xs font-mono text-emerald-400 font-bold">
                  {(bucket.usedMb || 0).toFixed(2)} MB total
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input type="text" value={fileSearch} onChange={(e) => setFileSearch(e.target.value)}
                    placeholder="Search objects..." aria-label="Search objects"
                    className="h-10 w-full sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]" />
                </div>
                <label className="sr-only" htmlFor="file-sort">Sort objects</label>
                <select id="file-sort" value={fileSort} onChange={(e) => setFileSort(e.target.value as "recent" | "name" | "size")}
                  className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
                  <option value="recent">Newest first</option>
                  <option value="name">Name A–Z</option>
                  <option value="size">Largest first</option>
                </select>
              </div>

              {!bucket.files || bucket.files.length === 0 ? (
                <div className="text-center py-12 text-[var(--text-muted)] text-xs">
                  <FileText className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                  <p className="font-semibold text-[var(--text-primary)]">No objects listed.</p>
                  {bucket.filesAvailable === false ? (
                    <p role="alert" className="text-[12px] text-amber-400 mt-1">
                      Object storage (MinIO) is unreachable right now, so this list and the usage figure are not live — the bucket may not be empty. Use Refresh to re-check.
                    </p>
                  ) : (
                    <p className="text-[12px] text-[var(--text-muted)] mt-1">
                      {canMutate ? "Upload files above (max 100 MB each) to store them in MinIO S3." : "Files uploaded by workspace members will appear here."}
                    </p>
                  )}
                </div>
              ) : visibleFileRows.length === 0 ? (
                <div className="text-center py-8 text-[var(--text-muted)] text-xs space-y-3">
                  <p>No objects match \u201c{fileSearch.trim()}\u201d.</p>
                  <button type="button" onClick={() => setFileSearch("")}
                    className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                    Clear search
                  </button>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[12px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                        <th className="pb-3 pl-2">Object Name</th>
                        <th className="pb-3">Size</th>
                        <th className="pb-3">Modified</th>
                        <th className="pb-3 pr-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]/60">
                      {visibleFileRows.slice(0, visibleFiles).map((file) => {
                        const isImg = file.key.match(/\.(jpg|jpeg|png|gif|svg|webp)$/i);
                        return (
                          <tr key={file.key} className="hover:bg-[var(--bg-elevated)]/30 transition group">
                            <td className="py-3 pl-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-lg bg-[#10B981]/10 border border-[#10B981]/25 text-[#10B981] flex items-center justify-center flex-shrink-0">
                                  {isImg ? (
                                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <FileText className="w-3.5 h-3.5" />
                                  )}
                                </div>
                                <span className="font-semibold text-[var(--text-primary)] group-hover:text-[#10B981] transition truncate max-w-[220px]">
                                  {file.key}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 font-mono text-[var(--text-muted)]">{formatBytes(file.size)}</td>
                            <td className="py-3 text-[var(--text-muted)] text-[12px]">
                              {file.lastModified ? new Date(file.lastModified).toLocaleString() : "—"}
                            </td>
                            <td className="py-3 pr-2 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  disabled={busyKey === file.key}
                                  aria-label={`Copy URL for ${file.key}`}
                                  onClick={() => void handleCopyFileUrl(file.key, file.url)}
                                  className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg bg-[var(--bg-elevated)] text-[var(--text-primary)] transition cursor-pointer disabled:opacity-50"
                                  title={bucket.isPublic ? "Copy Public URL" : "Copy 1-Hour Presigned URL"}
                                >
                                  {copiedKey === file.key ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === file.key}
                                  aria-label={`Open or download ${file.key}`}
                                  onClick={() => void handleOpenFile(file.key, file.url)}
                                  className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg bg-[var(--bg-elevated)] text-[#10B981] transition cursor-pointer disabled:opacity-50"
                                  title="Open / Download"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                                {canMutate && (
                                  <button
                                    type="button"
                                    disabled={deletingKey === file.key}
                                    aria-label={`Delete ${file.key}`}
                                    onClick={() => void handleDeleteFile(file.key)}
                                    className="min-h-9 min-w-9 inline-flex items-center justify-center rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition cursor-pointer disabled:opacity-50"
                                    title="Delete File"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {visibleFileRows.length > visibleFiles && (
                    <div className="py-3 text-center">
                      <button type="button" onClick={() => setVisibleFiles((c) => c + 25)}
                        className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                        Show more ({visibleFileRows.length - visibleFiles} remaining)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: S3 Credentials & Storage Quota (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            {/* Storage Quota Card */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5  space-y-3">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Capacity & Utilization</h3>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-[var(--text-muted)]">
                  <span>Quota Used</span>
                  <span className="font-mono text-[var(--text-primary)] font-bold">{usedPercent}%</span>
                </div>
                <div className="w-full h-2 bg-[var(--bg-surface)] rounded-full overflow-hidden border border-[var(--border-hairline)]">
                  <div
                    className="h-full bg-[#10B981] rounded-full transition-all"
                    style={{ width: `${usedPercent}%` }}
                  />
                </div>
                <p className="text-[12px] text-[var(--text-muted)] mt-1">
                  {(bucket.usedMb || 0).toFixed(2)} MB of {(bucket.sizeMb / 1024).toFixed(0)} GB allocated
                </p>
              </div>
            </div>

            {!canMutate && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5 space-y-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">S3 API Credentials</h3>
                <p className="text-xs text-[var(--text-muted)]">
                  Hidden for read-only VIEWER role. Endpoint: <span className="font-mono text-[var(--text-primary)]">{bucket.endpointUrl}</span>
                </p>
              </div>
            )}
            {/* S3 API Connection Secrets Card */}
            {canMutate && (
              <div className="bg-[var(--bg-surface)] border border-[#10B981]/30 rounded-md p-5  space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <Key className="w-4 h-4 text-[#10B981]" />
                    S3 API Credentials
                  </h3>
                  {bucket.secretKey && (
                    <button
                      onClick={() => setShowSecret(!showSecret)}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      title={showSecret ? "Hide Secrets" : "Reveal Secrets"}
                    >
                      {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  )}
                </div>
                <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
                  Use these credentials with standard AWS S3 SDKs (<code className="text-[var(--text-primary)]">forcePathStyle: true</code>). The secret stays masked until you reveal it; copying copies the real value.
                </p>

                <div className="space-y-2.5 text-xs font-mono">
                  <div>
                    <p className="text-[12px] text-[var(--text-muted)] uppercase font-bold">S3_ENDPOINT</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[12px] mt-0.5">
                      <span className="truncate mr-2">{bucket.endpointUrl}</span>
                      <button type="button" aria-label="Copy S3 endpoint" className="min-h-9 min-w-9 inline-flex items-center justify-center cursor-pointer" onClick={() => void copyText(bucket.endpointUrl, "ep")}>
                        {copiedKey === "ep" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-[12px] text-[var(--text-muted)] uppercase font-bold">S3_BUCKET</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[12px] mt-0.5">
                      <span className="truncate mr-2">{bucket.name}</span>
                      <button type="button" aria-label="Copy bucket name" className="min-h-9 min-w-9 inline-flex items-center justify-center cursor-pointer" onClick={() => void copyText(bucket.name, "bk")}>
                        {copiedKey === "bk" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-[12px] text-[var(--text-muted)] uppercase font-bold">S3_ACCESS_KEY</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[12px] mt-0.5">
                      <span className="truncate mr-2">{bucket.accessKey}</span>
                      <button type="button" aria-label="Copy S3 access key" className="min-h-9 min-w-9 inline-flex items-center justify-center cursor-pointer" onClick={() => void copyText(bucket.accessKey, "ak")}>
                        {copiedKey === "ak" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  {bucket.secretKey && (
                    <div>
                      <p className="text-[12px] text-[var(--text-muted)] uppercase font-bold">S3_SECRET_KEY</p>
                      <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[12px] mt-0.5">
                        <span className="truncate mr-2">
                          {showSecret ? bucket.secretKey : "••••••••••••••••••••••••"}
                        </span>
                        <button type="button" aria-label="Copy S3 secret key (copies the real secret even while masked)" title="Copies the real secret, even while masked" className="min-h-9 min-w-9 inline-flex items-center justify-center cursor-pointer" onClick={() => void copyText(bucket.secretKey!, "sk")}>
                          {copiedKey === "sk" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
