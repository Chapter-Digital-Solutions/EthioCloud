"use client";

import { useEffect, useState, use, useCallback, useRef } from "react";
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
  Settings,
  Cpu,
  Server,
  Save,
  XCircle,
  Sparkles,
  Archive,
  Tag,
  Upload,
  Scale,
  X,
} from "lucide-react";
import { api, clearClientSessionStorage, getApiErrorMessage } from "../../../lib/api";
import { copyTextWithFallback, COPY_FAILED_MESSAGE } from "../../../components/console/clipboard";
import { ConsoleShell } from "../../../components/console/ConsoleShell";
import { useOrgRole } from "../../../hooks/useOrgRole";
import { formatRelativeTime } from "../../../lib/format";
import {
  isValidHostname,
  sslStatusLabel,
  sslStatusTone,
  SSL_TONE_CLASSES,
  downloadTextFile,
  PROJECT_NAME_RE,
} from "../../../components/dashboard/shared";
import { ProjectAnalyticsTab } from "../../../components/projects/ProjectAnalyticsTab";
import { ProjectSpeedInsightsTab } from "../../../components/projects/ProjectSpeedInsightsTab";
import { ProjectRuntimeLogsTab } from "../../../components/projects/ProjectRuntimeLogsTab";
import { ProjectStorageTab } from "../../../components/projects/ProjectStorageTab";
import { ProjectFirewallTab } from "../../../components/projects/ProjectFirewallTab";
import { DeploymentProtectionPanel } from "./deployment-protection-panel";

interface Deployment {
  id: string;
  status: string;
  commitHash: string | null;
  commitMessage: string | null;
  branch: string | null;
  environment?: string | null;
  prNumber?: number | null;
  url: string | null;
  buildLogs?: string | null;
  failureReason?: string | null;
  duration: number | null;
  createdAt: string;
}

interface EnvVar {
  id: string;
  key: string;
  value?: string;
  environment?: string;
  isSecret?: boolean;
  masked?: boolean;
  updatedAt?: string;
}

interface Project {
  id: string;
  name: string;
  displayName?: string | null;
  framework: string;
  gitRepoUrl?: string | null;
  appType?: string;
  branch?: string | null;
  buildCommand?: string | null;
  installCommand?: string | null;
  startCommand?: string | null;
  outputDirectory?: string | null;
  rootDirectory?: string | null;
  runtimeVersion?: string | null;
  cpuLimit?: number;
  memoryLimitMb?: number;
  port?: number | null;
  healthCheckPath?: string | null;
  restartPolicy?: string | null;
  webhookSecret?: string | null;
  containerId?: string | null;
  containerIds?: string[];
  sourceType?: string | null;
  archivedAt?: string | null;
  tags?: string[];
  replicas?: number;
  minReplicas?: number;
  maxReplicas?: number;
  domains?: Array<{
    id: string;
    domain: string;
    verified: boolean;
    sslStatus: string;
    verificationToken?: string;
    redirectTo?: string | null;
    redirectStatusCode?: number | null;
    expectedTarget?: string;
    aRecordTarget?: string | null;
    isApex?: boolean;
    isLocalDomain?: boolean;
  }>;
  status: string;
  repositoryUrl: string | null;
  createdAt: string;
  deployments: Deployment[];
  deploymentsTotal?: number;
  envVars: EnvVar[];
}

