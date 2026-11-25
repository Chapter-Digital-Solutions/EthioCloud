"use client";

import { useEffect, useState, use } from "react";
import axios from "axios";
import Link from "next/link";
import {
  ArrowLeft,
  RotateCw,
  History,
  GitBranch,
  GitCommit,
  ExternalLink,
  Shield,
  Layers,
  Clock,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Terminal,
  Webhook,
  Trash2,
  Plus,
  Key,
  Eye,
  EyeOff
} from "lucide-react";

interface Deployment {
  id: string;
  status: string;
  commitHash: string | null;
  commitMessage: string | null;
  branch: string | null;
  url: string | null;
  buildLogs: string | null;
  duration: number | null;
  createdAt: string;
}

interface EnvVar {
  id: string;
  key: string;
  value?: string;
  isSecret?: boolean;
}

interface Project {
  id: string;
  name: string;
  framework: string;
  status: string;
  repositoryUrl: string | null;
  createdAt: string;
  deployments: Deployment[];
  envVars: EnvVar[];
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function ProjectDashboard({ params }: { params: Promise<{ id: string }> }) {
  const resolvedParams = use(params);
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [redeploying, setRedeploying] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [newEnvKey, setNewEnvKey] = useState("");
  const [newEnvVal, setNewEnvVal] = useState("");
  const [savingEnv, setSavingEnv] = useState(false);
  const [showEnvValues, setShowEnvValues] = useState<Record<string, boolean>>({});
  const [deletingProject, setDeletingProject] = useState(false);

  const webhookUrl = `${API_URL}/github/webhook`;

  const fetchProject = async () => {
    const token = localStorage.getItem("token");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await axios.get(`${API_URL}/projects/${resolvedParams.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      setProject(res.data);
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to load project details");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchProject();
    const interval = setInterval(fetchProject, 3000);
    return () => clearInterval(interval);
  }, [resolvedParams.id]);

  const handleRedeploy = async () => {
    if (!project || redeploying) return;
    const token = localStorage.getItem("token");
    setRedeploying(true);
    try {
      await axios.post(
        `${API_URL}/deployments/project/${project.id}`,
        {
          branch: project.deployments?.[0]?.branch || "main",
          commitMessage: "Manual Redeploy from Dashboard",
        },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      await fetchProject();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to trigger deployment");
    } finally {
      setRedeploying(false);
    }
  };

  const handleRollback = async (deploymentId: string) => {
    if (rollingBackId) return;
    const token = localStorage.getItem("token");
    setRollingBackId(deploymentId);
    try {
      await axios.post(
        `${API_URL}/deployments/${deploymentId}/rollback`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      await fetchProject();
    } catch (err: any) {
      alert(err.response?.data?.message || "Rollback failed");
    } finally {
      setRollingBackId(null);
    }
  };

  const handleCopyWebhook = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  const handleAddEnvVar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvKey.trim() || !newEnvVal.trim() || !project) return;
    setSavingEnv(true);
    const token = localStorage.getItem("token") || localStorage.getItem("access_token");
    try {
      await axios.post(
        `${API_URL}/projects/${project.id}/env`,
        { key: newEnvKey.trim(), value: newEnvVal.trim(), isSecret: true },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      setNewEnvKey("");
      setNewEnvVal("");
      await fetchProject();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to save environment variable");
    } finally {
      setSavingEnv(false);
    }
  };

  const handleDeleteEnvVar = async (key: string) => {
    if (!project || !confirm(`Remove environment variable '${key}'?`)) return;
    const token = localStorage.getItem("token") || localStorage.getItem("access_token");
    try {
      await axios.delete(`${API_URL}/projects/${project.id}/env/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      await fetchProject();
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to remove environment variable");
    }
  };

  const handleDeleteProject = async () => {
    if (!project) return;
    const confirmName = prompt(
      `⚠️ Are you sure you want to permanently delete project '${project.name}'?\nType "${project.name}" to confirm:`
    );
    if (confirmName !== project.name) {
      if (confirmName !== null) alert("Project name did not match. Deletion cancelled.");
      return;
    }
    setDeletingProject(true);
    const token = localStorage.getItem("token") || localStorage.getItem("access_token");
    try {
      await axios.delete(`${API_URL}/projects/${project.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      window.location.href = "/dashboard";
    } catch (err: any) {
      alert(err.response?.data?.message || "Failed to delete project");
      setDeletingProject(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#070c18] text-white">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-slate-400 tracking-wider">
          Loading project...
        </p>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#070c18] text-slate-300">
        <AlertCircle className="w-12 h-12 text-amber-400 mb-3" />
        <p className="text-base font-semibold mb-4">{error || "Project not found"}</p>
        <Link
          href="/dashboard"
          className="bg-blue-600 hover:bg-blue-500 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition shadow-lg shadow-blue-600/30"
        >
          Back to Dashboard
        </Link>
      </div>
    );
  }

  const latestDeployment = project.deployments?.[0];

  return (
    <div className="min-h-screen bg-[#070c18] text-slate-100 py-8 px-4 sm:px-6 lg:px-8 font-sans antialiased">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* Navigation Breadcrumb & Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-800/80">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-white tracking-tight">{project.name}</h1>
                <span className="bg-blue-600/10 border border-blue-500/20 text-blue-400 text-[10px] uppercase font-bold px-2.5 py-0.5 rounded-full">
                  {project.framework}
                </span>
                <span className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] uppercase font-bold px-2 py-0.5 rounded-full">
                  {project.status}
                </span>
              </div>
              {latestDeployment?.url && (
                <a
                  href={latestDeployment.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-blue-400 hover:text-blue-300 font-semibold mt-1 inline-flex items-center gap-1.5 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {latestDeployment.url}
                </a>
              )}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3">
            {latestDeployment?.url && (
              <a
                href={latestDeployment.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs shadow-lg shadow-emerald-600/30 transition cursor-pointer"
              >
                <span>Open Live App</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              onClick={handleRedeploy}
              disabled={redeploying || latestDeployment?.status === "BUILDING"}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold text-xs shadow-lg shadow-blue-600/30 transition cursor-pointer"
            >
              <RotateCw className={`w-3.5 h-3.5 ${redeploying ? "animate-spin" : ""}`} />
              <span>{redeploying ? "Deploying..." : "Redeploy"}</span>
            </button>
            <Link
              href="/dashboard"
              className="px-4 py-2 rounded-xl border border-slate-800 bg-slate-900/60 hover:bg-slate-800/60 text-slate-300 text-xs font-semibold transition"
            >
              Console
            </Link>
            <button
              onClick={handleDeleteProject}
              disabled={deletingProject}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-400 text-xs font-semibold transition cursor-pointer"
              title="Delete Project"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{deletingProject ? "Deleting..." : "Delete"}</span>
            </button>
          </div>
        </div>

        {/* Main Grid: 2 Columns */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          
          {/* Left Column: Latest Status & Build Logs */}
          <div className="lg:col-span-8 space-y-6">
            
            {/* Latest Deployment Summary Card */}
            <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white tracking-tight flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  Latest Deployment Overview
                </h2>
                {latestDeployment && (
                  <span className="text-[11px] text-slate-400 font-mono">
                    {new Date(latestDeployment.createdAt).toLocaleTimeString()}
                  </span>
                )}
              </div>

              {latestDeployment ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800/80">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Status</p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span className={`w-2 h-2 rounded-full ${
                        latestDeployment.status === "READY" ? "bg-emerald-400 animate-pulse" :
                        latestDeployment.status === "BUILDING" ? "bg-blue-400 animate-ping" :
                        "bg-amber-400"
                      }`} />
                      <span className="text-xs font-bold text-white uppercase">{latestDeployment.status}</span>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800/80">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Branch & Commit</p>
                    <p className="text-xs font-bold text-white mt-1.5 font-mono flex items-center gap-1 truncate">
                      <GitBranch className="w-3.5 h-3.5 text-blue-400" />
                      {latestDeployment.branch || "main"} · {latestDeployment.commitHash || "HEAD"}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1 truncate">
                      {latestDeployment.commitMessage || "No commit message"}
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-800/80">
                    <p className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">Build Duration</p>
                    <p className="text-xs font-bold text-white mt-1.5 flex items-center gap-1.5 font-mono">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {latestDeployment.duration ? `${latestDeployment.duration} seconds` : "In progress..."}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-400">No deployments yet.</p>
              )}
            </div>

            {/* Build Logs Terminal Console */}
            <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-bold text-white tracking-tight">Real-Time Build & Deploy Logs</h3>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-[11px] font-mono text-slate-400">Live stream</span>
                </div>
              </div>

              <div className="bg-[#050811] border border-slate-800/90 rounded-xl p-4 font-mono text-xs text-slate-300 h-80 overflow-y-auto whitespace-pre-wrap leading-relaxed shadow-inner">
                {latestDeployment?.buildLogs || "[INFO] Awaiting build pipeline initialization..."}
              </div>
            </div>

            {/* Deployment History Table with Rollback */}
            <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-purple-400" />
                  <h3 className="text-sm font-bold text-white tracking-tight">Deployment History</h3>
                </div>
                <span className="text-xs text-slate-400">{project.deployments.length} deployments</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
                      <th className="pb-2.5">Commit</th>
                      <th className="pb-2.5">Branch</th>
                      <th className="pb-2.5">Status</th>
                      <th className="pb-2.5">Date</th>
                      <th className="pb-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {project.deployments.map((dep, idx) => (
                      <tr key={dep.id} className="hover:bg-slate-800/30 transition">
                        <td className="py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-blue-400 font-semibold">{dep.commitHash || "head"}</span>
                            <span className="text-slate-300 truncate max-w-[180px]">{dep.commitMessage}</span>
                            {idx === 0 && (
                              <span className="text-[9px] bg-blue-600/20 text-blue-400 border border-blue-500/30 px-1.5 py-0.5 rounded font-bold uppercase">
                                Current
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 font-mono text-slate-400">{dep.branch || "main"}</td>
                        <td className="py-3">
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            dep.status === "READY" ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30" :
                            dep.status === "BUILDING" ? "bg-blue-500/15 text-blue-400 border border-blue-500/30" :
                            "bg-amber-500/15 text-amber-400 border border-amber-500/30"
                          }`}>
                            {dep.status}
                          </span>
                        </td>
                        <td className="py-3 text-slate-400 text-[11px]">
                          {new Date(dep.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 text-right">
                          {idx !== 0 && (
                            <button
                              onClick={() => handleRollback(dep.id)}
                              disabled={rollingBackId === dep.id}
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-purple-600/30 border border-slate-700 text-purple-300 text-[11px] font-semibold transition"
                            >
                              {rollingBackId === dep.id ? "Rolling back..." : "Rollback"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

          </div>

          {/* Right Column: GitHub Webhook Setup & Env Vars */}
          <div className="lg:col-span-4 space-y-6">
            
            {/* Automatic Git Push Webhook Card */}
            <div className="bg-[#0b1325] border border-blue-500/30 rounded-2xl p-5 shadow-xl space-y-3 relative overflow-hidden">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <Webhook className="w-4 h-4 text-blue-400" />
                <span>GitHub CI/CD Webhook</span>
              </div>
              <p className="text-xs text-slate-400 leading-relaxed">
                Enable instant auto-deployments whenever you run <code className="text-blue-300">git push</code> by adding this webhook to your repository:
              </p>

              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-[#050811] border border-slate-800 text-[11px] font-mono text-slate-300">
                <span className="truncate flex-1">{webhookUrl}</span>
                <button
                  onClick={handleCopyWebhook}
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition"
                  title="Copy Webhook URL"
                >
                  {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="text-[11px] text-slate-400 space-y-1 pt-1">
                <p>1. Go to your GitHub repo → <strong>Settings</strong> → <strong>Webhooks</strong></p>
                <p>2. Set Content type to <strong>application/json</strong></p>
                <p>3. Select <strong>Just the push event</strong></p>
              </div>
            </div>

            {/* Repository Info Card */}
            <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-3">
              <h3 className="font-bold text-white text-sm">Linked Repository</h3>
              {project.repositoryUrl ? (
                <div className="flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                  <div className="truncate mr-2">
                    <p className="text-xs font-bold text-white truncate">{project.name}</p>
                    <p className="text-[11px] text-slate-400 truncate">{project.repositoryUrl}</p>
                  </div>
                  <a
                    href={project.repositoryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-blue-400 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              ) : (
                <p className="text-xs text-slate-500">No Git repository linked.</p>
              )}
            </div>

            {/* Environment Variables Card */}
            <div className="bg-[#0b1325] border border-slate-800/80 rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Key className="w-4 h-4 text-purple-400" />
                  <h3 className="font-bold text-white text-sm">Environment Variables</h3>
                </div>
                <span className="text-xs text-slate-400 font-mono bg-slate-900/80 px-2 py-0.5 rounded-md border border-slate-800">
                  {project.envVars?.length || 0}
                </span>
              </div>

              {/* Add Env Var Form */}
              <form onSubmit={handleAddEnvVar} className="space-y-2 pt-1 border-t border-slate-800/60">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newEnvKey}
                    onChange={(e) => setNewEnvKey(e.target.value)}
                    placeholder="KEY (e.g. API_SECRET)"
                    className="flex-1 bg-[#050811] border border-slate-800 text-xs text-white placeholder-slate-500 rounded-lg px-2.5 py-1.5 font-mono focus:outline-none focus:border-blue-500"
                  />
                  <input
                    type="text"
                    value={newEnvVal}
                    onChange={(e) => setNewEnvVal(e.target.value)}
                    placeholder="VALUE"
                    className="flex-1 bg-[#050811] border border-slate-800 text-xs text-white placeholder-slate-500 rounded-lg px-2.5 py-1.5 font-mono focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={savingEnv || !newEnvKey.trim() || !newEnvVal.trim()}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-semibold text-xs transition flex items-center gap-1 shadow-sm"
                    title="Add Variable"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{savingEnv ? "..." : "Add"}</span>
                  </button>
                </div>
              </form>

              {/* Existing Env Vars List */}
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {project.envVars && project.envVars.length > 0 ? (
                  project.envVars.map((v) => {
                    const isShown = showEnvValues[v.key];
                    return (
                      <div
                        key={v.id || v.key}
                        className="flex justify-between items-center p-2.5 rounded-xl bg-slate-900/60 border border-slate-800/80 group"
                      >
                        <div className="truncate mr-2 flex-1">
                          <p className="font-mono text-xs text-blue-400 font-semibold truncate">{v.key}</p>
                          <p className="font-mono text-[11px] text-slate-400 truncate">
                            {isShown ? v.value || "••••••••" : "••••••••"}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {v.value && (
                            <button
                              type="button"
                              onClick={() =>
                                setShowEnvValues((prev) => ({ ...prev, [v.key]: !prev[v.key] }))
                              }
                              className="p-1 rounded-md hover:bg-slate-800 text-slate-400 hover:text-white transition"
                              title={isShown ? "Hide Value" : "Show Value"}
                            >
                              {isShown ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteEnvVar(v.key)}
                            className="p-1 rounded-md hover:bg-red-500/20 text-slate-500 hover:text-red-400 transition"
                            title="Delete Variable"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="text-xs text-slate-500 py-1">No environment variables configured.</p>
                )}
              </div>
            </div>

          </div>

        </div>

      </div>
    </div>
  );
}
