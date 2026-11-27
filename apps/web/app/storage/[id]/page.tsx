"use client";

import { useEffect, useState, use, useCallback } from "react";
import Link from "next/link";
import {
  Upload,
  Copy,
  Check,
  Trash2,
  Eye,
  EyeOff,
  FileText,
  AlertCircle,
} from "lucide-react";
import { api } from "../../../lib/api";
import { ConsoleShell } from "../../../components/console/ConsoleShell";

interface StorageFile {
  key: string;
  size: number;
  lastModified: string;
  url: string;
}

interface StorageBucket {
  id: string;
  name: string;
  tier: string;
  sizeMb: number;
  usedMb: number;
  accessKey: string;
  secretKey: string;
  endpointUrl: string;
  isPublic: boolean;
  createdAt: string;
  files: StorageFile[];
}

export default function BucketExplorer({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const [bucket, setBucket] = useState<StorageBucket | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const [error, setError] = useState("");

  const fetchBucket = useCallback(async () => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get(`/storage/buckets/${resolvedParams.id}`);
      setBucket(res.data);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        localStorage.clear();
        window.location.href = "/login";
        return;
      }
      setError("Failed to load bucket.");
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id]);

  useEffect(() => {
    fetchBucket();
  }, [fetchBucket]);

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const uploadFile = async (file: File) => {
    if (!bucket) return;
    setUploading(true);
    setError("");
    const formData = new FormData();
    formData.append("file", file);
    try {
      await api.post(`/storage/buckets/${bucket.id}/upload`, formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setSelectedFile(null);
      await fetchBucket();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to upload file.");
    } finally {
      setUploading(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) return;
    await uploadFile(selectedFile);
  };

  const handleCopyPresignedUrl = async (fileKey: string, fallbackUrl: string) => {
    if (!bucket) return;
    try {
      const res = await api.get(
        `/storage/buckets/${bucket.id}/files/${encodeURIComponent(fileKey)}/url`,
      );
      copyText(res.data?.url || fallbackUrl, `url-${fileKey}`);
    } catch {
      copyText(fallbackUrl, `url-${fileKey}`);
    }
  };

  const handleDeleteFile = async (fileKey: string) => {
    if (!bucket || !confirm(`Delete '${fileKey}' from bucket?`)) return;
    try {
      await api.delete(
        `/storage/buckets/${bucket.id}/files/${encodeURIComponent(fileKey)}`,
      );
      await fetchBucket();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to delete file.");
    }
  };

  return (
    <ConsoleShell breadcrumb={bucket ? `storage / ${bucket.name}` : "storage"}>
      {loading ? (
        <div className="space-y-4">
          <div className="h-9 w-56 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-48 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        </div>
      ) : !bucket ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 space-y-4">
          <p className="font-mono text-xs text-rose-400">
            {error || "Bucket not found."}
          </p>
          <Link
            href="/storage"
            className="inline-flex h-9 px-4 rounded-md semay-btn-secondary items-center text-xs font-mono"
          >
            &larr; Object Storage
          </Link>
        </div>
      ) : (
        <div className="space-y-8">
          <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
            <div className="space-y-2">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                  {bucket.tier}
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                  {bucket.isPublic ? "PUBLIC" : "PRIVATE"}
                </span>
              </div>
              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{
                  fontSize: "clamp(1.75rem, 3vw, 2.35rem)",
                  letterSpacing: "-0.03em",
                }}
              >
                {bucket.name}
              </h1>
            </div>

            <Link
              href="/storage"
              className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)] shrink-0"
            >
              &larr; All Buckets
            </Link>
          </section>

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* S3 Credentials */}
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                MinIO S3 Credentials
              </h2>
              <button
                type="button"
                onClick={() => setShowSecret(!showSecret)}
                className="inline-flex items-center gap-1.5 font-mono text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                {showSecret ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showSecret ? "Hide Secret" : "Show Secret"}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 font-mono text-xs">
              {[
                { id: "endpoint", label: "ENDPOINT URL", value: bucket.endpointUrl, masked: false },
                { id: "access", label: "ACCESS KEY", value: bucket.accessKey, masked: false },
                {
                  id: "secret",
                  label: "SECRET KEY",
                  value: bucket.secretKey,
                  masked: !showSecret,
                },
              ].map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <span className="text-[10px] text-[var(--text-muted)] block">
                      {item.label}
                    </span>
                    <span className="text-[var(--text-primary)] truncate block">
                      {item.masked ? "••••••••••••••••••••" : item.value}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText(item.value, item.id)}
                    className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
                  >
                    {copiedKey === item.id ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Drag & Drop Uploader */}
          <form
            onSubmit={handleUploadSubmit}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files?.[0];
              if (f) uploadFile(f);
            }}
            className={`rounded-md border border-dashed p-6 flex flex-col sm:flex-row items-center justify-between gap-4 transition-colors ${
              dragActive
                ? "border-[#10B981] bg-[#10B981]/10"
                : "border-[var(--border-strong)] bg-[var(--bg-surface)]"
            }`}
          >
            <div className="space-y-1">
              <p className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Upload Object to {bucket.name}
              </p>
              <p className="font-mono text-xs text-[var(--text-muted)]">
                {selectedFile
                  ? `Selected: ${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)`
                  : "Drag and drop a file here, or choose from disk."}
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <label className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Choose File</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <button
                type="submit"
                disabled={!selectedFile || uploading}
                className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {uploading ? "Uploading..." : "Upload"}
              </button>
            </div>
          </form>

          {/* Objects List */}
          <section className="space-y-3">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Objects ({bucket.files?.length || 0})
            </h2>

            {!bucket.files || bucket.files.length === 0 ? (
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 font-mono text-xs text-[var(--text-muted)]">
                This bucket is empty.
              </div>
            ) : (
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                {bucket.files.map((f) => (
                  <div
                    key={f.key}
                    className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      <span className="truncate text-[var(--text-primary)]">{f.key}</span>
                      <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                        {(f.size / 1024).toFixed(1)} KB
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopyPresignedUrl(f.key, f.url)}
                        className="h-8 px-2.5 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 text-[11px] cursor-pointer"
                      >
                        {copiedKey === `url-${f.key}` ? (
                          <Check className="w-3 h-3 text-[#10B981]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>
                          {copiedKey === `url-${f.key}`
                            ? "Copied"
                            : "Copy Presigned URL"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFile(f.key)}
                        aria-label={`Delete ${f.key}`}
                        className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </ConsoleShell>
  );
}
