"use client";

import { useEffect, useState, use, useCallback } from "react";
import Link from "next/link";
import { io } from "socket.io-client";
import {
  RotateCw,
  History,
  GitBranch,
  ExternalLink,
  Copy,
  Check,
  Terminal,
  Trash2,
  Plus,
  Eye,
  EyeOff,
  Globe,
  Database,
  AlertCircle,
  Power,
} from "lucide-react";
import { api } from "../../../lib/api";
import { ConsoleShell } from "../../../components/console/ConsoleShell";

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
  appType?: string;
  cpuLimit?: number;
  memoryLimitMb?: number;
  webhookSecret?: string | null;
  containerId?: string | null;
  domains?: Array<{
    id: string;
    domain: string;
    verified: boolean;
    sslStatus: string;
    verificationToken: string;
  }>;
  status: string;
  repositoryUrl: string | null;
  createdAt: string;
  deployments: Deployment[];
  envVars: EnvVar[];
}

interface DatabaseOption {
  id: string;
  name: string;
  type: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";
const WS_URL = API_URL.replace(/\/api\/v1\/?$/, "");

type TabKey = "deployments" | "env" | "domains";

function statusMeta(raw?: string) {
  const s = (raw ?? "").toUpperCase();
  if (s === "READY" || s === "LIVE" || s === "ACTIVE") {
    return {
      label: "LIVE",
      dot: "bg-[#10B981]",
      badge: "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]",
    };
  }
  if (s === "BUILDING" || s === "QUEUED" || s === "PROVISIONING" || s === "DEPLOYING") {
    return {
      label: "BUILDING",
      dot: "bg-[#F59E0B] animate-pulse",
      badge: "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]",
    };
  }
  if (s === "ERROR" || s === "FAILED") {
    return {
      label: "FAILED",
      dot: "bg-[#EF4444]",
      badge: "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]",
    };
  }
  return {
    label: s || "IDLE",
    dot: "bg-[var(--text-muted)]",
    badge: "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]",
  };
}

export default function ProjectDashboard({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<TabKey>("deployments");

  const [redeploying, setRedeploying] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  const [liveLogs, setLiveLogs] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [newEnvKey, setNewEnvKey] = useState("");
  const [newEnvVal, setNewEnvVal] = useState("");
  const [savingEnv, setSavingEnv] = useState(false);
  const [showEnvValues, setShowEnvValues] = useState<Record<string, boolean>>({});

  const [allProjects, setAllProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [linkTargetId, setLinkTargetId] = useState("");
  const [linkingService, setLinkingService] = useState(false);

  const [databases, setDatabases] = useState<DatabaseOption[]>([]);
  const [selectedDbId, setSelectedDbId] = useState("");
  const [attachingDb, setAttachingDb] = useState(false);

  const [newDomain, setNewDomain] = useState("");
  const [addingDomain, setAddingDomain] = useState(false);
  const [actionMsg, setActionMsg] = useState("");

  const webhookUrl = `${API_URL}/github/webhook`;

  const fetchProject = useCallback(async () => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get(`/projects/${resolvedParams.id}`);
      const proj: Project = res.data;
      setProject(proj);
      const latest = proj?.deployments?.[0];
      if (latest?.buildLogs) {
        setLiveLogs(latest.buildLogs);
      } else if (latest?.id) {
        api
          .get(`/deployments/${latest.id}/logs`)
          .then((logRes) => {
            if (typeof logRes.data?.logs === "string") {
              setLiveLogs(logRes.data.logs);
            }
          })
          .catch(() => {});
      }
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { message?: string } } };
      if (e.response?.status === 401) {
        localStorage.clear();
        window.location.href = "/login";
        return;
      }
      setError(e.response?.data?.message || "Failed to load project details.");
    } finally {
      setLoading(false);
    }
  }, [resolvedParams.id]);

  useEffect(() => {
    fetchProject();
    api
      .get("/projects")
      .then((res) => {
        if (Array.isArray(res.data)) {
          const others = res.data.filter(
            (p: { id: string }) => p.id !== resolvedParams.id,
          );
          setAllProjects(others);
          if (others.length > 0) setLinkTargetId(others[0].id);
        }
      })
      .catch(() => {});

    api
      .get("/databases")
      .then((res) => {
        if (Array.isArray(res.data)) {
          setDatabases(res.data);
          if (res.data.length > 0) setSelectedDbId(res.data[0].id);
        }
      })
      .catch(() => {});

    const interval = setInterval(fetchProject, 5000);
    return () => clearInterval(interval);
  }, [resolvedParams.id, fetchProject]);

  const latestDeploymentId = project?.deployments?.[0]?.id;

  useEffect(() => {
    if (!latestDeploymentId) return;
    const socket = io(`${WS_URL}/deployments`, { withCredentials: true });
    socket.emit("join", { deploymentId: latestDeploymentId });

    socket.on(
      "deployment:log",
      (payload: { deploymentId: string; line: string }) => {
        if (payload.deploymentId === latestDeploymentId) {
          setLiveLogs((prev) => (prev ? `${prev}\n${payload.line}` : payload.line));
        }
      },
    );

    socket.on("deployment:status", () => {
      fetchProject();
    });

    return () => {
      socket.disconnect();
    };
  }, [latestDeploymentId, fetchProject]);

  const copyValue = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleRedeploy = async () => {
    if (!project || redeploying) return;
    setRedeploying(true);
    setActionMsg("");
    try {
      await api.post(`/deployments/project/${project.id}`, {
        branch: project.deployments?.[0]?.branch || "main",
        commitMessage: "Manual Redeploy from Console",
      });
      setActionMsg("Redeployment triggered.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to trigger deployment.");
    } finally {
      setRedeploying(false);
    }
  };

  const handleRestart = async () => {
    if (!latestDeploymentId || restarting) return;
    setRestarting(true);
    setActionMsg("");
    try {
      await api.post(`/deployments/${latestDeploymentId}/restart`);
      setActionMsg("Container restarted.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to restart container.");
    } finally {
      setRestarting(false);
    }
  };

  const handleRollback = async (deploymentId: string) => {
    if (rollingBackId) return;
    setRollingBackId(deploymentId);
    try {
      await api.post(`/deployments/${deploymentId}/rollback`, {});
      setActionMsg("Rollback initiated.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Rollback failed.");
    } finally {
      setRollingBackId(null);
    }
  };

  const handleDeleteProject = async () => {
    if (!project) return;
    const confirmName = prompt(
      `Permanently delete '${project.name}'? Type "${project.name}" to confirm:`,
    );
    if (confirmName !== project.name) return;
    setDeletingProject(true);
    try {
      await api.delete(`/projects/${project.id}`);
      window.location.href = "/dashboard";
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to delete project.");
      setDeletingProject(false);
    }
  };

  const handleAddEnvVar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEnvKey.trim() || !newEnvVal.trim() || !project) return;
    setSavingEnv(true);
    try {
      await api.post(`/projects/${project.id}/env`, {
        key: newEnvKey.trim(),
        value: newEnvVal.trim(),
        isSecret: true,
      });
      setNewEnvKey("");
      setNewEnvVal("");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to save environment variable.");
    } finally {
      setSavingEnv(false);
    }
  };

  const handleDeleteEnvVar = async (key: string) => {
    if (!project || !confirm(`Remove environment variable '${key}'?`)) return;
    try {
      await api.delete(`/projects/${project.id}/env/${encodeURIComponent(key)}`);
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to remove environment variable.");
    }
  };

  const handleAttachDb = async () => {
    if (!project || !selectedDbId) return;
    setAttachingDb(true);
    try {
      const res = await api.post(`/databases/${selectedDbId}/attach`, {
        projectId: project.id,
      });
      setActionMsg(res.data?.message || "Database attached to environment.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to attach database.");
    } finally {
      setAttachingDb(false);
    }
  };

  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !newDomain.trim()) return;
    setAddingDomain(true);
    try {
      await api.post(`/domains/project/${project.id}`, {
        domain: newDomain.trim().toLowerCase(),
      });
      setNewDomain("");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to add domain.");
    } finally {
      setAddingDomain(false);
    }
  };

  const latestDeploy = project?.deployments?.[0];
  const st = statusMeta(latestDeploy?.status ?? project?.status);
  const liveUrl = latestDeploy?.url || (project ? `https://${project.name}.semay.app` : "");

  return (
    <ConsoleShell breadcrumb={project ? `projects / ${project.name}` : "projects"}>
      {loading ? (
        <div className="space-y-6">
          <div className="h-10 w-64 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-64 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        </div>
      ) : !project ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 space-y-4">
          <p className="font-mono text-xs text-rose-400">
            {error || "Project not found."}
          </p>
          <Link
            href="/dashboard"
            className="inline-flex h-9 px-4 rounded-md semay-btn-secondary items-center text-xs font-mono"
          >
            &larr; Back to Overview
          </Link>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Header */}
          <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono text-[11px] ${st.badge}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  <span>{st.label}</span>
                </span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                  {project.appType || "BACKEND"} · {project.framework}
                </span>
              </div>

              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{
                  fontSize: "clamp(1.75rem, 3vw, 2.35rem)",
                  letterSpacing: "-0.03em",
                }}
              >
                {project.name}
              </h1>

              <a
                href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 font-mono text-xs text-[#10B981] hover:underline"
              >
                <span>{liveUrl}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleRedeploy}
                disabled={redeploying}
                className="h-9 px-3.5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <RotateCw className={`w-3.5 h-3.5 ${redeploying ? "animate-spin" : ""}`} />
                <span>{redeploying ? "Deploying..." : "Redeploy"}</span>
              </button>

              {latestDeploymentId && (
                <button
                  type="button"
                  onClick={handleRestart}
                  disabled={restarting}
                  className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-2 text-xs font-mono cursor-pointer disabled:opacity-50"
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{restarting ? "Restarting..." : "Restart"}</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDeleteProject}
                disabled={deletingProject}
                className="h-9 px-3.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </div>
          </section>

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {actionMsg && (
            <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
              {actionMsg}
            </div>
          )}

          {/* Sharp 1px Underlined Tab Bar */}
          <div className="flex items-center gap-6 border-b border-[var(--border-hairline)] overflow-x-auto">
            {(
              [
                { id: "deployments", label: "Deployments & Live Logs" },
                { id: "env", label: "Environment & Service Linking" },
                { id: "domains", label: "Custom Domains & SSL" },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`pb-3 text-xs font-mono whitespace-nowrap border-b-2 transition-colors cursor-pointer ${
                    active
                      ? "border-[#10B981] text-[var(--text-primary)] font-semibold"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Tab 1: Deployments & Live Logs */}
          {activeTab === "deployments" && (
            <div className="space-y-8">
              {/* Live Build Console */}
              <div className="rounded-md border border-[var(--border-hairline)] bg-[#070709] text-[#FAFAF9] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between font-mono text-[11px] text-[#94A3B8]">
                  <span className="inline-flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-[#10B981]" />
                    <span>Live Build &amp; Runtime Stream</span>
                  </span>
                  <span>{latestDeploymentId ? `ID: ${latestDeploymentId.slice(0, 8)}` : "No deployments"}</span>
                </div>
                <pre className="p-4 font-mono text-xs leading-relaxed max-h-80 overflow-y-auto whitespace-pre-wrap text-[#E2E8F0]">
                  {liveLogs || "> Waiting for deployment output..."}
                </pre>
              </div>

              {/* Deployment History */}
              <div className="space-y-3">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                  <History className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>Deployment History</span>
                </h2>

                {project.deployments.length === 0 ? (
                  <p className="font-mono text-xs text-[var(--text-muted)]">
                    No deployments recorded yet.
                  </p>
                ) : (
                  <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                    {project.deployments.map((dep, idx) => {
                      const dst = statusMeta(dep.status);
                      return (
                        <div
                          key={dep.id}
                          className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2.5">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                                  dst.label === "LIVE"
                                    ? "text-[#10B981]"
                                    : dst.label === "BUILDING"
                                      ? "text-[#F59E0B]"
                                      : "text-rose-400"
                                }`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${dst.dot}`} />
                                <span>{dst.label}</span>
                              </span>
                              <span className="text-xs text-[var(--text-primary)] truncate">
                                {dep.commitMessage || "Deployment"}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--text-muted)]">
                              <span className="inline-flex items-center gap-1">
                                <GitBranch className="w-3 h-3" />
                                {dep.branch || "main"}
                              </span>
                              {dep.commitHash && <span>{dep.commitHash.slice(0, 7)}</span>}
                              <span>{new Date(dep.createdAt).toLocaleString()}</span>
                            </div>
                          </div>

                          {idx > 0 && (
                            <button
                              type="button"
                              onClick={() => handleRollback(dep.id)}
                              disabled={rollingBackId === dep.id}
                              className="h-8 px-3 rounded-md semay-btn-secondary font-mono text-[11px] cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {rollingBackId === dep.id ? "Rolling back..." : "Rollback"}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* GitHub Webhook Info */}
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono text-xs">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] block">
                    GitHub Auto-Deploy Webhook
                  </span>
                  <span className="text-[var(--text-primary)] break-all">{webhookUrl}</span>
                </div>
                <button
                  type="button"
                  onClick={() => copyValue(webhookUrl, "webhook")}
                  className="h-8 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey === "webhook" ? (
                    <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === "webhook" ? "Copied" : "Copy URL"}</span>
                </button>
              </div>
            </div>
          )}

          {/* Tab 2: Environment & Service Linking */}
          {activeTab === "env" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 space-y-4">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Environment Variables ({project.envVars?.length || 0})
                </h2>

                <form
                  onSubmit={handleAddEnvVar}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="text"
                    value={newEnvKey}
                    onChange={(e) => setNewEnvKey(e.target.value)}
                    placeholder="KEY"
                    className="sm:w-1/3 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="text"
                    value={newEnvVal}
                    onChange={(e) => setNewEnvVal(e.target.value)}
                    placeholder="VALUE"
                    className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                  />
                  <button
                    type="submit"
                    disabled={savingEnv}
                    className="h-9 px-3.5 rounded-md semay-btn-primary inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{savingEnv ? "Saving..." : "Add"}</span>
                  </button>
                </form>

                <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                  {project.envVars?.length === 0 ? (
                    <p className="p-4 font-mono text-xs text-[var(--text-muted)]">
                      No environment variables configured.
                    </p>
                  ) : (
                    project.envVars.map((ev) => {
                      const visible = Boolean(showEnvValues[ev.key]);
                      return (
                        <div
                          key={ev.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 font-mono text-xs"
                        >
                          <div className="min-w-0 truncate">
                            <span className="text-[#10B981] font-medium">{ev.key}</span>
                            <span className="text-[var(--text-muted)]"> = </span>
                            <span className="text-[var(--text-primary)]">
                              {visible ? ev.value || "••••••" : "••••••••••••"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setShowEnvValues((p) => ({
                                  ...p,
                                  [ev.key]: !p[ev.key],
                                }))
                              }
                              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            >
                              {visible ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEnvVar(ev.key)}
                              className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 space-y-6">
                {/* Attach Managed Database */}
                <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
                  <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                    <Database className="w-4 h-4 text-[#10B981]" />
                    <span>Attach Managed Database</span>
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Injects the database&apos;s <code className="font-mono text-[#10B981]">DATABASE_URL</code> directly into this service.
                  </p>
                  {databases.length === 0 ? (
                    <Link
                      href="/databases/new"
                      className="inline-flex h-9 px-3 rounded-md semay-btn-secondary items-center text-xs font-mono"
                    >
                      + Provision Database
                    </Link>
                  ) : (
                    <div className="flex gap-2">
                      <select
                        value={selectedDbId}
                        onChange={(e) => setSelectedDbId(e.target.value)}
                        className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      >
                        {databases.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.name} ({d.type})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleAttachDb}
                        disabled={attachingDb}
                        className="h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {attachingDb ? "Attaching..." : "Attach"}
                      </button>
                    </div>
                  )}
                </div>

                {/* Link Backend Service */}
                {allProjects.length > 0 && (
                  <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                      Link Backend Service
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Inject another service&apos;s URL as{" "}
                      <code className="font-mono text-[#10B981]">NEXT_PUBLIC_API_URL</code>.
                    </p>
                    <div className="flex gap-2">
                      <select
                        value={linkTargetId}
                        onChange={(e) => setLinkTargetId(e.target.value)}
                        className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      >
                        {allProjects.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={linkingService}
                        onClick={async () => {
                          setLinkingService(true);
                          try {
                            const res = await api.post(
                              `/projects/${project.id}/link-service`,
                              { targetProjectId: linkTargetId },
                            );
                            setActionMsg(res.data?.message || "Service linked.");
                            await fetchProject();
                          } catch (err: unknown) {
                            const msg = (
                              err as { response?: { data?: { message?: string } } }
                            )?.response?.data?.message;
                            setError(msg || "Failed to link service.");
                          } finally {
                            setLinkingService(false);
                          }
                        }}
                        className="h-9 px-3.5 rounded-md semay-btn-secondary text-xs font-mono cursor-pointer disabled:opacity-50"
                      >
                        {linkingService ? "Linking..." : "Link"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 3: Custom Domains & SSL */}
          {activeTab === "domains" && (
            <div className="space-y-6 max-w-3xl">
              <form onSubmit={handleAddDomain} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  value={newDomain}
                  onChange={(e) => setNewDomain(e.target.value)}
                  placeholder="api.shegerpay.et"
                  className="flex-1 h-10 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                />
                <button
                  type="submit"
                  disabled={addingDomain}
                  className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {addingDomain ? "Adding..." : "Add Domain"}
                </button>
              </form>

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                {!project.domains || project.domains.length === 0 ? (
                  <p className="p-5 font-mono text-xs text-[var(--text-muted)]">
                    No custom domains attached to this project yet.
                  </p>
                ) : (
                  project.domains.map((dom) => (
                    <div key={dom.id} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--text-primary)]">
                          <Globe className="w-4 h-4 text-[var(--text-muted)]" />
                          <span>{dom.domain}</span>
                        </span>

                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-[11px] w-fit ${
                            dom.verified
                              ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                              : "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]"
                          }`}
                        >
                          {dom.verified ? "ACTIVE · Caddy TLS 1.3" : "PENDING_DNS"}
                        </span>
                      </div>

                      {!dom.verified && (
                        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] text-[var(--text-muted)] space-y-1">
                          <p>Add a TXT record to verify ownership:</p>
                          <p className="text-[var(--text-primary)] break-all">
                            semay-verify={dom.verificationToken}
                          </p>
                        </div>
                      )}

                      <div className="flex items-center gap-3 font-mono text-xs">
                        {!dom.verified && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await api.post(`/domains/${dom.id}/verify`);
                                await fetchProject();
                              } catch (err: unknown) {
                                const msg = (
                                  err as { response?: { data?: { message?: string } } }
                                )?.response?.data?.message;
                                setError(msg || "Verification failed.");
                              }
                            }}
                            className="text-[#10B981] hover:underline cursor-pointer"
                          >
                            Verify DNS
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await api.delete(`/domains/${dom.id}`);
                            await fetchProject();
                          }}
                          className="text-rose-400 hover:underline cursor-pointer ml-auto"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </ConsoleShell>
  );
}
