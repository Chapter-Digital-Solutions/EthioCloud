"use client";

import { useEffect, useState, useCallback, use } from "react";
import Link from "next/link";
import { api } from "../../../lib/api";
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
  Download
} from "lucide-react";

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
  secretKey?: string;
  endpointUrl: string;
  isPublic: boolean;
  createdAt: string;
  files: StorageFile[];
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

  const fetchBucket = useCallback(async () => {
    const user = localStorage.getItem("user");
    if (!user) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get(`/storage/buckets/${resolvedParams.id}`);
      setBucket(res.data);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      console.error("Failed to load bucket", err);
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id]);

  useEffect(() => {
    fetchBucket();
  }, [fetchBucket]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !bucket) return;
    setUploading(true);
    const formData = new FormData();
    formData.append("file", selectedFile);

    try {
      await api.post(`/storage/buckets/${bucket.id}/upload`, formData, {
        headers: {
          "Content-Type": "multipart/form-data",
        },
      });
      setSelectedFile(null);
      await fetchBucket();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to upload file");
    } finally {
      setUploading(false);
    }
  };

  const handleDeleteFile = async (fileKey: string) => {
    if (!bucket || !confirm(`Delete '${fileKey}' from bucket?`)) return;
    try {
      await api.delete(`/storage/buckets/${bucket.id}/files/${encodeURIComponent(fileKey)}`);
      await fetchBucket();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to delete file");
    }
  };

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleOpenFile = async (fileKey: string, fallbackUrl: string) => {
    if (bucket?.isPublic) {
      window.open(fallbackUrl, "_blank");
      return;
    }
    try {
      const res = await api.get(
        `/storage/buckets/${bucket?.id}/files/${encodeURIComponent(fileKey)}/url`
      );
      window.open(res.data?.url || fallbackUrl, "_blank");
    } catch {
      window.open(fallbackUrl, "_blank");
    }
  };

  const handleCopyFileUrl = async (fileKey: string, fallbackUrl: string) => {
    if (bucket?.isPublic) {
      copyText(fallbackUrl, fileKey);
      return;
    }
    try {
      const res = await api.get(
        `/storage/buckets/${bucket?.id}/files/${encodeURIComponent(fileKey)}/url`
      );
      copyText(res.data?.url || fallbackUrl, fileKey);
    } catch {
      copyText(fallbackUrl, fileKey);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-[var(--text-muted)] tracking-wider">
          Loading bucket explorer...
        </p>
      </div>
    );
  }

  if (!bucket) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <p className="text-base font-bold mb-4">Bucket not found</p>
        <Link href="/storage" className="bg-blue-600 text-white px-4 py-2 rounded-md text-xs font-semibold">
          Back to Storage
        </Link>
      </div>
    );
  }

  const usedPercent = Math.min(100, Math.round(((bucket.usedMb || 0) / bucket.sizeMb) * 100));

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Navigation & Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/storage"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white transition"
              title="Back to Buckets"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-white tracking-tight">{bucket.name}</h1>
                <span className="bg-blue-600/10 border border-blue-500/20 text-[#10B981] text-[10px] font-bold px-2.5 py-0.5 rounded-full uppercase">
                  {bucket.tier.replace("_", " ")}
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    bucket.isPublic
                      ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"
                      : "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                  }`}
                >
                  {bucket.isPublic ? <Globe className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                  {bucket.isPublic ? "Public Access" : "Private S3"}
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1 font-mono">
                Endpoint: {bucket.endpointUrl}
              </p>
            </div>
          </div>

          <button
            onClick={fetchBucket}
            className="flex items-center gap-2 px-3 py-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:text-white text-xs font-semibold transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        {/* 2 Column Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: File Explorer (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            {/* Upload Box */}
            {canMutate && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5  space-y-4">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Upload className="w-4 h-4 text-[#10B981]" />
                  Upload New Object
                </h3>

                <form onSubmit={handleUpload} className="flex flex-col sm:flex-row items-center gap-3">
                  <input
                    type="file"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    className="w-full text-xs text-[var(--text-muted)] file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-blue-600/20 file:text-[#10B981] hover:file:bg-blue-600/30 cursor-pointer"
                  />
                  <button
                    type="submit"
                    disabled={uploading || !selectedFile}
                    className="w-full sm:w-auto flex-shrink-0 flex items-center justify-center gap-2 px-5 py-2.5 rounded-md semay-btn-primary disabled:opacity-50 text-white font-semibold text-xs transition shadow-lg shadow-blue-600/30 cursor-pointer"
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
                  <h3 className="text-sm font-bold text-white">Objects in Bucket</h3>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {bucket.files?.length || 0} files stored
                  </p>
                </div>
                <span className="text-xs font-mono text-emerald-400 font-bold">
                  {(bucket.usedMb || 0).toFixed(2)} MB total
                </span>
              </div>

              {!bucket.files || bucket.files.length === 0 ? (
                <div className="text-center py-12 text-[var(--text-muted)] text-xs">
                  <FileText className="w-10 h-10 text-slate-600 mx-auto mb-2" />
                  <p className="font-semibold text-[var(--text-primary)]">No objects uploaded yet.</p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1">Upload files above to store them in MinIO S3.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border-hairline)] text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                        <th className="pb-3 pl-2">Object Name</th>
                        <th className="pb-3">Size</th>
                        <th className="pb-3">Modified</th>
                        <th className="pb-3 pr-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-hairline)]/60">
                      {bucket.files.map((file) => {
                        const isImg = file.key.match(/\.(jpg|jpeg|png|gif|svg|webp)$/i);
                        return (
                          <tr key={file.key} className="hover:bg-[var(--bg-elevated)]/30 transition group">
                            <td className="py-3 pl-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-7 h-7 rounded-lg bg-blue-600/10 border border-blue-500/20 text-[#10B981] flex items-center justify-center flex-shrink-0">
                                  {isImg ? (
                                    <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <FileText className="w-3.5 h-3.5" />
                                  )}
                                </div>
                                <span className="font-semibold text-white group-hover:text-[#10B981] transition truncate max-w-[220px]">
                                  {file.key}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 font-mono text-[var(--text-muted)]">{formatBytes(file.size)}</td>
                            <td className="py-3 text-[var(--text-muted)] text-[11px]">
                              {file.lastModified ? new Date(file.lastModified).toLocaleString() : "Recently"}
                            </td>
                            <td className="py-3 pr-2 text-right">
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => handleCopyFileUrl(file.key, file.url)}
                                  className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:text-white transition"
                                  title={bucket.isPublic ? "Copy Public URL" : "Copy 1-Hour Presigned URL"}
                                >
                                  {copiedKey === file.key ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                <button
                                  onClick={() => handleOpenFile(file.key, file.url)}
                                  className="p-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)] text-[#10B981] transition"
                                  title="Open / Download"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                                {canMutate && (
                                  <button
                                    onClick={() => handleDeleteFile(file.key)}
                                    className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition"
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
                </div>
              )}
            </div>
          </div>

          {/* Right Column: S3 Credentials & Storage Quota (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            {/* Storage Quota Card */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5  space-y-3">
              <h3 className="text-sm font-bold text-white">Capacity & Utilization</h3>
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs text-[var(--text-muted)]">
                  <span>Quota Used</span>
                  <span className="font-mono text-white font-bold">{usedPercent}%</span>
                </div>
                <div className="w-full h-2 bg-[var(--bg-surface)] rounded-full overflow-hidden border border-[var(--border-hairline)]">
                  <div
                    className="h-full bg-gradient-to-r from-blue-500 to-emerald-400 rounded-full transition-all"
                    style={{ width: `${Math.max(4, usedPercent)}%` }}
                  />
                </div>
                <p className="text-[11px] text-[var(--text-muted)] mt-1">
                  {(bucket.usedMb || 0).toFixed(2)} MB of {(bucket.sizeMb / 1024).toFixed(0)} GB allocated
                </p>
              </div>
            </div>

            {/* S3 API Connection Secrets Card */}
            {canMutate && (
              <div className="bg-[var(--bg-surface)] border border-[#10B981]/30 rounded-md p-5  space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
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
                <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                  Use these credentials in your Next.js, Node.js, Python, or Go applications with standard AWS S3 SDKs (<code className="text-[var(--text-primary)]">forcePathStyle: true</code>):
                </p>

                <div className="space-y-2.5 text-xs font-mono">
                  <div>
                    <p className="text-[10px] text-[var(--text-muted)] uppercase font-bold">S3_ENDPOINT</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[11px] mt-0.5">
                      <span className="truncate mr-2">{bucket.endpointUrl}</span>
                      <button onClick={() => copyText(bucket.endpointUrl, "ep")}>
                        {copiedKey === "ep" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-[10px] text-[var(--text-muted)] uppercase font-bold">S3_BUCKET</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[11px] mt-0.5">
                      <span className="truncate mr-2">{bucket.name}</span>
                      <button onClick={() => copyText(bucket.name, "bk")}>
                        {copiedKey === "bk" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className="text-[10px] text-[var(--text-muted)] uppercase font-bold">S3_ACCESS_KEY</p>
                    <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[11px] mt-0.5">
                      <span className="truncate mr-2">{bucket.accessKey}</span>
                      <button onClick={() => copyText(bucket.accessKey, "ak")}>
                        {copiedKey === "ak" ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3 text-[var(--text-muted)]" />}
                      </button>
                    </div>
                  </div>

                  {bucket.secretKey && (
                    <div>
                      <p className="text-[10px] text-[var(--text-muted)] uppercase font-bold">S3_SECRET_KEY</p>
                      <div className="flex items-center justify-between p-2 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] text-[11px] mt-0.5">
                        <span className="truncate mr-2">
                          {showSecret ? bucket.secretKey : "••••••••••••••••••••••••"}
                        </span>
                        <button onClick={() => copyText(bucket.secretKey!, "sk")}>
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
    </div>
  );
}
