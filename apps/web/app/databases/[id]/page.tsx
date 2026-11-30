"use client";

import { useEffect, useState, use } from "react";
import axios from "axios";
import Link from "next/link";
import {
  ArrowLeft,
  Database,
  Link as LinkIcon,
  Copy,
  Check,
  Eye,
  EyeOff,
  Server,
  Layers,
  X
} from "lucide-react";

interface DatabaseInstance {
  id: string;
  name: string;
  type: string;
  status: string;
  host: string;
  port: number;
  dbName: string;
  username: string;
  password: string;
  connectionString: string;
  createdAt: string;
  backups?: Array<{
    id: string;
    storageKey: string;
    sizeMb: number;
    createdAt: string;
  }>;
}

interface Project {
  id: string;
  name: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function DatabaseConsole({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const [db, setDb] = useState<DatabaseInstance | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);
  
  // Attach Modal State
  const [showAttachModal, setShowAttachModal] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [attachMessage, setAttachMessage] = useState("");
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringBackupId, setRestoringBackupId] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState("");

  useEffect(() => {
    const fetchData = async () => {
      const token = localStorage.getItem("token");
      if (!token) {
        window.location.href = "/login";
        return;
      }
      try {
        const [dbRes, projRes] = await Promise.all([
          axios.get(`${API_URL}/databases/${resolvedParams.id}`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
          axios.get(`${API_URL}/projects`, {
            headers: { Authorization: `Bearer ${token}` },
          }),
        ]);
        setDb(dbRes.data);
        if (Array.isArray(projRes.data)) {
          setProjects(projRes.data);
          if (projRes.data.length > 0) {
            setSelectedProjectId(projRes.data[0].id);
          }
        }
      } catch (err) {
        console.error("Failed to load database details", err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [resolvedParams.id]);

  const copyConnectionString = () => {
    if (!db) return;
    navigator.clipboard.writeText(db.connectionString);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleAttachProject = async () => {
    if (!selectedProjectId || !db) return;
    setAttaching(true);
    setAttachMessage("");
    const token = localStorage.getItem("token");
    try {
      const res = await axios.post(
        `${API_URL}/databases/${db.id}/attach`,
        { projectId: selectedProjectId },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setAttachMessage(`✅ ${res.data.message}`);
      setTimeout(() => {
        setShowAttachModal(false);
        setAttachMessage("");
      }, 2000);
    } catch (err: any) {
      setAttachMessage(`⚠️ ${err.response?.data?.message || "Failed to attach database"}`);
    } finally {
      setAttaching(false);
    }
  };

  const handleCreateBackup = async () => {
    if (!db) return;
    setCreatingBackup(true);
    setBackupMessage("");
    const token = localStorage.getItem("token");
    try {
      const res = await axios.post(
        `${API_URL}/databases/${db.id}/backup`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setDb({ ...db, backups: [res.data, ...(db.backups || [])] });
      setBackupMessage("Backup created and uploaded to MinIO.");
    } catch (err: any) {
      setBackupMessage(err.response?.data?.message || "Failed to create backup.");
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreBackup = async (backupId: string) => {
    if (!db) return;
    if (!window.confirm("Restore this backup? Current database contents may be overwritten.")) {
      return;
    }
    setRestoringBackupId(backupId);
    setBackupMessage("");
    const token = localStorage.getItem("token");
    try {
      await axios.post(
        `${API_URL}/databases/${db.id}/backups/${backupId}/restore`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setBackupMessage("Database restored successfully from backup.");
    } catch (err: any) {
      setBackupMessage(err.response?.data?.message || "Failed to restore backup.");
    } finally {
      setRestoringBackupId(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-white">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-[var(--text-muted)] tracking-wider">
          Loading database details...
        </p>
      </div>
    );
  }

  if (!db) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <p className="text-base font-semibold mb-4">Database instance not found</p>
        <Link href="/databases" className="bg-blue-600 text-white px-5 py-2.5 rounded-md text-xs font-bold">
          Back to Databases
        </Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-5xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/databases"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white transition"
              title="Back to Databases"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-white tracking-tight">{db.name}</h1>
                <span className="bg-blue-600/10 border border-blue-500/20 text-[#10B981] text-[10px] uppercase font-bold px-2.5 py-0.5 rounded-full">
                  {db.type}
                </span>
                <span className={`w-2 h-2 rounded-full ${db.status === "ACTIVE" ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
              </div>
              <p className="text-xs text-[var(--text-muted)] mt-1">Managed Cloud Database Cluster</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/databases"
              className="px-4 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs transition"
            >
              All Databases
            </Link>
            <button
              onClick={() => setShowAttachModal(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-md semay-btn-primary font-semibold text-xs shadow-lg shadow-blue-600/30 transition cursor-pointer"
            >
              <LinkIcon className="w-3.5 h-3.5" />
              <span>Attach to Project</span>
            </button>
          </div>
        </div>

        {/* Credentials Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          
          {/* Connection String Box */}
          <div className="md:col-span-3 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-6  space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider">
                DATABASE_URL Connection URI
              </span>
              <button
                onClick={copyConnectionString}
                className="flex items-center gap-1.5 semay-btn-primary font-bold text-xs px-3 py-1.5 rounded-md shadow-md shadow-blue-600/20 transition cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? "Copied URI!" : "Copy URI"}</span>
              </button>
            </div>
            <div className="bg-[var(--bg-canvas)] p-4 rounded-md font-mono text-xs text-blue-300 border border-[var(--border-hairline)]/90 break-all select-all shadow-inner">
              {db.connectionString}
            </div>
          </div>

          {/* Individual Parameters */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5 ">
            <p className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Host</p>
            <p className="text-sm font-mono font-bold text-white mt-1.5 truncate">{db.host}</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5 ">
            <p className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Port</p>
            <p className="text-sm font-mono font-bold text-white mt-1.5">{db.port}</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5 ">
            <p className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Database Name</p>
            <p className="text-sm font-mono font-bold text-white mt-1.5 truncate">{db.dbName}</p>
          </div>

          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5 ">
            <p className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Username</p>
            <p className="text-sm font-mono font-bold text-white mt-1.5 truncate">{db.username}</p>
          </div>

          <div className="md:col-span-2 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-5  flex justify-between items-center">
            <div>
              <p className="text-[10px] font-semibold text-[var(--text-muted)] uppercase tracking-wider">Password</p>
              <p className="text-sm font-mono font-bold text-white mt-1.5">
                {showPassword ? db.password : "••••••••••••••••••••••••"}
              </p>
            </div>
            <button
              onClick={() => setShowPassword(!showPassword)}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#10B981] hover:text-blue-300 transition cursor-pointer"
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              <span>{showPassword ? "Hide" : "Show"}</span>
            </button>
          </div>

        </div>

        {/* Backups & Restore */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Backups & Restore</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Create point-in-time snapshots stored in MinIO or restore an existing backup.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateBackup}
              disabled={creatingBackup}
              className="px-4 py-2 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
            >
              {creatingBackup ? "Creating backup..." : "Create backup"}
            </button>
          </div>

          {backupMessage && (
            <p className="text-xs px-3 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
              {backupMessage}
            </p>
          )}

          {db.backups && db.backups.length > 0 ? (
            <div className="divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md bg-[var(--bg-canvas)]">
              {db.backups.map((b) => (
                <div key={b.id} className="px-4 py-3 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-xs font-mono text-[var(--text-primary)] truncate">{b.storageKey}</p>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {b.sizeMb} MB · {new Date(b.createdAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRestoreBackup(b.id)}
                    disabled={restoringBackupId === b.id}
                    className="px-3 py-1.5 rounded-md semay-btn-secondary text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                  >
                    {restoringBackupId === b.id ? "Restoring..." : "Restore"}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">No backups created yet.</p>
          )}
        </div>

      </div>

      {/* Attach Modal */}
      {showAttachModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex justify-center items-center p-4 z-50">
          <div className="bg-[var(--bg-elevated)] border border-[var(--border-hairline)] rounded-3xl p-6 max-w-md w-full  space-y-5 relative">
            <button
              onClick={() => setShowAttachModal(false)}
              className="absolute top-5 right-5 text-[var(--text-muted)] hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div>
              <h3 className="font-bold text-white text-base">Attach Database to Project</h3>
              <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                Inject <code className="text-[#10B981] font-mono">DATABASE_URL</code> directly into your project&apos;s Environment Variables.
              </p>
            </div>

            {attachMessage && (
              <p className="text-xs font-semibold p-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)]">
                {attachMessage}
              </p>
            )}

            {projects.length > 0 ? (
              <div>
                <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2">
                  Select Target Project
                </label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="w-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] rounded-md px-4 py-3 text-[var(--text-primary)] text-xs font-semibold focus:outline-none focus:border-blue-500"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="text-xs text-[var(--text-muted)]">You don&apos;t have any projects yet. Create a project first!</p>
            )}

            <div className="flex justify-end gap-3 pt-3 border-t border-[var(--border-hairline)]">
              <button
                onClick={() => setShowAttachModal(false)}
                className="px-4 py-2 rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)] font-semibold text-xs hover:bg-[var(--bg-elevated)] transition"
              >
                Cancel
              </button>
              <button
                onClick={handleAttachProject}
                disabled={attaching || projects.length === 0}
                className="px-5 py-2 rounded-md semay-btn-primary font-bold text-xs disabled:opacity-50 transition shadow-lg shadow-blue-600/30"
              >
                {attaching ? "Attaching..." : "Confirm Attach"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
