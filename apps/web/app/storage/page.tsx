"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import Link from "next/link";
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

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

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
      const res = await axios.get(`${API_URL}/storage/buckets`, {
        withCredentials: true,
      });
      if (Array.isArray(res.data)) {
        setBuckets(res.data);
      }
    } catch (err: any) {
      console.error("Failed to fetch storage buckets", err);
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
    const user = localStorage.getItem("user");
    try {
      await axios.post(
        `${API_URL}/storage/buckets`,
        {
          name: bucketName.trim().toLowerCase(),
          tier,
          visibility: isPublic ? "public" : "private",
        },
        { withCredentials: true }
      );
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
    const user = localStorage.getItem("user");
    try {
      await axios.delete(`${API_URL}/storage/buckets/${bucketId}`, {
        withCredentials: true,
      });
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
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-white">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-[var(--text-muted)] tracking-wider">
          Loading cloud storage buckets...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Top Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white transition"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
                  <HardDrive className="w-6 h-6 text-[#10B981]" />
                  Cloud Object Storage
                </h1>
                <span className="bg-blue-600/10 border border-blue-500/20 text-[#10B981] text-[10px] font-bold px-2 py-0.5 rounded-full uppercase">
                  S3 API Compatible
                </span>
                <span className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  MinIO Cluster Online
                </span>
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Store, serve, and distribute static assets, user uploads, datasets, and backups across Ethiopian edge zones.
              </p>
            </div>
          </div>

          {canMutate && (
            <div className="flex items-center gap-3">
              <button
                onClick={() => setShowCreateModal(true)}
                className="flex items-center gap-2 semay-btn-primary font-semibold text-xs px-4 py-2.5 rounded-md shadow-lg shadow-blue-600/30 transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Storage Bucket</span>
              </button>
            </div>
          )}
        </div>

        {/* 4 Stat Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-4 ">
            <p className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">Total Buckets</p>
            <p className="text-2xl font-black text-white mt-1">{buckets.length}</p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Active storage namespaces</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-4 ">
            <p className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">Allocated Capacity</p>
            <p className="text-2xl font-black text-[#10B981] mt-1">{totalAllocatedGb} GB</p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Total provisioned volume</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-4 ">
            <p className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">Data Stored</p>
            <p className="text-2xl font-black text-emerald-400 mt-1">{totalUsedMb} MB</p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Live customer object files</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-4 ">
            <p className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">Primary Region</p>
            <p className="text-2xl font-black text-amber-400 mt-1">Addis Ababa 🇪🇹</p>
            <p className="text-[11px] text-[var(--text-muted)] mt-1">Node ET-ADD-1 (0ms Latency)</p>
          </div>
        </div>

        {/* Buckets List */}
        {buckets.length === 0 ? (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-12 text-center space-y-4 ">
            <div className="w-14 h-14 rounded-md bg-blue-600/10 border border-blue-500/20 text-[#10B981] flex items-center justify-center mx-auto">
              <HardDrive className="w-7 h-7" />
            </div>
            <div className="max-w-md mx-auto">
              <h3 className="text-base font-bold text-white">No storage buckets created yet</h3>
              <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                Create your first S3-compatible bucket to start uploading images, media assets, documents, and production data.
              </p>
            </div>
            <button
              onClick={() => setShowCreateModal(true)}
              className="inline-flex items-center gap-2 semay-btn-primary font-semibold text-xs px-5 py-2.5 rounded-md shadow-lg shadow-blue-600/30 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create First Bucket</span>
            </button>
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
                            className="font-bold text-white text-sm hover:text-[#10B981] transition"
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
                      className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-md bg-blue-600/15 hover:bg-blue-600/30 border border-[#10B981]/30 text-[#10B981] hover:text-blue-300 font-semibold text-xs transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Manage Files</span>
                    </Link>

                    <button
                      onClick={() => handleDeleteBucket(b.id, b.name)}
                      className="p-2 rounded-md bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 transition"
                      title="Delete Bucket"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Create Bucket Modal */}
        {showCreateModal && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md w-full max-w-lg p-6  relative">
              <button
                onClick={() => setShowCreateModal(false)}
                className="absolute top-4 right-4 text-[var(--text-muted)] hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3 mb-4">
                <div className="w-9 h-9 rounded-md bg-blue-600/20 border border-[#10B981]/30 text-[#10B981] flex items-center justify-center">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Create S3 Storage Bucket</h3>
                  <p className="text-xs text-[var(--text-muted)]">Deploy high-availability object storage in Addis Ababa</p>
                </div>
              </div>

              {errorMsg && (
                <div className="mb-4 p-3 rounded-md bg-red-500/10 border border-red-500/30 text-red-400 text-xs">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleCreateBucket} className="space-y-4 text-xs">
                <div>
                  <label className="block text-[var(--text-primary)] font-semibold mb-1">
                    Bucket Name <span className="text-red-400">*</span>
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
                  <label className="block text-[var(--text-primary)] font-semibold mb-1.5">Storage Plan Tier</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setTier("STARTER_1GB")}
                      className={`p-3 rounded-md border text-left transition ${
                        tier === "STARTER_1GB"
                          ? "bg-blue-600/20 border-blue-500 text-white"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-bold text-xs text-white">Starter</p>
                      <p className="text-[11px] text-[#10B981] font-semibold">1 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">Free forever</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTier("PRO_20GB")}
                      className={`p-3 rounded-md border text-left transition ${
                        tier === "PRO_20GB"
                          ? "bg-blue-600/20 border-blue-500 text-white"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-bold text-xs text-white">Pro</p>
                      <p className="text-[11px] text-emerald-400 font-semibold">20 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">500 ETB / mo</p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setTier("SCALE_100GB")}
                      className={`p-3 rounded-md border text-left transition ${
                        tier === "SCALE_100GB"
                          ? "bg-blue-600/20 border-blue-500 text-white"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-bold text-xs text-white">Scale</p>
                      <p className="text-[11px] text-[#10B981] font-semibold">100 GB</p>
                      <p className="text-[10px] text-[var(--text-muted)]">2,000 ETB / mo</p>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[var(--text-primary)] font-semibold mb-1.5">Access Policy</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setIsPublic(true)}
                      className={`p-2.5 rounded-md border flex items-center gap-2 transition ${
                        isPublic
                          ? "bg-emerald-500/20 border-emerald-500 text-white"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <div className="text-left">
                        <p className="font-bold text-xs text-white">Public CDN</p>
                        <p className="text-[10px] text-[var(--text-muted)]">Fast direct downloads</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsPublic(false)}
                      className={`p-2.5 rounded-md border flex items-center gap-2 transition ${
                        !isPublic
                          ? "bg-blue-600/20 border-blue-500 text-white"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      <Lock className="w-4 h-4 text-[#10B981]" />
                      <div className="text-left">
                        <p className="font-bold text-xs text-white">Private S3</p>
                        <p className="text-[10px] text-[var(--text-muted)]">Signed URL access only</p>
                      </div>
                    </button>
                  </div>
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowCreateModal(false)}
                    className="px-4 py-2 rounded-md bg-[var(--bg-elevated)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creating || !bucketName}
                    className="px-5 py-2 rounded-md semay-btn-primary disabled:opacity-50 text-white font-semibold transition shadow-lg shadow-blue-600/30"
                  >
                    {creating ? "Provisioning..." : "Provision Bucket"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