interface DatabaseOption {
  id: string;
  name: string;
  type: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";
const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL || API_URL.replace(/\/api\/v1\/?$/, "");

type TabKey =
  | "overview"
  | "deployments"
  | "logs"
  | "analytics"
  | "speed"
  | "storage"
  | "firewall"
  | "env"
  | "domains"
  | "settings";

const PROJECT_SECTIONS: Array<{ id: TabKey; label: string }> = [
  { id: "overview", label: "Overview" },
  { id: "deployments", label: "Deployments" },
  { id: "logs", label: "App logs" },
  { id: "analytics", label: "Visitors" },
  { id: "speed", label: "Speed" },
  { id: "storage", label: "Storage" },
  { id: "firewall", label: "Firewall" },
  { id: "env", label: "Settings & linking" },
  { id: "domains", label: "Domains & SSL" },
  { id: "settings", label: "Settings" },
];

function statusMeta(raw?: string) {
  const s = (raw ?? "").toUpperCase();
  if (s === "READY" || s === "LIVE") {
    return {
      label: "LIVE",
      dot: "bg-[#10B981]",
      badge: "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]",
    };
  }
  if (s === "BUILDING" || s === "PROVISIONING" || s === "DEPLOYING") {
    return {
      label: "BUILDING",
      dot: "bg-[#F59E0B] animate-pulse",
      badge: "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]",
    };
  }
  if (s === "QUEUED") {
    return {
      label: "QUEUED",
      dot: "bg-[#F59E0B] animate-pulse",
      badge: "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]",
    };
  }
  if (s === "CANCELLED") {
    return {
      label: "CANCELLED",
      dot: "bg-zinc-400",
      badge: "border-zinc-500/35 bg-zinc-500/10 text-zinc-400",
    };
  }
  if (s === "STOPPED") {
    return {
      label: "STOPPED",
      dot: "bg-zinc-500",
      badge: "border-zinc-500/35 bg-zinc-500/10 text-zinc-400",
    };
  }
  if (s === "ERROR" || s === "FAILED") {
    return {
      label: "FAILED",
      dot: "bg-[#EF4444]",
      badge: "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]",
    };
  }
  if (s === "ACTIVE") {
    return {
      label: "NOT DEPLOYED",
      dot: "bg-[var(--text-muted)]",
      badge: "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]",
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
  const { canMutate, isOwner } = useOrgRole();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadStatus, setLoadStatus] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");

  // Deep links (e.g. GitHub commit-status target URLs) may carry ?tab=.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    if (tab && PROJECT_SECTIONS.some((s) => s.id === tab)) {
      setActiveTab(tab as TabKey);
    }
  }, []);

  const [redeploying, setRedeploying] = useState(false);
  const [redeployingVersionId, setRedeployingVersionId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [selectedDeploymentId, setSelectedDeploymentId] = useState<string | null>(null);
  const selectedDeploymentIdRef = useRef<string | null>(null);
  const lastLogFetchDepRef = useRef<string | null>(null);
  const buildSocketConnectedRef = useRef(false);
  const [restarting, setRestarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [starting, setStarting] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);

  // Settings states
  const [settingName, setSettingName] = useState("");
  const [settingDisplayName, setSettingDisplayName] = useState("");
  const [settingFramework, setSettingFramework] = useState("nextjs");
  const [settingAppType, setSettingAppType] = useState("BACKEND");
  const [settingBranch, setSettingBranch] = useState("main");
  const [settingRuntimeVersion, setSettingRuntimeVersion] = useState("node:20");
  const [settingBuildCmd, setSettingBuildCmd] = useState("");
  const [settingInstallCmd, setSettingInstallCmd] = useState("");
  const [settingStartCmd, setSettingStartCmd] = useState("");
  const [settingOutputDir, setSettingOutputDir] = useState("");
  const [settingRootDir, setSettingRootDir] = useState("");
  const [settingCpuLimit, setSettingCpuLimit] = useState(0.5);
  const [settingMemoryLimitMb, setSettingMemoryLimitMb] = useState(512);
  const [settingPort, setSettingPort] = useState(3000);
  const [settingHealthCheckPath, setSettingHealthCheckPath] = useState("/");
  const [settingRestartPolicy, setSettingRestartPolicy] = useState("unless-stopped");
  const [savingSettings, setSavingSettings] = useState(false);

  const [liveLogs, setLiveLogs] = useState<string>("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [newEnvKey, setNewEnvKey] = useState("");
  const [newEnvVal, setNewEnvVal] = useState("");
  const [newEnvEnv, setNewEnvEnv] = useState<
    "ALL" | "DEVELOPMENT" | "PRODUCTION" | "PREVIEW"
  >("ALL");
  const [savingEnv, setSavingEnv] = useState(false);
  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [showEnvValues, setShowEnvValues] = useState<Record<string, boolean>>({});

  const [allProjects, setAllProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [linkTargetId, setLinkTargetId] = useState("");
  const [linkingService, setLinkingService] = useState(false);

  const [databases, setDatabases] = useState<DatabaseOption[]>([]);
  const [selectedDbId, setSelectedDbId] = useState("");
  const [attachingDb, setAttachingDb] = useState(false);

  const [newDomain, setNewDomain] = useState("");
  const [addingDomain, setAddingDomain] = useState(false);
  const [editingRedirectDomainId, setEditingRedirectDomainId] = useState<string | null>(null);
  const [redirectTargetInput, setRedirectTargetInput] = useState("");
  const [redirectStatusInput, setRedirectStatusInput] = useState<301 | 302>(301);
  const [savingRedirect, setSavingRedirect] = useState(false);
  const [domainActionId, setDomainActionId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState("");
  const [newTagInput, setNewTagInput] = useState("");
  const [savingTag, setSavingTag] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [scalingTarget, setScalingTarget] = useState(1);
  const [scalingMin, setScalingMin] = useState(1);
  const [scalingMax, setScalingMax] = useState(5);
  const [scalingBusy, setScalingBusy] = useState(false);
  const [scalingInfo, setScalingInfo] = useState<{
    healthyReplicas: number;
    loadBalancer?: { provider: string; policy: string; activeHealthChecks: boolean };
    instances?: Array<{ containerId: string; running: boolean; port: number | null }>;
    architectureNotes?: string[];
  } | null>(null);
  const [uploadingZip, setUploadingZip] = useState(false);
  const [depSearch, setDepSearch] = useState("");
  const [depStatusFilter, setDepStatusFilter] = useState("ALL");
  const [depEnvFilter, setDepEnvFilter] = useState("ALL");
  const [depVisible, setDepVisible] = useState(15);
  const [rotatingSecret, setRotatingSecret] = useState(false);
  const [envSearch, setEnvSearch] = useState("");
  const [bulkEnvText, setBulkEnvText] = useState("");
  const [showBulkEnv, setShowBulkEnv] = useState(false);
  const [importingEnv, setImportingEnv] = useState(false);
  const [exportingEnv, setExportingEnv] = useState(false);
  // Session flag for env mutations the updatedAt heuristic cannot see
  // (deletions remove the row). Cleared by a fresh page load; the
  // updatedAt-vs-deployment check below covers earlier sessions.
  const [envChangedSinceDeploy, setEnvChangedSinceDeploy] = useState(false);
  const [linkLoadError, setLinkLoadError] = useState("");
  const scalingInitializedRef = useRef(false);
  const settingsDirtyRef = useRef(false);

  const webhookUrl = API_URL.startsWith("http")
    ? `${API_URL}/github/webhook`
    : typeof window !== "undefined"
      ? `${window.location.origin}${API_URL}/github/webhook`
      : `${API_URL}/github/webhook`;

  const fetchProject = useCallback(async () => {
    const user = localStorage.getItem("user");
    if (!user) {
      window.location.href = "/login";
      return;
    }
    try {
      const res = await api.get(`/projects/${resolvedParams.id}`);
      const proj: Project = res.data;
      setProject(proj);
      if (!settingsDirtyRef.current) {
        setSettingName(proj.name || "");
        setSettingDisplayName(proj.displayName || "");
        setSettingFramework(proj.framework || "nextjs");
        setSettingAppType(proj.appType || "BACKEND");
        setSettingBranch(proj.branch || "main");
        setSettingRuntimeVersion(proj.runtimeVersion || "node:20");
        setSettingBuildCmd(proj.buildCommand || "");
        setSettingInstallCmd(proj.installCommand || "");
        setSettingStartCmd(proj.startCommand || "");
        setSettingOutputDir(proj.outputDirectory || "");
        setSettingRootDir(proj.rootDirectory || "");
        setSettingCpuLimit(proj.cpuLimit || 0.5);
        setSettingMemoryLimitMb(proj.memoryLimitMb || 512);
        setSettingPort(proj.port || 3000);
        setSettingHealthCheckPath(proj.healthCheckPath || "/");
        setSettingRestartPolicy(proj.restartPolicy || "unless-stopped");
      }
      if (!scalingInitializedRef.current) {
        scalingInitializedRef.current = true;
        setScalingTarget(proj.replicas ?? 1);
        setScalingMin(proj.minReplicas ?? 1);
        setScalingMax(proj.maxReplicas ?? 5);
      }
      api
        .get(`/projects/${resolvedParams.id}/scaling`)
        .then((sRes) => {
          if (sRes.data) setScalingInfo(sRes.data);
        })
        .catch(() => {
          setScalingInfo(null);
        });
      const targetDep = selectedDeploymentIdRef.current
        ? proj?.deployments?.find((d) => d.id === selectedDeploymentIdRef.current)
        : proj?.deployments?.[0];
      // Build logs are not in the project payload (they are large and
      // this polls). Load them on demand: when the viewed deployment
      // changes, and while it is building if the socket is down.
      const targetActive =
        targetDep?.status === "BUILDING" || targetDep?.status === "QUEUED";
      if (
        targetDep?.id &&
        (lastLogFetchDepRef.current !== targetDep.id ||
          (targetActive && !buildSocketConnectedRef.current))
      ) {
        lastLogFetchDepRef.current = targetDep.id;
        api
          .get(`/deployments/${targetDep.id}/logs`)
          .then((logRes) => {
            const stillTarget =
              (selectedDeploymentIdRef.current || proj?.deployments?.[0]?.id) ===
              targetDep.id;
            if (stillTarget && typeof logRes.data?.logs === "string") {
              setLiveLogs((prev) =>
                logRes.data.logs.length >= prev.length || !targetActive
                  ? logRes.data.logs
                  : prev,
              );
            }
          })
          .catch(() => {
            lastLogFetchDepRef.current = null;
            setLiveLogs((prev) => prev || "Build logs could not be loaded — open Deployments and click Logs to retry.");
          });
      }
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { message?: string } } };
      if (e.response?.status === 401) {
        clearClientSessionStorage();
        window.location.href = "/login";
        return;
      }
      setLoadStatus(e.response?.status ?? null);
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
      .catch((err) => {
        setLinkLoadError(getApiErrorMessage(err, "Could not load other projects for service linking."));
      });

    api
      .get("/databases")
      .then((res) => {
        if (Array.isArray(res.data)) {
          setDatabases(res.data);
          if (res.data.length > 0) setSelectedDbId(res.data[0].id);
        }
      })
      .catch((err) => {
        setLinkLoadError((prev) => prev || getApiErrorMessage(err, "Could not load databases for attaching."));
      });

    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void fetchProject();
    }, 5000);
    return () => clearInterval(interval);
  }, [resolvedParams.id, fetchProject]);

  const latestDeploymentId = project?.deployments?.[0]?.id;
  const activeDeploymentId = selectedDeploymentId || latestDeploymentId;
  const activeDeployment =
    project?.deployments?.find((d) => d.id === activeDeploymentId) ||
    project?.deployments?.[0];

  useEffect(() => {
    if (!activeDeploymentId) return;
    const socket = io(`${WS_URL}/deployments`, { withCredentials: true });
    // Join on every (re)connect: room membership does not survive a
    // reconnect, and without rejoining live logs silently stop.
    socket.on("connect", () => {
      buildSocketConnectedRef.current = true;
      socket.emit("join", { deploymentId: activeDeploymentId });
    });
    socket.on("disconnect", () => {
      buildSocketConnectedRef.current = false;
    });
    socket.on("connect_error", () => {
      buildSocketConnectedRef.current = false;
    });
    socket.on("deployment:error", (payload: { message?: string }) => {
      buildSocketConnectedRef.current = false;
      setError(
        `Live build logs unavailable (${payload?.message || "socket error"}). Showing stored logs; refresh to retry.`,
      );
    });

    socket.on(
      "deployment:log",
      (payload: { deploymentId: string; line: string }) => {
        if (payload.deploymentId === activeDeploymentId) {
          setLiveLogs((prev) => (prev ? `${prev}\n${payload.line}` : payload.line));
        }
      },
    );

    socket.on("deployment:status", () => {
      fetchProject();
    });

    return () => {
      buildSocketConnectedRef.current = false;
      socket.disconnect();
    };
  }, [activeDeploymentId, fetchProject]);

  const copyValue = async (text: string, id: string) => {
    if (await copyTextWithFallback(text)) {
      setCopiedKey(id);
      setTimeout(() => setCopiedKey(null), 2000);
    } else {
      setError(COPY_FAILED_MESSAGE);
    }
  };

  const handleSelectDeploymentLogs = async (dep: Deployment) => {
    selectedDeploymentIdRef.current = dep.id;
    setSelectedDeploymentId(dep.id);
    lastLogFetchDepRef.current = dep.id;
    setLiveLogs("Loading logs for this deployment…");
    try {
      const res = await api.get(`/deployments/${dep.id}/logs`);
      if (selectedDeploymentIdRef.current !== dep.id) return;
      setLiveLogs(
        typeof res.data?.logs === "string" && res.data.logs
          ? res.data.logs
          : "No build logs recorded for this deployment.",
      );
    } catch (err) {
      if (selectedDeploymentIdRef.current !== dep.id) return;
      lastLogFetchDepRef.current = null;
      setLiveLogs("");
      setError(getApiErrorMessage(err, "Could not load logs for that deployment."));
    }
  };

  const handleSwitchToLatest = () => {
    selectedDeploymentIdRef.current = null;
    setSelectedDeploymentId(null);
    lastLogFetchDepRef.current = null;
    void fetchProject();
  };

  const handleCancelDeployment = async (depId: string) => {
    if (cancellingId) return;
    if (!confirm("Cancel this deployment? The build will be stopped.")) return;
    setCancellingId(depId);
    setActionMsg("");
    try {
      const res = await api.post(`/deployments/${depId}/cancel`);
      if (res.data?.success === false) {
        setError(res.data?.message || "That deployment could not be cancelled.");
      } else {
        setActionMsg("Deployment cancellation requested.");
      }
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to cancel deployment.");
    } finally {
      setCancellingId(null);
    }
  };

  const handleRedeployVersion = async (depId: string) => {
    if (redeployingVersionId) return;
    setRedeployingVersionId(depId);
    setActionMsg("");
    try {
      await api.post(`/deployments/${depId}/redeploy`);
      setActionMsg("Redeployment queued.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to redeploy version.");
    } finally {
      setRedeployingVersionId(null);
    }
  };

  const handleDeployEnvironment = async (env: "PRODUCTION" | "PREVIEW") => {
    if (!project || redeploying) return;
    setRedeploying(true);
    setActionMsg("");
    try {
      await api.post(`/deployments/project/${project.id}`, {
        branch: project.branch || "main",
        environment: env,
        commitMessage: `Manual ${env} deployment from Console`,
      });
      setActionMsg(`${env} deployment queued.`);
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to trigger deployment.");
    } finally {
      setRedeploying(false);
    }
  };

  const handleRedeploy = async () => {
    if (!project || redeploying) return;
    setRedeploying(true);
    setActionMsg("");
    try {
      await api.post(`/deployments/project/${project.id}`, {
        branch:
          project.deployments?.find(
            (d) => (d.environment || "PRODUCTION").toUpperCase() === "PRODUCTION",
          )?.branch ||
          project.branch ||
          "main",
        commitMessage: "Manual Redeploy from Console",
        environment: "PRODUCTION",
      });
      setEnvChangedSinceDeploy(false);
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
    if (!project || restarting) return;
    setRestarting(true);
    setActionMsg("");
    try {
      await api.post(`/projects/${project.id}/restart`);
      setActionMsg("Restart queued as a new production deployment (full rebuild). The current version keeps serving until the new one is ready.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to restart container.");
    } finally {
      setRestarting(false);
    }
  };

  const handleStop = async () => {
    if (!project || stopping) return;
    if (!confirm(`Stop ${project.name}? The live app will go offline until you start it again.`)) return;
    setStopping(true);
    setActionMsg("");
    try {
      const res = await api.post(`/projects/${project.id}/stop`);
      setActionMsg(res.data?.message || "Application stopped.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to stop application.");
    } finally {
      setStopping(false);
    }
  };

  const handleStart = async () => {
    if (!project || starting) return;
    setStarting(true);
    setActionMsg("");
    try {
      await api.post(`/projects/${project.id}/start`);
      setActionMsg("Start deployment queued — the app is live when the build finishes.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to start application.");
    } finally {
      setStarting(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || savingSettings) return;
    if (!settingName.trim()) {
      setError("Service name cannot be empty.");
      return;
    }
    if (!PROJECT_NAME_RE.test(settingName.trim())) {
      setError("Service name becomes your subdomain: 2–63 lowercase letters, numbers, or hyphens.");
      return;
    }
    if (!Number.isInteger(Number(settingPort)) || Number(settingPort) < 1 || Number(settingPort) > 65535) {
      setError("Container port must be a whole number between 1 and 65535.");
      return;
    }
    if (settingHealthCheckPath.trim() && !settingHealthCheckPath.trim().startsWith("/")) {
      setError("Health check path must start with / (for example /health).");
      return;
    }
    if (settingName.trim() !== project.name && !confirm(
      `Rename subdomain '${project.name}' to '${settingName.trim()}'? The old automatic URL stops working immediately and custom domains must be re-verified. To change only the label shown in the console, edit Display Name instead.`,
    )) return;
    setSavingSettings(true);
    setError("");
    setActionMsg("");
    try {
      await api.patch(`/projects/${project.id}`, {
        name: settingName.trim(),
        displayName: settingDisplayName.trim(),
        framework: settingFramework,
        appType: settingAppType,
        branch: settingBranch.trim() || "main",
        runtimeVersion: settingRuntimeVersion,
        buildCommand: settingBuildCmd,
        installCommand: settingInstallCmd,
        startCommand: settingStartCmd,
        outputDirectory: settingOutputDir,
        rootDirectory: settingRootDir,
        cpuLimit: Number(settingCpuLimit),
        memoryLimitMb: Number(settingMemoryLimitMb),
        port: Number(settingPort),
        healthCheckPath: settingHealthCheckPath.trim() || "/",
        restartPolicy: settingRestartPolicy,
      });
      settingsDirtyRef.current = false;
      setActionMsg("Settings saved. Build, runtime, resource, and port changes apply on the next deployment — redeploy to apply them.");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to save application settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRollback = async (deploymentId: string) => {
    if (rollingBackId) return;
    if (!confirm("Roll production back to this deployment? The current live version will be replaced.")) return;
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
      `Permanently delete '${project.name}'? Its deployments, env vars, custom domains, metrics and uploaded archives are deleted and containers stopped. Managed databases, storage buckets and persistent volumes are NOT deleted. This cannot be undone.\n\nType "${project.name}" to confirm:`,
    );
    if (confirmName === null) return;
    if (confirmName !== project.name) {
      setError(`Project not deleted — you typed "${confirmName}", not "${project.name}".`);
      return;
    }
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
    if (!project) return;
    if (!newEnvKey.trim()) {
      setError("Enter an env var key. The value may be empty.");
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newEnvKey.trim())) {
      setError("Env var keys must start with a letter or underscore and contain only letters, numbers and underscores.");
      return;
    }
    if (newEnvKey.trim() === "PORT" || newEnvKey.trim() === "NODE_ENV") {
      setError(`${newEnvKey.trim()} is set by Semay itself and cannot be overridden. ${newEnvKey.trim() === "PORT" ? "Change Container Port in Settings instead." : ""}`);
      return;
    }
    if (/^(NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)/.test(newEnvKey.trim()) && !confirm(
      `${newEnvKey.trim()} uses a public prefix: its value is embedded in the browser bundle and visible to every visitor. Save it anyway? (Never do this with a real secret.)`,
    )) return;
    setError("");
    setSavingEnv(true);
    try {
      const res = await api.post(`/projects/${project.id}/env`, {
        key: newEnvKey.trim(),
        value: newEnvVal,
        isSecret: true,
        environment: newEnvEnv,
      });
      setNewEnvKey("");
      setNewEnvVal("");
      if (res.data?.redeployRequired) setEnvChangedSinceDeploy(true);
      const warnings: string[] = Array.isArray(res.data?.warnings) ? res.data.warnings : [];
      setActionMsg(
        `Saved ${newEnvKey.trim()} — it applies on the next deployment, not to the running container.` +
          (warnings.length > 0 ? ` ${warnings.join(" ")}` : ""),
      );
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to save environment variable.");
    } finally {
      setSavingEnv(false);
    }
  };

  const handleBulkEnvImport = async () => {
    if (!project || importingEnv) return;
    const entries: Array<{ key: string; value: string }> = [];
    // Report line NUMBERS only: echoing bad-line contents could surface a
    // pasted secret in the error banner / screenshots.
    const badLines: number[] = [];
    bulkEnvText.split("\n").forEach((rawLine, idx) => {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) return;
      const eq = line.indexOf("=");
      if (eq <= 0) { badLines.push(idx + 1); return; }
      const key = line.slice(0, eq).trim().replace(/^export\s+/, "");
      let value = line.slice(eq + 1).trim();
      const quoted =
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2);
      if (quoted) {
        value = value.slice(1, -1);
      } else if (value.startsWith('"') || value.startsWith("'")) {
        // Unterminated quote (often a multi-line PEM): importing the first
        // line alone would store a broken secret. Skip and report.
        badLines.push(idx + 1);
        return;
      } else {
        // dotenv inline comment: unquoted value followed by " #..."
        const commentAt = value.search(/\s#/);
        if (commentAt >= 0) value = value.slice(0, commentAt).trimEnd();
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === "PORT" || key === "NODE_ENV") {
        badLines.push(idx + 1);
        return;
      }
      entries.push({ key, value });
    });
    if (entries.length === 0) {
      setError(
        `No valid KEY=value lines found${badLines.length ? ` (invalid: line ${badLines.join(", ")})` : ""}. Paste .env contents, one variable per line. PORT/NODE_ENV are set by Semay and cannot be imported.`,
      );
      return;
    }
    const publicKeys = entries
      .map((e) => e.key)
      .filter((k) => /^(NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)/.test(k));
    if (
      !confirm(
        `Import ${entries.length} env var${entries.length === 1 ? "" : "s"} into ${newEnvEnv} scope? Existing keys with the same name and scope will be overwritten.` +
          (publicKeys.length
            ? `\n\nWarning: ${publicKeys.join(", ")} use public prefixes and will be visible to every visitor in the browser bundle.`
            : "") +
          (badLines.length
            ? `\n\n${badLines.length} invalid line(s) will be skipped: line ${badLines.join(", ")}.`
            : ""),
      )
    ) {
      return;
    }
    setImportingEnv(true);
    setError("");
    try {
      // One server call: the API validates every entry before writing any,
      // so a bad entry cannot leave a half-imported set.
      const res = await api.post(`/projects/${project.id}/env/import`, {
        entries,
        environment: newEnvEnv,
      });
      if (res.data?.redeployRequired) setEnvChangedSinceDeploy(true);
      const notes: string[] = [];
      if (res.data?.overwrittenKeys?.length) notes.push(`Overwrote: ${res.data.overwrittenKeys.join(", ")}.`);
      if (res.data?.duplicateKeys?.length) notes.push(`Duplicate keys (last value kept): ${res.data.duplicateKeys.join(", ")}.`);
      if (Array.isArray(res.data?.warnings)) notes.push(...res.data.warnings);
      if (badLines.length) notes.push(`Skipped invalid line(s): ${badLines.join(", ")}.`);
      setActionMsg(`${res.data?.message || "Import complete."} ${notes.join(" ")}`.trim());
      setBulkEnvText("");
      setShowBulkEnv(false);
      await fetchProject();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Import failed — nothing was imported."));
    } finally {
      setImportingEnv(false);
    }
  };

  const handleExportEnv = async () => {
    if (!project || exportingEnv) return;
    setExportingEnv(true);
    setError("");
    try {
      const res = await api.get(`/projects/${project.id}/env/export`);
      downloadTextFile(
        res.data?.filename || `${project.name}.env.example`,
        String(res.data?.content || ""),
      );
      setActionMsg(
        `Exported ${res.data?.total ?? 0} variable(s); ${res.data?.maskedCount ?? 0} secret value(s) excluded (write-only) — fill them in locally.`,
      );
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to export env vars."));
    } finally {
      setExportingEnv(false);
    }
  };

  const handleDeleteEnvVar = async (key: string, environment?: string) => {
    const scopeLabel = environment ? ` (${environment})` : "";
    if (!project || !confirm(`Remove environment variable '${key}'${scopeLabel}?`)) return;
    try {
      const qs = environment
        ? `?environment=${encodeURIComponent(environment)}`
        : "";
      const res = await api.delete(
        `/projects/${project.id}/env/${encodeURIComponent(key)}${qs}`,
      );
      if (res.data?.redeployRequired) setEnvChangedSinceDeploy(true);
      setActionMsg(res.data?.message || `Removed ${key}. Redeploy to apply.`);
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to remove environment variable.");
    }
  };

  const handleAttachDb = async () => {
    if (!project || !selectedDbId) return;
    const db = databases.find((d) => d.id === selectedDbId);
    const keyName = db?.type === "REDIS" ? "REDIS_URL" : "DATABASE_URL";
    if (!confirm(
      `Attach '${db?.name || "database"}' to '${project.name}'? This sets ${keyName} (all environments), replacing any existing ${keyName}. It applies on the next deployment — redeploy after attaching.`,
    )) return;
    setAttachingDb(true);
    try {
      const res = await api.post(`/databases/${selectedDbId}/attach`, {
        projectId: project.id,
      });
      setEnvChangedSinceDeploy(true);
      setActionMsg(res.data?.message || "Database attached. Redeploy to apply.");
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
    const candidate = newDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (!isValidHostname(candidate)) {
      setError(`"${newDomain.trim()}" is not a valid hostname. Use e.g. api.your-domain.example (no scheme, path, or port).`);
      return;
    }
    setAddingDomain(true);
    setError("");
    try {
      await api.post(`/domains/project/${project.id}`, {
        domain: candidate,
      });
      setActionMsg(`Added '${candidate}'. Add the DNS records below, then Verify DNS.`);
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

  const handleAddTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !newTagInput.trim() || savingTag) return;
    setSavingTag(true);
    setError("");
    try {
      await api.post(`/projects/${project.id}/tags`, { tag: newTagInput.trim() });
      setNewTagInput("");
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to add tag.");
    } finally {
      setSavingTag(false);
    }
  };

  const handleRemoveTag = async (tag: string) => {
    if (!project || savingTag) return;
    setSavingTag(true);
    setError("");
    try {
      await api.delete(`/projects/${project.id}/tags/${encodeURIComponent(tag)}`);
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to remove tag.");
    } finally {
      setSavingTag(false);
    }
  };

  const handleToggleArchive = async () => {
    if (!project || archiving) return;
    if (!project.archivedAt && !confirm(
      `Archive '${project.name}'? Containers stop and the subdomain route is removed, so the live app goes offline. Deployments, env vars, domains, databases and storage are preserved. Unarchiving does not restart the app — you redeploy after.`,
    )) return;
    setArchiving(true);
    setError("");
    setActionMsg("");
    try {
      const isArchived = Boolean(project.archivedAt);
      const res = await api.post(
        `/projects/${project.id}/${isArchived ? "unarchive" : "archive"}`,
      );
      setActionMsg(
        res.data?.message ||
          (isArchived ? "Project unarchived." : "Project archived cleanly."),
      );
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to update archive state.");
    } finally {
      setArchiving(false);
    }
  };

  const handleScaleProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || scalingBusy) return;
    if (scalingMin > scalingMax) {
      setError("Min replicas cannot be greater than max replicas.");
      return;
    }
    if (scalingTarget < scalingMin || scalingTarget > scalingMax) {
      setError(`Desired replicas (${scalingTarget}) must be between min (${scalingMin}) and max (${scalingMax}).`);
      return;
    }
    setScalingBusy(true);
    setError("");
    setActionMsg("");
    try {
      const res = await api.post(`/projects/${project.id}/scale`, {
        replicas: Number(scalingTarget),
        minReplicas: Number(scalingMin),
        maxReplicas: Number(scalingMax),
      });
      setActionMsg(
        res.data?.scaledLive
          ? `Scaled live containers to ${res.data.replicas} replica(s) behind Caddy round-robin.`
          : res.data?.message || "Replica scaling settings saved.",
      );
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to scale replicas.");
    } finally {
      setScalingBusy(false);
    }
  };

  const handleArchiveRedeploy = async (file: File | null) => {
    if (!project || !file || uploadingZip) return;
    if (!/\.zip$/i.test(file.name)) {
      setError("Only .zip archives can be deployed this way.");
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setError("That archive is larger than 100 MB.");
      return;
    }
    if (!confirm(`Deploy ${file.name} over the current production version?`)) return;
    setUploadingZip(true);
    setError("");
    setActionMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("commitMessage", `Archive update: ${file.name}`);
      await api.post(`/deployments/project/${project.id}/archive`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setActionMsg(`Uploaded '${file.name}' and queued deployment.`);
      await fetchProject();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to deploy uploaded archive.");
    } finally {
      setUploadingZip(false);
    }
  };

  const handleRotateWebhookSecret = async () => {
    if (!project || rotatingSecret) return;
    if (
      !confirm(
        "Rotate the webhook secret? The old secret stops working immediately — update it in your GitHub webhook settings or auto-deploy will fail.",
      )
    ) {
      return;
    }
    setRotatingSecret(true);
    setError("");
    try {
      await api.post(`/projects/${project.id}/webhook-secret/rotate`);
      setShowWebhookSecret(true);
      setActionMsg("Webhook secret rotated. Copy the new secret into your GitHub webhook settings now.");
      await fetchProject();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to rotate webhook secret."));
    } finally {
      setRotatingSecret(false);
    }
  };

  const latestDeploy = project?.deployments?.[0];
  // Overview status is about production: a preview building/failing must
  // not relabel the live production app.
  const latestProdDeploy = project?.deployments?.find(
    (d) => (d.environment || "PRODUCTION").toUpperCase() === "PRODUCTION",
  );
  const effectiveStatus =
    project?.archivedAt || (project?.status || "").toUpperCase() === "ARCHIVED"
      ? "ARCHIVED"
      : (project?.status || "").toUpperCase() === "STOPPED"
        ? "STOPPED"
        : (latestProdDeploy?.status ?? project?.status);
  const containerTracked = Boolean(
    project?.containerId || (project?.containerIds?.length ?? 0) > 0,
  );
  // Docker-inspect truth from the scaling endpoint: tracked containers
  // exist on paper but none is actually running.
  const knownNotRunning = Boolean(
    scalingInfo && containerTracked && scalingInfo.healthyReplicas === 0,
  );
  const st =
    knownNotRunning &&
    (effectiveStatus || "").toUpperCase() === "READY"
      ? { ...statusMeta("ERROR"), label: "NOT RUNNING" }
      : statusMeta(effectiveStatus);
  // Production URL = latest READY production deployment only. A failed,
  // queued, or preview deployment's URL is not the live app.
  const productionDeploy = project?.deployments?.find(
    (d) =>
      (d.status || "").toUpperCase() === "READY" &&
      (d.environment || "PRODUCTION").toUpperCase() === "PRODUCTION",
  );
  const liveUrl = productionDeploy?.url || "";
  const latestDeploymentAt = latestDeploy?.createdAt
    ? new Date(latestDeploy.createdAt).getTime()
    : 0;
  const envRedeployNeeded =
    envChangedSinceDeploy ||
    Boolean(
      project?.envVars?.some(
        (ev) =>
          ev.environment !== "DEVELOPMENT" &&
          ev.updatedAt &&
          new Date(ev.updatedAt).getTime() > latestDeploymentAt,
      ),
    );
  // Live means: a READY production deployment assigned a URL, a
  // container is tracked for it, the project is not stopped/archived,
  // and Docker does not report every replica down. A failed newer
  // deploy does not take the previous READY version offline.
  const isLive =
    Boolean(liveUrl) &&
    containerTracked &&
    effectiveStatus !== "STOPPED" &&
    effectiveStatus !== "ARCHIVED" &&
    !knownNotRunning;

  return (
    <ConsoleShell
      breadcrumb={project ? `projects / ${project.displayName || project.name}` : "projects"}
      projectNav={
        project
          ? {
            projectName: project.displayName || project.name,
            projectStatus: st.label,
            activeSection: activeTab,
            onSelectSection: (sec) => setActiveTab(sec as TabKey),
            sections: PROJECT_SECTIONS,
          }
          : undefined
      }
    >
      {loading ? (
        <div className="space-y-6" role="status" aria-label="Loading project">
          <div className="h-10 w-64 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-64 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
        </div>
      ) : !project ? (
        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 space-y-4">
          <p className="font-mono text-xs text-rose-400" role="alert">
            {loadStatus === 403
              ? "You do not have permission to view this project in the selected workspace. Switch workspace or ask an owner to invite you."
              : loadStatus === 404
                ? "Project not found in the selected workspace. It may have been deleted, or it belongs to another workspace."
                : error || "Project not found."}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => { setLoading(true); setError(""); void fetchProject(); }}
              className="inline-flex min-h-10 px-4 rounded-md semay-btn-primary items-center text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
            <Link
              href="/projects"
              className="inline-flex min-h-10 px-4 rounded-md semay-btn-secondary items-center text-xs font-mono"
            >
              &larr; Back to Projects
            </Link>
          </div>
        </div>
      ) : (
        <div className="space-y-8">
          {/* Header */}
          <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border font-mono text-xs ${st.badge}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                  <span>{st.label}</span>
                </span>
                <span className="font-mono text-xs px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                  {project.appType || "BACKEND"} · {project.framework}
                </span>
                {project.port && (
                  <span className="font-mono text-xs px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                    Port: {project.port}
                  </span>
                )}
                {project.healthCheckPath && project.healthCheckPath !== "/" && (
                  <span className="font-mono text-xs px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                    Health: {project.healthCheckPath}
                  </span>
                )}
              </div>

              <h1
                className="font-display font-bold tracking-tight text-[var(--text-primary)]"
                style={{
                  fontSize: "clamp(1.75rem, 3vw, 2.35rem)",
                  letterSpacing: "-0.03em",
                }}
              >
                {project.displayName || project.name}
              </h1>
              <p className="text-sm text-[var(--text-muted)]">This app: is it live, its past deploys, logs and settings. First step: check the status above — if it is not live, deploy it.</p>
              {project.displayName && project.displayName !== project.name && (
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  subdomain: {project.name}
                </p>
              )}

              {isLive ? (
                <a
                  href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-10 font-mono text-xs text-[#10B981] hover:underline break-all"
                >
                  <span>{liveUrl}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              ) : liveUrl ? (
                <p className="font-mono text-xs text-[var(--text-muted)] break-all">
                  {liveUrl} — assigned, not currently running
                  {effectiveStatus === "STOPPED"
                    ? " (project stopped)"
                    : effectiveStatus === "ARCHIVED"
                      ? " (project archived)"
                      : knownNotRunning
                        ? " (no copy of the app is running)"
                        : ""}
                  .
                </p>
              ) : (
                <p className="font-mono text-xs text-[var(--text-muted)]">
                  No live URL yet — deploy this project to get one.
                </p>
              )}
            </div>

            {canMutate ? (
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {project.archivedAt ? (
                  <span className="font-mono text-xs text-amber-400">
                    Archived — unarchive to deploy or run this project.
                  </span>
                ) : project.status === "STOPPED" ? (
                  <button
                    type="button"
                    onClick={handleStart}
                    disabled={starting}
                    className="h-9 px-3.5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{starting ? "Starting..." : "Start Application"}</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleRedeploy}
                      disabled={redeploying}
                      className="h-9 px-3.5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${redeploying ? "animate-spin" : ""}`} />
                      <span>{redeploying ? "Deploying..." : "Redeploy"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeployEnvironment("PREVIEW")}
                      disabled={redeploying}
                      className="h-9 px-3 rounded-md border border-purple-500/35 bg-[#10B981]/10 text-[#10B981] hover:bg-purple-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                      title="Deploy an isolated preview environment"
                    >
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>Deploy Preview</span>
                    </button>

                    {(latestDeploy?.status === "BUILDING" || latestDeploy?.status === "QUEUED") && (
                      <button
                        type="button"
                        onClick={() => handleCancelDeployment(latestDeploy.id)}
                        disabled={cancellingId === latestDeploy.id}
                        className="h-9 px-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{cancellingId === latestDeploy.id ? "Cancelling..." : `Cancel ${(latestDeploy.environment || "PRODUCTION").toLowerCase()} deploy`}</span>
                      </button>
                    )}

                    {(project.containerId || (project.containerIds?.length ?? 0) > 0) && (
                    <button
                      type="button"
                      onClick={handleRestart}
                      disabled={restarting}
                      title="Queue a fresh production deployment (full rebuild), not a container bounce"
                      className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-2 text-xs font-mono cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${restarting ? "animate-spin" : ""}`} />
                      <span>{restarting ? "Restarting..." : "Restart"}</span>
                    </button>
                    )}

                    {(project.containerId || (project.containerIds?.length ?? 0) > 0) && (
                    <button
                      type="button"
                      onClick={handleStop}
                      disabled={stopping}
                      className="h-9 px-3.5 rounded-md border border-amber-500/30 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>{stopping ? "Stopping..." : "Stop"}</span>
                    </button>
                    )}
                  </>
                )}

                {isOwner && (
                  <button
                    type="button"
                    onClick={handleDeleteProject}
                    disabled={deletingProject}
                    className="min-h-10 px-3.5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center gap-1.5 text-xs font-mono cursor-pointer disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            ) : (
              <span className="font-mono text-xs px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] shrink-0">
                Viewer (Read-Only)
              </span>
            )}
          </section>

          {error && (
            <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
              <button type="button" onClick={() => { setError(""); void fetchProject(); }} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
              <button type="button" onClick={() => setError("")} className="underline cursor-pointer min-h-10 px-2">Dismiss</button>
            </div>
          )}

          {project.archivedAt && (
            <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Archive className="w-4 h-4 shrink-0" />
                <span>
                  This project is archived. Containers are stopped while deployments, databases, domains, and customer data remain preserved.
                </span>
              </div>
              {canMutate && (
                <button
                  type="button"
                  disabled={archiving}
                  onClick={handleToggleArchive}
                  className="min-h-10 px-3 rounded-md border border-amber-400/50 bg-amber-500/20 text-amber-200 font-mono text-xs cursor-pointer hover:bg-amber-500/30 disabled:opacity-50"
                >
                  {archiving ? "Restoring..." : "Unarchive Project"}
                </button>
              )}
            </div>
          )}

          {actionMsg && (
            <div role="status" className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs font-mono text-[#10B981]">
              {actionMsg}
            </div>
          )}

          {/* Mobile tab bar (desktop uses left project sidebar): horizontally
              scrollable at 375px so the page itself never overflows. */}
          <div
            role="tablist"
            aria-label={"Project sections"}
            className="semay-scroll -mx-1 flex max-w-full gap-1 overflow-x-auto px-1 pb-1 lg:hidden"
            onKeyDown={(e) => {
              if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
              const idx = PROJECT_SECTIONS.findIndex((sec) => sec.id === activeTab);
              const next =
                PROJECT_SECTIONS[
                  (idx + (e.key === "ArrowRight" ? 1 : -1) + PROJECT_SECTIONS.length) %
                    PROJECT_SECTIONS.length
                ];
              setActiveTab(next.id);
              document
                .querySelector<HTMLElement>(`[data-project-tab="${next.id}"]`)
                ?.focus();
            }}
          >
            {PROJECT_SECTIONS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  data-project-tab={tab.id}
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md border px-3.5 text-xs font-medium cursor-pointer ${
                    active
                      ? "border-[#10B981]/40 bg-[#10B981]/10 text-[var(--text-primary)]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Tab 0: Overview */}
          {activeTab === "overview" && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                      Production Deployment
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      {isLive
                        ? "Live Caddy reverse-proxy endpoint and container health."
                        : liveUrl
                          ? "Production URL is assigned but the app is not currently running."
                          : "No production deployment has reached READY yet."}
                    </p>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono border ${st.badge}`}
                  >
                    <span className={`w-2 h-2 rounded-full ${st.dot}`} />
                    {isLive && st.label !== "LIVE" ? "Previous version running" : st.label}
                  </span>
                </div>

                <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-medium text-[var(--text-muted)]">
                      {isLive ? "Active Production URL" : "Production URL"}
                    </p>
                    {isLive ? (
                      <a
                        href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block break-all font-mono text-sm text-[#10B981] hover:underline"
                      >
                        {liveUrl}
                      </a>
                    ) : liveUrl ? (
                      <p className="break-all font-mono text-sm text-[var(--text-muted)]">
                        {liveUrl}
                        <span className="block font-sans text-xs mt-1">
                          Assigned by the last READY deployment, but not
                          serving now
                          {effectiveStatus === "STOPPED"
                            ? " — start the project to bring it back."
                            : effectiveStatus === "ARCHIVED"
                              ? " — the project is archived."
                              : knownNotRunning
                                ? " — no replica container is running. Redeploy or restart."
                                : "."}
                        </span>
                      </p>
                    ) : (
                      <p className="font-mono text-sm text-[var(--text-muted)]">
                        Not deployed yet — no URL assigned.
                      </p>
                    )}
                    {isLive &&
                      latestProdDeploy &&
                      productionDeploy &&
                      latestProdDeploy.id !== productionDeploy.id && (
                        <p className="text-xs text-amber-400">
                          The latest production deployment{" "}
                          {latestProdDeploy.status === "BUILDING" ||
                          latestProdDeploy.status === "QUEUED"
                            ? "is still building"
                            : `ended ${latestProdDeploy.status.toLowerCase()}`}
                          ; the previous READY version is serving this URL.
                        </p>
                      )}
                  </div>
                  {isLive && (
                    <a
                      href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold shrink-0"
                    >
                      <span>Visit Live App</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[var(--border-hairline)] text-xs">
                  <div>
                    <p className="text-[var(--text-muted)]">Git Repository</p>
                    {project.repositoryUrl ? (
                      <a
                        href={project.repositoryUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 block font-mono text-[#10B981] hover:underline truncate"
                      >
                        {project.repositoryUrl.replace(/^https:\/\/(www\.)?github\.com\//, "")}
                      </a>
                    ) : (
                      <p className="mt-1 font-mono text-[var(--text-primary)] truncate">
                        {project.sourceType === "ARCHIVE"
                          ? "ZIP archive upload"
                          : project.sourceType === "TEMPLATE"
                            ? "Starter template"
                            : "No repository linked"}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-[var(--text-muted)]">Branch</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)]">
                      {project.branch || "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[var(--text-muted)]">Framework</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)]">
                      {project.framework}
                    </p>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-[#10B981]" />
                      Project Tags
                    </span>
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      {project.sourceType === "ARCHIVE"
                        ? "Source: ZIP Archive"
                        : project.sourceType === "TEMPLATE"
                          ? "Source: Starter template"
                          : project.repositoryUrl
                            ? "Source: Git"
                            : "Source: —"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(project.tags || []).length === 0 ? (
                      <span className="text-xs text-[var(--text-muted)]">No tags yet. Add one to find this project faster.</span>
                    ) : (
                      (project.tags || []).map((t) => (
                        <span
                          key={t}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                        >
                          <span>#{t}</span>
                          {canMutate && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveTag(t)}
                              className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer min-w-8 min-h-8 inline-flex items-center justify-center"
                              aria-label={`Remove tag ${t}`}
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </span>
                      ))
                    )}
                  </div>
                  {canMutate && (
                    <form onSubmit={handleAddTag} className="flex gap-2">
                      <input
                        type="text"
                        value={newTagInput}
                        onChange={(e) => setNewTagInput(e.target.value)}
                        placeholder="Add tag (e.g. production, api)..."
                        className="h-8 flex-1 max-w-xs px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                      <button
                        type="submit"
                        disabled={savingTag || !newTagInput.trim()}
                        className="min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-mono cursor-pointer disabled:opacity-50"
                      >
                        {savingTag ? "..." : "Add Tag"}
                      </button>
                    </form>
                  )}
                </div>
              </div>

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
                <h3 className="font-display text-base font-semibold text-[var(--text-primary)]">
                  Latest Deployment
                </h3>
                {latestDeploy ? (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`inline-flex items-center gap-1.5 font-mono text-xs px-2 py-0.5 rounded border ${statusMeta(latestDeploy.status).badge}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${statusMeta(latestDeploy.status).dot}`} />
                        {statusMeta(latestDeploy.status).label}
                      </span>
                      <span className="font-mono text-xs px-2 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                        {(latestDeploy.environment || "PRODUCTION").toUpperCase()}
                        {latestDeploy.prNumber ? ` · PR #${latestDeploy.prNumber}` : ""}
                      </span>
                      {latestDeploy.branch && (
                        <span className="font-mono text-xs text-[var(--text-muted)]">
                          {latestDeploy.branch}
                        </span>
                      )}
                    </div>
                    {(latestDeploy.status === "ERROR" || latestDeploy.status === "FAILED") &&
                      latestDeploy.failureReason && (
                        <p className="font-mono text-xs text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded px-2.5 py-1.5">
                          {latestDeploy.failureReason}
                        </p>
                      )}
                    <div>
                      <p className="text-[var(--text-muted)]">Commit</p>
                      <p className="mt-0.5 font-medium text-[var(--text-primary)]">
                        {latestDeploy.commitMessage || "Manual deployment"}
                      </p>
                      <p className="font-mono text-xs text-[var(--text-muted)]">
                        {latestDeploy.commitHash?.slice(0, 7) || latestDeploy.id.slice(0, 8)}
                      </p>
                    </div>
                    <div className="flex items-center justify-between text-[var(--text-muted)]">
                      <span>Duration</span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {latestDeploy.duration ? `${latestDeploy.duration}s` : "—"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[var(--text-muted)]">
                      <span>Deployed</span>
                      <span>{formatRelativeTime(latestDeploy.createdAt)}</span>
                    </div>
                    <div className="pt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void handleSelectDeploymentLogs(latestDeploy);
                          setActiveTab("deployments");
                        }}
                        className="min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-medium cursor-pointer"
                      >
                        View Build Logs
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("logs")}
                        className="min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-medium cursor-pointer"
                      >
                        Runtime Logs
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">
                    No deployments recorded yet.
                  </p>
                )}
              </div>

              {/* Horizontal Scaling & Load Balancing Card */}
              <div className="lg:col-span-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                      <Scale className="w-4 h-4 text-[#10B981]" />
                      <span>Horizontal Scaling &amp; Load Balancing</span>
                    </h3>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Multi-replica Docker containers with Caddy load balancing and HTTP health probes.
                      {!scalingInfo && " Live replica health is unavailable right now; counts below come from the project record."}
                    </p>
                  </div>
                  {scalingInfo ? (
                    <span className={`font-mono text-xs px-2.5 py-1 rounded border ${scalingInfo.healthyReplicas > 0 ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]" : "border-rose-500/35 bg-rose-500/10 text-rose-400"}`}>
                      {scalingInfo.healthyReplicas} / {project.replicas ?? 1} Replicas Running
                    </span>
                  ) : (
                    <span className="font-mono text-xs px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                      Replica health unavailable
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[var(--text-muted)] font-mono text-xs uppercase">Per-Replica Quota</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)] font-semibold">
                      {project.cpuLimit ?? 0.5} vCPU · {project.memoryLimitMb ?? 512} MB
                    </p>
                  </div>
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[var(--text-muted)] font-mono text-xs uppercase">Total given to this app</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)] font-semibold">
                      {Math.round((project.cpuLimit ?? 0.5) * (project.replicas ?? 1) * 100) / 100} vCPU · {(project.memoryLimitMb ?? 512) * (project.replicas ?? 1)} MB
                    </p>
                  </div>
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[var(--text-muted)] font-mono text-xs uppercase">Traffic sharing</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)] font-semibold">
                      {scalingInfo?.loadBalancer
                        ? `${scalingInfo.loadBalancer.provider} (${scalingInfo.loadBalancer.policy})`
                        : "Unavailable"}
                    </p>
                  </div>
                  <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                    <p className="text-[var(--text-muted)] font-mono text-xs uppercase">Copies of the app (min–max)</p>
                    <p className="mt-1 font-mono text-[var(--text-primary)] font-semibold">
                      Min {project.minReplicas ?? 1} · Max {project.maxReplicas ?? 5}
                    </p>
                  </div>
                </div>

                {canMutate && !project.archivedAt && (
                  <form onSubmit={handleScaleProject} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end pt-2 border-t border-[var(--border-hairline)]">
                    <div className="space-y-1">
                      <label className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Desired Replicas
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={scalingTarget}
                        onChange={(e) => setScalingTarget(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1)))}
                        className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Min Replicas
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={scalingMin}
                        onChange={(e) => setScalingMin(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 1)))}
                        className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Max Replicas
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={scalingMax}
                        onChange={(e) => setScalingMax(Math.max(1, Math.min(10, parseInt(e.target.value, 10) || 5)))}
                        className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={scalingBusy || project.appType === "CRON_JOB"}
                      className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {scalingBusy ? "Scaling Replicas..." : "Apply Scaling"}
                    </button>
                  </form>
                )}

                {scalingInfo?.instances && scalingInfo.instances.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {scalingInfo.instances.map((inst) => (
                      <span
                        key={inst.containerId}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-mono text-xs ${
                          inst.running
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : "border-rose-500/35 bg-rose-500/10 text-rose-400"
                        }`}
                      >
                        <span>{inst.containerId.slice(0, 12)}</span>
                        {inst.port ? <span>:{inst.port}</span> : null}
                        <span>({inst.running ? "RUNNING" : "DOWN"})</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 1: Deployments & Live Logs */}
          {activeTab === "deployments" && (
            <div className="space-y-8">
              <DeploymentProtectionPanel projectId={project.id} canMutate={canMutate} />
              <p className="text-xs text-[var(--text-muted)] -mt-4">
                Pull requests from the connected GitHub repository get an automatic preview
                deployment, a commit status, and a PR comment with the preview link (posted with
                the project owner&apos;s linked GitHub account). Fork PRs are never auto-deployed.
                Previews are removed when the PR closes and expire after 7 days without a redeploy.
              </p>
              {canMutate && !project.archivedAt && project.status !== "STOPPED" && (
                <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                      <Upload className="w-4 h-4 text-[#10B981]" />
                      <span>Deploy a new ZIP file</span>
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Upload a validated .zip build source to trigger a deployment through the pipeline.
                    </p>
                  </div>
                  <label className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center gap-2 text-xs font-mono cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#10B981]" />
                    <span>{uploadingZip ? "Uploading ZIP..." : "Upload .zip & Deploy"}</span>
                    <input
                      type="file"
                      accept=".zip,application/zip"
                      disabled={uploadingZip}
                      className="hidden"
                      onChange={(e) => void handleArchiveRedeploy(e.target.files?.[0] || null)}
                    />
                  </label>
                </div>
              )}

              {/* Live Build Console */}
              <div className="rounded-md border border-[var(--border-hairline)] bg-[#070709] text-[#FAFAF9] overflow-hidden">
                <div className="px-4 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-[#94A3B8]">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-[#10B981]" />
                    <span className="text-[var(--text-primary)] font-medium">
                      {selectedDeploymentId && selectedDeploymentId !== latestDeploymentId
                        ? `Deployment ${selectedDeploymentId.slice(0, 8)} build logs`
                        : "Latest deployment build logs"}
                    </span>
                    {activeDeployment && (
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-mono border ${activeDeployment.environment === "PREVIEW"
                          ? "border-purple-500/35 bg-[#10B981]/10 text-[#10B981]"
                          : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          }`}
                      >
                        {activeDeployment.environment || "PRODUCTION"}
                        {activeDeployment.prNumber ? ` #PR-${activeDeployment.prNumber}` : ""}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedDeploymentId && selectedDeploymentId !== latestDeploymentId && (
                      <button
                        type="button"
                        onClick={handleSwitchToLatest}
                        className="px-2 py-1 rounded border border-white/20 text-xs text-zinc-300 hover:text-white hover:border-white/40 cursor-pointer"
                      >
                        Switch to Latest
                      </button>
                    )}
                    {canMutate && (activeDeployment?.status === "BUILDING" || activeDeployment?.status === "QUEUED") && (
                      <button
                        type="button"
                        onClick={() => handleCancelDeployment(activeDeployment.id)}
                        disabled={cancellingId === activeDeployment.id}
                        className="px-2 py-1 rounded border border-rose-500/40 bg-rose-500/20 text-xs text-rose-300 hover:bg-rose-500/30 cursor-pointer inline-flex items-center gap-1"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>{cancellingId === activeDeployment.id ? "Cancelling..." : "Cancel"}</span>
                      </button>
                    )}
                    <span>{activeDeployment ? `ID: ${activeDeployment.id.slice(0, 8)}` : "No deployments"}</span>
                    <button
                      type="button"
                      disabled={!liveLogs}
                      onClick={() => void copyValue(liveLogs, "build-logs")}
                      className="px-2 py-1 rounded border border-white/20 text-xs text-zinc-300 hover:text-white cursor-pointer disabled:opacity-50"
                    >
                      {copiedKey === "build-logs" ? "Copied" : "Copy logs"}
                    </button>
                    <button
                      type="button"
                      disabled={!liveLogs}
                      onClick={() =>
                        downloadTextFile(
                          `build-logs-${(activeDeployment?.id || "latest").slice(0, 8)}.log`,
                          liveLogs,
                        )
                      }
                      className="px-2 py-1 rounded border border-white/20 text-xs text-zinc-300 hover:text-white cursor-pointer disabled:opacity-50"
                    >
                      Download
                    </button>
                  </div>
                </div>
                <pre className="p-4 font-mono text-xs leading-relaxed max-h-80 overflow-y-auto whitespace-pre-wrap text-[#E2E8F0]">
                  {liveLogs ||
                    (project.deployments.length === 0
                      ? "> No deployments yet. Redeploy or upload a ZIP to queue the first build."
                      : activeDeployment?.status === "BUILDING" ||
                          activeDeployment?.status === "QUEUED"
                        ? "> Waiting for deployment output..."
                        : "> No build logs recorded for this deployment.")}
                </pre>
              </div>

              {/* Deployment History */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                    <History className="w-4 h-4 text-[var(--text-muted)]" />
                    <span>
                      Deployment History (
                      {project.deploymentsTotal ?? project.deployments.length})
                    </span>
                  </h2>
                  <span className="font-mono text-xs text-[var(--text-muted)]">
                    {(project.deploymentsTotal ?? 0) > project.deployments.length
                      ? `Showing the latest ${project.deployments.length} deployments; search and filters apply to these.`
                      : "Each version retains its own commit, logs, duration, and status"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={depSearch}
                    onChange={(e) => setDepSearch(e.target.value)}
                    placeholder="Search commit, branch, hash..."
                    aria-label="Search deployments"
                    className="h-10 w-full sm:w-64 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                  />
                  <label className="sr-only" htmlFor="proj-dep-status">Deployment status filter</label>
                  <select id="proj-dep-status" value={depStatusFilter} onChange={(e) => setDepStatusFilter(e.target.value)}
                    className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
                    <option value="ALL">All statuses</option>
                    <option value="READY">Ready</option>
                    <option value="BUILDING">Building</option>
                    <option value="QUEUED">Queued</option>
                    <option value="ERROR">Failed</option>
                    <option value="CANCELLED">Cancelled</option>
                    <option value="STOPPED">Stopped / expired</option>
                  </select>
                  <label className="sr-only" htmlFor="proj-dep-env">Deployment environment filter</label>
                  <select id="proj-dep-env" value={depEnvFilter} onChange={(e) => setDepEnvFilter(e.target.value)}
                    className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
                    <option value="ALL">All environments</option>
                    <option value="PRODUCTION">Production</option>
                    <option value="PREVIEW">Preview</option>
                  </select>
                </div>

                {project.deployments.length === 0 ? (
                  <p className="font-mono text-xs text-[var(--text-muted)]">
                    No deployments yet. Use Redeploy above to build and publish this app for the first time.
                  </p>
                ) : (() => {
                  const q = depSearch.trim().toLowerCase();
                  const filteredDeps = project.deployments.filter((dep) => {
                    if (depStatusFilter !== "ALL") {
                      const raw = (dep.status || "").toUpperCase();
                      const match =
                        depStatusFilter === "ERROR"
                          ? raw === "ERROR" || raw === "FAILED"
                          : raw === depStatusFilter;
                      if (!match) return false;
                    }
                    if (
                      depEnvFilter !== "ALL" &&
                      (dep.environment || "PRODUCTION").toUpperCase() !== depEnvFilter
                    ) {
                      return false;
                    }
                    if (!q) return true;
                    return [dep.commitMessage, dep.commitHash, dep.branch, dep.id]
                      .filter(Boolean)
                      .join(" ")
                      .toLowerCase()
                      .includes(q);
                  });
                  if (filteredDeps.length === 0) {
                    return (
                      <p className="font-mono text-xs text-[var(--text-muted)]">
                        No deployments match the current filters.{" "}
                        <button type="button" className="underline text-[#10B981] cursor-pointer"
                          onClick={() => { setDepSearch(""); setDepStatusFilter("ALL"); setDepEnvFilter("ALL"); }}>
                          Clear filters
                        </button>
                      </p>
                    );
                  }
                  return (
                  <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                    {filteredDeps.slice(0, depVisible).map((dep) => {
                      const dst = statusMeta(dep.status);
                      const isPreview = dep.environment === "PREVIEW";
                      const isBuilding = dep.status === "BUILDING" || dep.status === "QUEUED";
                      const isCurrentProd = !isPreview && productionDeploy?.id === dep.id;
                      const isSupersededProd =
                        !isPreview && dep.status === "READY" && !isCurrentProd;
                      const canDeploy = canMutate && !project.archivedAt && project.status !== "STOPPED";
                      return (
                        <div
                          key={dep.id}
                          className="px-4 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-xs px-2 py-0.5 rounded border ${dst.badge}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${dst.dot}`} />
                                <span>{dst.label}</span>
                              </span>

                              <span
                                className={`font-mono text-xs px-2 py-0.5 rounded border ${isPreview
                                  ? "border-purple-500/35 bg-[#10B981]/10 text-[#10B981]"
                                  : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                  }`}
                              >
                                {isPreview ? (dep.prNumber ? `PR #${dep.prNumber}` : "PREVIEW") : "PRODUCTION"}
                              </span>

                              {isCurrentProd && isLive && (
                                <span className="font-mono text-xs px-2 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]">
                                  CURRENT
                                </span>
                              )}
                              {isSupersededProd && (
                                <span className="font-mono text-xs px-2 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                                  SUPERSEDED
                                </span>
                              )}
                              <span className="text-xs text-[var(--text-primary)] font-medium truncate">
                                {dep.commitMessage || "Deployment"}
                              </span>
                            </div>

                            {(dep.status === "ERROR" || dep.status === "FAILED") && dep.failureReason && (
                              <p className="font-mono text-xs text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded px-2.5 py-1 inline-block">
                                {dep.failureReason}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-[var(--text-muted)]">
                              <span className="inline-flex items-center gap-1">
                                <GitBranch className="w-3 h-3" />
                                {dep.branch || "—"}
                              </span>
                              {dep.commitHash && (
                                <span className="bg-[var(--bg-elevated)] px-1.5 py-0.5 rounded text-xs">
                                  {dep.commitHash.slice(0, 7)}
                                </span>
                              )}
                              {dep.duration && <span>{dep.duration}s</span>}
                              <span>{new Date(dep.createdAt).toLocaleString()}</span>
                              {dep.url &&
                                dep.status === "READY" &&
                                (isPreview
                                  ? !project.archivedAt
                                  : isCurrentProd && isLive) && (
                                  <a
                                    href={dep.url.startsWith("http") ? dep.url : `https://${dep.url}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[#10B981] hover:underline"
                                  >
                                    <span>{isPreview ? "Preview link" : "Visit"}</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleSelectDeploymentLogs(dep)}
                              className={`min-h-10 px-2.5 rounded-md border font-mono text-xs cursor-pointer transition-colors ${selectedDeploymentId === dep.id
                                ? "border-[#10B981] text-[#10B981] bg-[#10B981]/10"
                                : "border-[var(--border-hairline)] semay-btn-secondary"
                                }`}
                            >
                              Logs
                            </button>

                            {canMutate && (isBuilding ? (
                              <button
                                type="button"
                                onClick={() => handleCancelDeployment(dep.id)}
                                disabled={cancellingId === dep.id}
                                className="min-h-10 px-2.5 rounded-md border border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 font-mono text-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>{cancellingId === dep.id ? "..." : "Cancel"}</span>
                              </button>
                            ) : canDeploy ? (
                              <button
                                type="button"
                                onClick={() => handleRedeployVersion(dep.id)}
                                disabled={redeployingVersionId === dep.id}
                                className="min-h-10 px-2.5 rounded-md semay-btn-secondary font-mono text-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                title="Redeploy this exact version"
                              >
                                <RotateCw
                                  className={`w-3 h-3 ${redeployingVersionId === dep.id ? "animate-spin" : ""}`}
                                />
                                <span>
                                  {redeployingVersionId === dep.id
                                    ? "..."
                                    : dep.status === "ERROR" ||
                                        dep.status === "FAILED" ||
                                        dep.status === "CANCELLED"
                                      ? "Retry"
                                      : "Redeploy"}
                                </span>
                              </button>
                            ) : null)}

                            {canDeploy && !isPreview && !isCurrentProd && dep.status === "READY" && (
                              <button
                                type="button"
                                onClick={() => handleRollback(dep.id)}
                                disabled={rollingBackId === dep.id}
                                className="min-h-10 px-2.5 rounded-md semay-btn-secondary font-mono text-xs cursor-pointer disabled:opacity-50"
                                title="Roll back production to this deployment"
                              >
                                {rollingBackId === dep.id ? "..." : "Rollback"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                    {filteredDeps.length > depVisible && (
                      <div className="py-3 text-center">
                        <button type="button" onClick={() => setDepVisible((c) => c + 15)}
                          className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                          Show more ({filteredDeps.length - depVisible} remaining)
                        </button>
                      </div>
                    )}
                  </div>
                  );
                })()}
              </div>

              {/* GitHub Webhook Info */}
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3 font-mono text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-xs uppercase tracking-wider text-[var(--text-muted)] block">
                      GitHub Auto-Deploy Webhook
                    </span>
                    <span className="text-[var(--text-primary)] break-all">{webhookUrl}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(webhookUrl, "webhook")}
                    className="min-h-10 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedKey === "webhook" ? (
                      <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedKey === "webhook" ? "Copied" : "Copy URL"}</span>
                  </button>
                </div>

                {canMutate && project.webhookSecret && (
                  <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-xs uppercase tracking-wider text-[var(--text-muted)] block">
                        Webhook Secret (HMAC-SHA256)
                      </span>
                      <span className="text-[var(--text-primary)] break-all">
                        {showWebhookSecret
                          ? project.webhookSecret
                          : "•".repeat(Math.min(28, project.webhookSecret.length))}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowWebhookSecret((prev) => !prev)}
                        className="min-h-10 px-2.5 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                        aria-label={showWebhookSecret ? "Hide webhook secret" : "Reveal webhook secret"}
                      >
                        {showWebhookSecret ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                        <span>{showWebhookSecret ? "Hide" : "Reveal"}</span>
                      </button>
                      <button
                        type="button"
                        disabled={rotatingSecret}
                        onClick={() => void handleRotateWebhookSecret()}
                        className="min-h-10 px-3 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-300 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCw className={`w-3.5 h-3.5 ${rotatingSecret ? "animate-spin" : ""}`} />
                        <span>{rotatingSecret ? "Rotating..." : "Rotate"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyValue(project.webhookSecret!, "webhook-secret")}
                        className="min-h-10 px-3 rounded-md semay-btn-secondary inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {copiedKey === "webhook-secret" ? (
                          <Check className="w-3.5 h-3.5 text-[#10B981]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedKey === "webhook-secret" ? "Copied" : "Copy Secret"}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab: Runtime Logs */}
          {activeTab === "logs" && (
            <ProjectRuntimeLogsTab projectId={project.id} canMutate={canMutate} />
          )}

          {/* Tab: Analytics */}
          {activeTab === "analytics" && (
            <ProjectAnalyticsTab projectId={project.id} canMutate={canMutate} />
          )}

          {/* Tab: Speed Insights */}
          {activeTab === "speed" && (
            <ProjectSpeedInsightsTab projectId={project.id} canMutate={canMutate} />
          )}

          {/* Tab: Storage */}
          {activeTab === "storage" && (
            <ProjectStorageTab
              projectId={project.id}
              canMutate={canMutate}
              onAttached={fetchProject}
            />
          )}

          {/* Tab: Firewall */}
          {activeTab === "firewall" && (
            <ProjectFirewallTab projectId={project.id} canMutate={canMutate} />
          )}

          {/* Tab 2: Environment & Service Linking */}
          {activeTab === "env" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 space-y-4">
                <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  Environment Variables ({project.envVars?.length || 0})
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Values are encrypted at rest and write-only in this console (secrets are never shown back).
                  Changes apply on the next deployment — redeploy after editing. To change a value, add the
                  same key and scope again; it overwrites the old one. Scoping is real: production deploys
                  inject All + Production, previews inject All + Preview (a scope-specific value wins over
                  All), so a production secret never reaches a preview container. Development values are
                  stored for local use only and are not injected into deployments. Keys starting with
                  NEXT_PUBLIC_, VITE_, PUBLIC_ or REACT_APP_ are embedded in the browser bundle — never
                  put a real secret in one.
                </p>
                {envRedeployNeeded && (
                  <div role="status" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex flex-wrap items-center justify-between gap-3">
                    <span>{"Env changes since the last deployment — the running container still uses the old values. Redeploy to apply them."}</span>
                    {canMutate && !project.archivedAt && (
                      <button
                        type="button"
                        onClick={handleRedeploy}
                        disabled={redeploying}
                        className="min-h-10 px-3 rounded-md border border-amber-400/50 bg-amber-500/20 text-amber-200 font-mono text-xs cursor-pointer hover:bg-amber-500/30 disabled:opacity-50"
                      >
                        {redeploying ? "Deploying..." : "Redeploy production"}
                      </button>
                    )}
                  </div>
                )}
                {!canMutate && (
                  <p role="note" className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
                    {"You have read-only access: env values are masked and linking is disabled for viewers."}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={envSearch}
                    onChange={(e) => setEnvSearch(e.target.value)}
                    placeholder="Search keys..."
                    aria-label="Search environment variables"
                    className="h-10 w-full sm:w-56 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                  />
                  {canMutate && (
                    <button
                      type="button"
                      aria-expanded={showBulkEnv}
                      onClick={() => setShowBulkEnv((v) => !v)}
                      className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
                    >
                      {showBulkEnv ? "Hide .env import" : "Import .env"}
                    </button>
                  )}
                  {canMutate && (
                    <button
                      type="button"
                      disabled={exportingEnv}
                      onClick={() => void handleExportEnv()}
                      className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {exportingEnv ? "Exporting..." : "Export .env.example (secrets excluded)"}
                    </button>
                  )}
                </div>
                {canMutate && showBulkEnv && (
                  <div className="space-y-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                    <label htmlFor="bulk-env" className="block text-xs font-medium text-[var(--text-primary)]">
                      Paste .env contents (KEY=value per line, # comments allowed). Imports into the scope selected in the form below.
                    </label>
                    <textarea
                      id="bulk-env"
                      value={bulkEnvText}
                      onChange={(e) => setBulkEnvText(e.target.value)}
                      rows={6}
                      spellCheck={false}
                      placeholder={"DATABASE_URL=postgres://...\nAPI_KEY=..."}
                      className="w-full px-3 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                    <button
                      type="button"
                      disabled={importingEnv || !bulkEnvText.trim()}
                      onClick={() => void handleBulkEnvImport()}
                      className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {importingEnv ? "Importing..." : "Import variables"}
                    </button>
                  </div>
                )}

                {canMutate && (
                  <form
                    onSubmit={handleAddEnvVar}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="text"
                      aria-label="Env var key"
                      value={newEnvKey}
                      onChange={(e) => setNewEnvKey(e.target.value)}
                      placeholder="KEY"
                      className="sm:w-1/4 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                    />
                    <input
                      type="password"
                      autoComplete="off"
                      aria-label="Env var value"
                      value={newEnvVal}
                      onChange={(e) => setNewEnvVal(e.target.value)}
                      placeholder="VALUE"
                      className="flex-1 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                    />
                    <select
                      aria-label="Env var scope"
                      value={newEnvEnv}
                      onChange={(e) =>
                        setNewEnvEnv(
                          e.target.value as
                            | "ALL"
                            | "DEVELOPMENT"
                            | "PRODUCTION"
                            | "PREVIEW",
                        )
                      }
                      className="h-10 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)] cursor-pointer"
                    >
                      <option value="ALL">All Environments</option>
                      <option value="DEVELOPMENT">Development Only</option>
                      <option value="PREVIEW">Preview Only</option>
                      <option value="PRODUCTION">Production Only</option>
                    </select>
                    <button
                      type="submit"
                      disabled={savingEnv}
                      className="min-h-10 px-3.5 rounded-md semay-btn-primary inline-flex items-center justify-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{savingEnv ? "Saving..." : "Add"}</span>
                    </button>
                  </form>
                )}

                <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                  {project.envVars?.length === 0 ? (
                    <p className="p-4 font-mono text-xs text-[var(--text-muted)]">
                      No environment variables configured.{canMutate ? " Add one above or import a .env file." : ""}
                    </p>
                  ) : project.envVars.filter((ev) => !envSearch.trim() || ev.key.toLowerCase().includes(envSearch.trim().toLowerCase())).length === 0 ? (
                    <p className="p-4 font-mono text-xs text-[var(--text-muted)]">
                      No variables match \u201c{envSearch.trim()}\u201d.
                    </p>
                  ) : (
                    project.envVars
                      .filter((ev) => !envSearch.trim() || ev.key.toLowerCase().includes(envSearch.trim().toLowerCase()))
                      .map((ev) => {
                      const isMaskedSecret = Boolean(ev.masked || ev.isSecret);
                      const visible = !isMaskedSecret && Boolean(showEnvValues[ev.id]);
                      return (
                        <div
                          key={ev.id}
                          className="px-4 py-3 flex items-center justify-between gap-3 font-mono text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="text-[#10B981] font-medium truncate" title={ev.key}>{ev.key}</span>
                            {/^(NEXT_PUBLIC_|VITE_|PUBLIC_|REACT_APP_)/.test(ev.key) && (
                              <span
                                title="Public-prefixed: embedded in the browser bundle, visible to every visitor"
                                className="shrink-0 px-1.5 py-0.5 rounded text-xs font-mono border border-amber-500/35 bg-amber-500/10 text-amber-400"
                              >
                                {"PUBLIC"}
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 rounded text-xs font-mono border ${ev.environment === "PRODUCTION"
                                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                                : ev.environment === "PREVIEW"
                                  ? "border-purple-500/35 bg-purple-500/10 text-purple-300"
                                  : ev.environment === "DEVELOPMENT"
                                    ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                                    : "border-zinc-500/35 bg-zinc-500/10 text-zinc-400"
                                }`}
                            >
                              {ev.environment || "ALL"}
                            </span>
                            <span className="text-[var(--text-muted)] shrink-0"> = </span>
                            <span className="text-[var(--text-primary)] truncate">
                              {isMaskedSecret
                                ? "•••••••••••• (encrypted)"
                                : visible
                                  ? ev.value || ""
                                  : "••••••••••••"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {!isMaskedSecret && (
                              <button
                                type="button"
                                aria-label={`${visible ? "Hide" : "Show"} value of ${ev.key}`}
                                aria-pressed={visible}
                                onClick={() =>
                                  setShowEnvValues((p) => ({
                                    ...p,
                                    [ev.id]: !p[ev.id],
                                  }))
                                }
                                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                              >
                                {visible ? (
                                  <EyeOff className="w-3.5 h-3.5" />
                                ) : (
                                  <Eye className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            {canMutate && (
                              <button
                                type="button"
                                aria-label={`Delete ${ev.key} (${ev.environment || "ALL"})`}
                                onClick={() =>
                                  handleDeleteEnvVar(ev.key, ev.environment)
                                }
                                className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {canMutate && (
                <div className="lg:col-span-5 space-y-6">
                  {linkLoadError && (
                    <p role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
                      {linkLoadError} Linking options below may be incomplete — reload to retry.
                    </p>
                  )}
                  {/* Connect a database */}
                  <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                      <Database className="w-4 h-4 text-[#10B981]" />
                      <span>Connect a database</span>
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Injects the database&apos;s connection string as <code className="font-mono text-[#10B981]">DATABASE_URL</code> (<code className="font-mono text-[#10B981]">REDIS_URL</code> for Redis), all environments, replacing any existing value. Applies on the next deployment. To detach, use the Storage tab.
                    </p>
                    {databases.length === 0 ? (
                      <Link
                        href="/databases/new"
                        className="inline-flex min-h-10 px-3 rounded-md semay-btn-secondary items-center text-xs font-mono"
                      >
                        + Provision Database
                      </Link>
                    ) : (
                      <div className="flex gap-2">
                        <select
                          aria-label="Database to attach"
                          value={selectedDbId}
                          onChange={(e) => setSelectedDbId(e.target.value)}
                          className="flex-1 min-w-0 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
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
                          className="min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {attachingDb ? "Attaching..." : "Attach"}
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Link Backend Service */}
                  {allProjects.length === 0 ? (
                    <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-2">
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Link Backend Service
                      </h3>
                      <p className="text-xs text-[var(--text-muted)]">
                        No other projects in this workspace yet. Create and deploy a backend service, then link it here to inject its production URL as NEXT_PUBLIC_API_URL &amp; VITE_API_URL.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
                      <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                        Link Backend Service
                      </h3>
                      <p className="text-xs text-[var(--text-muted)]">
                        Inject another service&apos;s live production URL as{" "}
                        <code className="font-mono text-[#10B981]">NEXT_PUBLIC_API_URL</code> &amp;{" "}
                        <code className="font-mono text-[#10B981]">VITE_API_URL</code> (all environments,
                        replacing existing values). The backend must already be deployed to
                        production. Redeploy this project after linking to bake the URL in.
                      </p>
                      <div className="flex gap-2">
                        <select
                          aria-label="Backend service to link"
                          value={linkTargetId}
                          onChange={(e) => setLinkTargetId(e.target.value)}
                          className="flex-1 min-w-0 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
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
                            const target = allProjects.find((p) => p.id === linkTargetId);
                            if (!confirm(
                              `Link '${target?.name || "service"}' as this project's backend? Its production URL replaces NEXT_PUBLIC_API_URL & VITE_API_URL (all environments). Redeploy this project afterwards.`,
                            )) return;
                            setLinkingService(true);
                            try {
                              const res = await api.post(
                                `/projects/${project.id}/link-service`,
                                { targetProjectId: linkTargetId },
                              );
                              setEnvChangedSinceDeploy(true);
                              setActionMsg(res.data?.message || "Service linked. Redeploy to apply.");
                              await fetchProject();
                            } catch (err: unknown) {
                              setError(getApiErrorMessage(err, "Failed to link service."));
                            } finally {
                              setLinkingService(false);
                            }
                          }}
                          className="min-h-10 px-3.5 rounded-md semay-btn-secondary text-xs font-mono cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {linkingService ? "Linking..." : "Link"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Custom Domains & SSL */}
          {activeTab === "domains" && (
            <div className="space-y-6 max-w-3xl">
              {/* Automatic Semay Domain */}
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Globe className="w-4 h-4 text-[#10B981]" />
                    {liveUrl ? (
                      <a
                        href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono text-xs font-semibold text-[var(--text-primary)] hover:text-[#10B981] hover:underline break-all"
                      >
                        {liveUrl.replace(/^https?:\/\//, "")}
                      </a>
                    ) : (
                      <span className="font-mono text-xs font-semibold text-[var(--text-muted)]">
                        No automatic domain yet
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded border font-mono text-xs ${isLive ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]" : "border-[var(--border-hairline)] text-[var(--text-muted)]"}`}>
                      {isLive ? "Active" : liveUrl ? "Assigned, not running" : "Pending deploy"}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-[var(--text-muted)]">
                    {liveUrl
                      ? `Automatic Semay domain assigned to ${project.name}`
                      : "Deploy this project and Semay assigns it an automatic domain."}
                  </p>
                </div>
                {liveUrl && (
                  <a
                    href={liveUrl.startsWith("http") ? liveUrl : `https://${liveUrl}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-10 font-mono text-xs text-[#10B981] hover:underline shrink-0"
                  >
                    <span>Visit</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {canMutate && (
                <form onSubmit={handleAddDomain} className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={newDomain}
                    onChange={(e) => setNewDomain(e.target.value)}
                    placeholder="api.your-app.example"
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
              )}

              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                {!project.domains || project.domains.length === 0 ? (
                  <p className="p-5 font-mono text-xs text-[var(--text-muted)]">
                    No custom domains attached to this project yet.
                  </p>
                ) : (
                  project.domains.map((dom) => (
                    <div key={dom.id} className="p-5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-[var(--text-primary)]">
                            <Globe className="w-4 h-4 text-[var(--text-muted)]" />
                            <span>{dom.domain}</span>
                          </span>
                          {dom.redirectTo && (
                            <span className="px-2 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 font-mono text-xs text-[#10B981]">
                              {dom.redirectStatusCode || 301} &rarr; {dom.redirectTo}
                            </span>
                          )}
                        </div>

                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border font-mono text-xs w-fit ${SSL_TONE_CLASSES[sslStatusTone(dom.sslStatus)]}`}
                        >
                          {dom.verified ? sslStatusLabel(dom.sslStatus, true) : "DNS pending"}
                        </span>
                      </div>

                      {(!dom.verified || dom.sslStatus === "PENDING_DNS" || dom.sslStatus === "FAILED") && (
                        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-muted)] space-y-1">
                          {dom.domain.endsWith(".localhost") || dom.domain.endsWith(".local") ? (
                            <p>Local dev domain — click Verify DNS to bind in Caddy. Local names get internal TLS only, never a public certificate.</p>
                          ) : (
                            <>
                              {dom.sslStatus === "PENDING_DNS" && dom.verified && (
                                <p className="text-amber-400">
                                  Ownership is verified, but no traffic record points at Semay yet, so visitors cannot reach the app and no SSL certificate can be issued. Add the traffic record below, wait for DNS, then use Connect domain.
                                </p>
                              )}
                              {dom.sslStatus === "FAILED" && dom.verified && (
                                <p className="text-amber-400">
                                  Getting the SSL certificate failed (usually DNS does not point at Semay yet, or another service in front of the domain blocks the check). Fix the records below, then use Connect domain to retry.
                                </p>
                              )}
                              {dom.isApex ? (
                                dom.aRecordTarget ? (
                                  <p>
                                    Apex (root) domain: most DNS providers cannot put a CNAME on the root. Add an A record — host{" "}
                                    <span className="text-[var(--text-primary)]">@</span> →{" "}
                                    <span className="text-[var(--text-primary)]">{dom.aRecordTarget}</span>{" "}
                                    <button
                                      type="button"
                                      onClick={() => void copyValue(dom.aRecordTarget as string, `a-${dom.id}`)}
                                      className="inline-flex items-center gap-1 min-h-9 px-2 rounded border border-[var(--border-hairline)] text-[#10B981] cursor-pointer"
                                    >
                                      {copiedKey === `a-${dom.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                      {copiedKey === `a-${dom.id}` ? "Copied" : "Copy A value"}
                                    </button>{" "}
                                    — this both routes traffic and proves ownership. You can also add www as a subdomain with a CNAME.
                                  </p>
                                ) : (
                                  <p>
                                    Apex (root) domain: most DNS providers cannot put a CNAME on the root, and Semay has not published an A-record target yet (EDGE_IPV4 is not configured on the server). Verify ownership with the TXT record below, and use a www subdomain for traffic until an A-record target exists.
                                  </p>
                                )
                              ) : dom.expectedTarget ? (
                                <p>
                                  Point traffic with a CNAME — host{" "}
                                  <span className="text-[var(--text-primary)]">{dom.domain}</span> →{" "}
                                  <span className="text-[var(--text-primary)]">{dom.expectedTarget}</span>{" "}
                                  <button
                                    type="button"
                                    onClick={() => void copyValue(dom.expectedTarget as string, `cname-${dom.id}`)}
                                    className="inline-flex items-center gap-1 min-h-9 px-2 rounded border border-[var(--border-hairline)] text-[#10B981] cursor-pointer"
                                  >
                                    {copiedKey === `cname-${dom.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                    {copiedKey === `cname-${dom.id}` ? "Copied" : "Copy CNAME target"}
                                  </button>
                                  {dom.aRecordTarget ? (
                                    <> (or an A record → <span className="text-[var(--text-primary)]">{dom.aRecordTarget}</span>)</>
                                  ) : null}
                                  . A CNAME/A record both routes traffic and proves ownership.
                                </p>
                              ) : (
                                <p>The API did not return a DNS traffic target for this domain — use the TXT record below to verify ownership, or reload.</p>
                              )}
                              {!dom.verified && (
                                <>
                                  <p>
                                    Or verify ownership only with a TXT record at host{" "}
                                    <span className="text-[var(--text-primary)]">_semay.{dom.domain}</span> — note TXT alone does not route traffic or enable TLS; you still need the CNAME/A record above for visitors.
                                  </p>
                                  {dom.verificationToken ? (
                                    <p className="flex flex-wrap items-center gap-2">
                                      <span className="text-[var(--text-primary)] break-all">{dom.verificationToken}</span>
                                      <button
                                        type="button"
                                        onClick={() => void copyValue(dom.verificationToken as string, `txt-${dom.id}`)}
                                        className="inline-flex items-center gap-1 min-h-9 px-2 rounded border border-[var(--border-hairline)] text-[#10B981] cursor-pointer"
                                      >
                                        {copiedKey === `txt-${dom.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                        {copiedKey === `txt-${dom.id}` ? "Copied" : "Copy TXT value"}
                                      </button>
                                    </p>
                                  ) : (
                                    <p>Verification token is hidden for read-only VIEWER access; an Owner or Developer can see it.</p>
                                  )}
                                </>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {editingRedirectDomainId === dom.id && (
                        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                          <input
                            type="text"
                            value={redirectTargetInput}
                            onChange={(e) => setRedirectTargetInput(e.target.value)}
                            placeholder="www.your-app.example or https://app.example.com"
                            className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                          />
                          <select
                            value={redirectStatusInput}
                            onChange={(e) =>
                              setRedirectStatusInput(Number(e.target.value) === 302 ? 302 : 301)
                            }
                            aria-label="HTTP redirect status"
                            className="h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                          >
                            <option value={301}>301 Permanent</option>
                            <option value={302}>302 Temporary</option>
                          </select>
                          <button
                            type="button"
                            disabled={savingRedirect || !redirectTargetInput.trim()}
                            onClick={async () => {
                              setSavingRedirect(true);
                              setError("");
                              try {
                                await api.post(`/domains/${dom.id}/redirect`, {
                                  targetDomain: redirectTargetInput.trim(),
                                  statusCode: redirectStatusInput,
                                });
                                setActionMsg(
                                  `Redirect ${redirectStatusInput} configured: ${dom.domain} -> ${redirectTargetInput.trim()}`,
                                );
                                setEditingRedirectDomainId(null);
                                await fetchProject();
                              } catch (err: unknown) {
                                setError(getApiErrorMessage(err, "Failed to configure redirect."));
                              } finally {
                                setSavingRedirect(false);
                              }
                            }}
                            className="h-9 px-3 rounded semay-btn-primary font-mono text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {savingRedirect ? "Saving..." : "Save"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRedirectDomainId(null)}
                            className="h-9 px-3 rounded border border-[var(--border-hairline)] font-mono text-xs text-[var(--text-muted)] cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}

                      {canMutate && (
                        <div className="flex flex-wrap items-center gap-3 font-mono text-xs">
                          {!dom.verified && (
                            <button
                              type="button"
                              disabled={domainActionId === dom.id}
                              onClick={async () => {
                                setDomainActionId(dom.id);
                                setError("");
                                try {
                                  const res = await api.post(`/domains/${dom.id}/verify`);
                                  const ssl = (res.data?.sslStatus || "").toUpperCase();
                                  if (ssl === "PENDING_PROXY") {
                                    setError(
                                      `DNS verified for '${dom.domain}', but Semay could not connect the domain yet (the app may not be deployed, or the server could not be reached). Deploy, then use Connect domain.`,
                                    );
                                  } else if (ssl === "PENDING_DNS") {
                                    setError(
                                      `Ownership verified for '${dom.domain}' via TXT, but no CNAME/A record points traffic at Semay yet — visitors cannot reach the app and TLS cannot be issued until you add it.`,
                                    );
                                  } else if (ssl === "PROVISIONING") {
                                    setActionMsg(`DNS verified for '${dom.domain}'. TLS certificate is still provisioning.`);
                                  } else {
                                    setActionMsg(`DNS verified for '${dom.domain}' (${sslStatusLabel(ssl, true)}).`);
                                  }
                                  await fetchProject();
                                } catch (err) {
                                  setError(getApiErrorMessage(err, "Verification failed."));
                                } finally {
                                  setDomainActionId(null);
                                }
                              }}
                              className="text-[#10B981] hover:underline cursor-pointer min-h-10 px-1 disabled:opacity-50"
                            >
                              {domainActionId === dom.id ? "Verifying…" : "Verify DNS"}
                            </button>
                          )}
                          {dom.verified && (
                            <button
                              type="button"
                              disabled={domainActionId === dom.id}
                              onClick={async () => {
                                setDomainActionId(dom.id);
                                setError("");
                                try {
                                  const res = await api.post(`/domains/${dom.id}/sync`);
                                  if (res.data?.proxySynced) {
                                    setActionMsg(`Synced Caddy route for '${dom.domain}'.`);
                                  } else {
                                    setError(`Caddy did not confirm route sync for '${dom.domain}' — traffic may not reach the app yet.`);
                                  }
                                  await fetchProject();
                                } catch (err) {
                                  setError(getApiErrorMessage(err, "Failed to sync route."));
                                } finally {
                                  setDomainActionId(null);
                                }
                              }}
                              className="text-[#10B981] hover:underline cursor-pointer min-h-10 px-1 disabled:opacity-50"
                            >
                              {domainActionId === dom.id ? "Connecting…" : "Connect domain"}
                            </button>
                          )}
                          {dom.verified && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingRedirectDomainId(dom.id);
                                setRedirectTargetInput(dom.redirectTo || "");
                                setRedirectStatusInput(dom.redirectStatusCode === 302 ? 302 : 301);
                              }}
                              className="text-[#10B981] hover:underline cursor-pointer"
                            >
                              {dom.redirectTo ? "Edit Redirect" : "Configure Redirect"}
                            </button>
                          )}
                          {dom.redirectTo && (
                            <button
                              type="button"
                              disabled={savingRedirect}
                              onClick={async () => {
                                if (!confirm(`Clear the redirect on '${dom.domain}' and restore app routing?`)) return;
                                setSavingRedirect(true);
                                try {
                                  await api.delete(`/domains/${dom.id}/redirect`);
                                  setActionMsg(`Cleared redirect on '${dom.domain}'.`);
                                  await fetchProject();
                                } catch (err: unknown) {
                                  setError(getApiErrorMessage(err, "Failed to clear redirect."));
                                } finally {
                                  setSavingRedirect(false);
                                }
                              }}
                              className="text-amber-400 hover:underline cursor-pointer disabled:opacity-50"
                            >
                              Clear Redirect
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={domainActionId === dom.id}
                            onClick={async () => {
                              if (!confirm(`Remove custom domain '${dom.domain}'? Traffic to it will stop routing to this project.`)) return;
                              setDomainActionId(dom.id);
                              setError("");
                              try {
                                await api.delete(`/domains/${dom.id}`);
                                setActionMsg(`Removed custom domain '${dom.domain}'.`);
                                await fetchProject();
                              } catch (err) {
                                setError(getApiErrorMessage(err, "Failed to remove domain."));
                              } finally {
                                setDomainActionId(null);
                              }
                            }}
                            className="text-rose-400 hover:underline cursor-pointer ml-auto min-h-10 px-1 disabled:opacity-50"
                          >
                            {domainActionId === dom.id ? "Removing…" : "Remove"}
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Application Settings */}
          {activeTab === "settings" && (
            <div className="space-y-6 max-w-3xl">
            <form
              onSubmit={handleSaveSettings}
              onChange={() => {
                settingsDirtyRef.current = true;
              }}
              className="space-y-6"
            >
              <fieldset disabled={!canMutate} className="space-y-6 min-w-0 border-0 p-0 m-0">
              <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6">
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                    <Settings className="w-4 h-4 text-[#10B981]" />
                    <span>Application Configuration</span>
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Manage service parameters, build commands, execution runtime, and compute resources.
                    Build, runtime, resource, and port changes apply on the next deployment.
                    Service Name is your subdomain: renaming it changes your automatic URL —
                    the old URL stops working and custom domains must be re-verified.
                    Display Name is only a label and is safe to change anytime.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="setting-display-name" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      {"Display Name"}
                    </label>
                    <input
                      id="setting-display-name"
                      type="text"
                      value={settingDisplayName}
                      onChange={(e) => setSettingDisplayName(e.target.value)}
                      maxLength={150}
                      placeholder={project.name}
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                    />
                    <span className="text-xs text-[var(--text-muted)]">{"Human label shown in the console. Changing it does not change your URL."}</span>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="setting-name" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Service Name (subdomain)
                    </label>
                    <input
                      id="setting-name"
                      type="text"
                      value={settingName}
                      onChange={(e) => setSettingName(e.target.value)}
                      required
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                    />
                    <span className="text-xs text-[var(--text-muted)]">2–63 lowercase letters, numbers, hyphens. Renaming changes your URL.</span>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="setting-branch" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Deployment Branch
                    </label>
                    <input
                      id="setting-branch"
                      type="text"
                      value={settingBranch}
                      onChange={(e) => setSettingBranch(e.target.value)}
                      placeholder="main"
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label htmlFor="setting-framework" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Framework Preset
                    </label>
                    <select
                      id="setting-framework"
                      value={settingFramework}
                      onChange={(e) => setSettingFramework(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                    >
                      <option value="nextjs">Next.js</option>
                      <option value="react">React (Vite/CRA)</option>
                      <option value="vue">Vue.js</option>
                      <option value="angular">Angular</option>
                      <option value="nodejs">Node.js (Generic)</option>
                      <option value="express">Express.js</option>
                      <option value="nestjs">NestJS</option>
                      <option value="fastapi">FastAPI (Python)</option>
                      <option value="django">Django (Python)</option>
                      <option value="python">Python (Script)</option>
                      <option value="laravel">Laravel (PHP)</option>
                      <option value="php">PHP (Apache)</option>
                      <option value="springboot">Java (Spring Boot)</option>
                      <option value="java">Java (Maven/Gradle)</option>
                      <option value="go">Go (Golang)</option>
                      <option value="dotnet">.NET / ASP.NET Core</option>
                      <option value="static">Static Website (HTML/CSS)</option>
                      <option value="docker">Custom Dockerfile</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="setting-app-type" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Runtime Architecture
                    </label>
                    <select
                      id="setting-app-type"
                      value={settingAppType}
                      onChange={(e) => setSettingAppType(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                    >
                      <option value="BACKEND">BACKEND (Node, APIs, Python)</option>
                      <option value="FRONTEND_STATIC">FRONTEND_STATIC (Nginx SPA)</option>
                      <option value="FULLSTACK_SSR">FULLSTACK_SSR (Next.js SSR)</option>
                      <option value="DOCKER">DOCKER (Custom Dockerfile)</option>
                      <option value="WORKER">WORKER (Background Worker Process)</option>
                      <option value="CRON_JOB">CRON_JOB (long-running job — use Scheduled Jobs for cron)</option>
                    </select>
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-[#10B981]" />
                    <span>Networking, Health Checks &amp; Auto-Restart</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="space-y-1">
                      <label htmlFor="setting-port" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Container Port
                      </label>
                      <input
                      id="setting-port"
                        type="number"
                        value={settingPort}
                        onChange={(e) => setSettingPort(parseInt(e.target.value, 10) || 3000)}
                        placeholder="3000"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                      <span className="text-xs text-[var(--text-muted)]">App listening port (e.g. 3000, 8000)</span>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="setting-health" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Health Check Path
                      </label>
                      <input
                      id="setting-health"
                        type="text"
                        value={settingHealthCheckPath}
                        onChange={(e) => setSettingHealthCheckPath(e.target.value)}
                        placeholder="/ or /health"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                      <span className="text-xs text-[var(--text-muted)]">HTTP readiness endpoint</span>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="setting-restart" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Restart Policy
                      </label>
                      <select
                      id="setting-restart"
                        value={settingRestartPolicy}
                        onChange={(e) => setSettingRestartPolicy(e.target.value)}
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      >
                        <option value="unless-stopped">Unless Stopped (Always restart on failure)</option>
                        <option value="on-failure">On Failure (Restart up to 5 times)</option>
                        <option value="always">Always Restart</option>
                        <option value="no">Never Restart Automatically</option>
                      </select>
                      <span className="text-xs text-[var(--text-muted)]">Failure recovery behavior</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="setting-runtime" className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                    Runtime Version
                  </label>
                  <select
                      id="setting-runtime"
                    value={settingRuntimeVersion}
                    onChange={(e) => setSettingRuntimeVersion(e.target.value)}
                    className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                  >
                    <option value="node:20">Node.js 20 (LTS)</option>
                    <option value="node:22">Node.js 22 (Current)</option>
                    <option value="node:18">Node.js 18</option>
                    <option value="python:3.11">Python 3.11</option>
                    <option value="python:3.12">Python 3.12</option>
                    <option value="python:3.10">Python 3.10</option>
                    <option value="php:8.3">PHP 8.3 (Apache + Composer)</option>
                    <option value="php:8.2">PHP 8.2 (Apache + Composer)</option>
                    <option value="php:8.4">PHP 8.4 (Apache + Composer)</option>
                    <option value="java:21">Java 21 LTS (Eclipse Temurin)</option>
                    <option value="java:17">Java 17 LTS (Eclipse Temurin)</option>
                    <option value="java:23">Java 23 (Eclipse Temurin)</option>
                    <option value="go:1.23">Go 1.23 (Alpine)</option>
                    <option value="go:1.22">Go 1.22 (Alpine)</option>
                    <option value="go:1.24">Go 1.24 (Alpine)</option>
                    <option value="dotnet:8.0">.NET 8.0 LTS (ASP.NET Core)</option>
                    <option value="dotnet:9.0">.NET 9.0 (ASP.NET Core)</option>
                  </select>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-[var(--text-primary)]">
                    Build &amp; Execution Commands
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <label htmlFor="setting-install" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Install Command
                      </label>
                      <input
                      id="setting-install"
                        type="text"
                        value={settingInstallCmd}
                        onChange={(e) => setSettingInstallCmd(e.target.value)}
                        placeholder="npm install"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="setting-build" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Build Command
                      </label>
                      <input
                      id="setting-build"
                        type="text"
                        value={settingBuildCmd}
                        onChange={(e) => setSettingBuildCmd(e.target.value)}
                        placeholder="npm run build"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="setting-start" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Start Command
                      </label>
                      <input
                      id="setting-start"
                        type="text"
                        value={settingStartCmd}
                        onChange={(e) => setSettingStartCmd(e.target.value)}
                        placeholder="npm start or uvicorn main:app"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="setting-output" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Output Directory
                      </label>
                      <input
                      id="setting-output"
                        type="text"
                        value={settingOutputDir}
                        onChange={(e) => setSettingOutputDir(e.target.value)}
                        placeholder="dist or .next"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <label htmlFor="setting-root" className="block font-mono text-xs uppercase text-[var(--text-muted)]">
                        Root Directory
                      </label>
                      <input
                      id="setting-root"
                        type="text"
                        value={settingRootDir}
                        onChange={(e) => setSettingRootDir(e.target.value)}
                        placeholder="./"
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
                  <h3 className="font-mono text-xs uppercase tracking-wider text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    <Cpu className="w-3.5 h-3.5 text-[#10B981]" />
                    <span>Compute Resource Allocation</span>
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <span className="text-xs font-mono text-[var(--text-muted)]">vCPU Limit:</span>
                      <select
                        value={settingCpuLimit}
                        onChange={(e) => setSettingCpuLimit(parseFloat(e.target.value))}
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      >
                        <option value={0.25}>0.25 vCPU (Economy)</option>
                        <option value={0.5}>0.5 vCPU (Standard)</option>
                        <option value={1.0}>1.0 vCPU (Pro)</option>
                        <option value={2.0}>2.0 vCPU (High Performance)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <span className="text-xs font-mono text-[var(--text-muted)]">Memory (RAM) Limit:</span>
                      <select
                        value={settingMemoryLimitMb}
                        onChange={(e) => setSettingMemoryLimitMb(parseInt(e.target.value, 10))}
                        className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                      >
                        <option value={256}>256 MB RAM</option>
                        <option value={512}>512 MB RAM (Standard)</option>
                        <option value={1024}>1024 MB (1 GB) RAM</option>
                        <option value={2048}>2048 MB (2 GB) RAM</option>
                        <option value={4096}>4096 MB (4 GB) RAM</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-end gap-3">
                  {canMutate ? (
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="h-10 px-5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{savingSettings ? "Saving Settings..." : "Save Settings"}</span>
                    </button>
                  ) : (
                    <span className="font-mono text-xs text-[var(--text-muted)]">
                      Only Workspace Owners and Developers can modify application settings.
                    </span>
                  )}
                </div>
              </div>
              </fieldset>
            </form>

            {canMutate && (
              <section
                aria-label={"Danger Zone"}
                className="rounded-md border border-rose-500/35 bg-[var(--bg-surface)] p-6 space-y-5"
              >
                <h2 className="font-display text-sm font-semibold text-rose-400 inline-flex items-center gap-2">
                  <AlertCircle className="w-4 h-4" />
                  <span>{"Danger Zone"}</span>
                </h2>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <p className="text-xs text-[var(--text-muted)] max-w-xl">
                    {"Archive stops containers and removes the subdomain route. Deployments, env vars, domains, databases, and storage are preserved; unarchiving does not restart the app — redeploy after."}
                  </p>
                  <button
                    type="button"
                    disabled={archiving}
                    onClick={handleToggleArchive}
                    className="min-h-10 shrink-0 px-4 rounded-md border border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 inline-flex items-center justify-center gap-2 text-xs font-mono cursor-pointer disabled:opacity-50"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>
                      {archiving
                        ? "Updating..."
                        : project.archivedAt
                          ? "Unarchive Project"
                          : "Archive Project"}
                    </span>
                  </button>
                </div>
                <div className="border-t border-[var(--border-hairline)] pt-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <p className="text-xs text-[var(--text-muted)] max-w-xl">
                    {"Delete permanently removes this project, its deployments, env vars, custom domains, metrics, and uploaded archives, and stops its containers. Managed databases, storage buckets, and persistent volumes are NOT deleted — remove those separately if you no longer need them. This cannot be undone."}
                    {!isOwner && (
                      <span className="block pt-1 text-amber-300">{"Only the workspace owner can delete a project. You can stop or archive it."}</span>
                    )}
                  </p>
                  <button
                    type="button"
                    disabled={!isOwner || deletingProject}
                    onClick={handleDeleteProject}
                    title={isOwner ? undefined : "Only the workspace owner can delete a project. You can stop or archive it."}
                    className="min-h-10 shrink-0 px-4 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 inline-flex items-center justify-center gap-2 text-xs font-mono cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{deletingProject ? "Deleting..." : "Delete Project"}</span>
                  </button>
                </div>
              </section>
            )}
            </div>
          )}
        </div>
      )}
    </ConsoleShell>
  );
}
