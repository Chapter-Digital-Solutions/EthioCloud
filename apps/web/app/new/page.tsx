"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  GitBranch,
  Plus,
  Trash2,
  AlertCircle,
  Search,
  Sparkles,
  Cpu,
  Server,
  Layers,
  Database,
  GitFork,
  Link2,
  Upload,
  FileArchive,
  Tag,
} from "lucide-react";
import { api, clearClientSessionStorage } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { useOrgRole } from "../../hooks/useOrgRole";
import { getApiErrorMessage } from "../../lib/api";
import {
  PROJECT_NAME_RE,
  slugifyProjectName,
  isQuotaOrSpendError,
} from "../../components/dashboard/shared";

interface Repository {
  id: string;
  name: string;
  fullName: string;
  url: string;
  defaultBranch: string;
  description: string;
  updatedAt: string;
  isPrivate?: boolean;
}

interface EnvVar {
  key: string;
  value: string;
}

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

const APP_TYPES = [
  { id: "BACKEND", label: "BACKEND", desc: "Node, NestJS, APIs, Python" },
  { id: "FRONTEND_STATIC", label: "FRONTEND_STATIC", desc: "Vite, React, Vue, Angular SPA" },
  { id: "FULLSTACK_SSR", label: "FULLSTACK_SSR", desc: "Next.js SSR" },
  { id: "DOCKER", label: "DOCKER", desc: "Custom Dockerfile" },
] as const;

const FRAMEWORKS = [
  { id: "nextjs", label: "Next.js", defaultAppType: "FULLSTACK_SSR", install: "npm install", build: "npm run build", start: "npm start", out: ".next", runtime: "node:20", port: "3000" },
  { id: "react", label: "React (Vite/CRA)", defaultAppType: "FRONTEND_STATIC", install: "npm install", build: "npm run build", start: "", out: "dist", runtime: "node:20", port: "3000" },
  { id: "vue", label: "Vue.js", defaultAppType: "FRONTEND_STATIC", install: "npm install", build: "npm run build", start: "", out: "dist", runtime: "node:20", port: "3000" },
  { id: "angular", label: "Angular", defaultAppType: "FRONTEND_STATIC", install: "npm install", build: "npm run build", start: "", out: "dist", runtime: "node:20", port: "3000" },
  { id: "nodejs", label: "Node.js (Generic)", defaultAppType: "BACKEND", install: "npm install", build: "npm run build", start: "npm start", out: "dist", runtime: "node:20", port: "3000" },
  { id: "express", label: "Express.js", defaultAppType: "BACKEND", install: "npm install", build: "", start: "node index.js", out: "", runtime: "node:20", port: "3000" },
  { id: "nestjs", label: "NestJS", defaultAppType: "BACKEND", install: "npm install", build: "npm run build", start: "npm run start:prod", out: "dist", runtime: "node:20", port: "3000" },
  { id: "fastapi", label: "FastAPI (Python)", defaultAppType: "BACKEND", install: "pip install -r requirements.txt", build: "", start: "uvicorn main:app --host 0.0.0.0 --port 3000", out: "", runtime: "python:3.11", port: "3000" },
  { id: "django", label: "Django (Python)", defaultAppType: "BACKEND", install: "pip install -r requirements.txt", build: "", start: "python manage.py runserver 0.0.0.0:3000", out: "", runtime: "python:3.11", port: "3000" },
  { id: "python", label: "Python (Script)", defaultAppType: "BACKEND", install: "pip install -r requirements.txt", build: "", start: "python main.py", out: "", runtime: "python:3.11", port: "3000" },
  { id: "laravel", label: "Laravel (PHP)", defaultAppType: "BACKEND", install: "composer install --no-dev --optimize-autoloader --no-interaction", build: "", start: "", out: "public", runtime: "php:8.3", port: "8080" },
  { id: "php", label: "PHP (Apache)", defaultAppType: "BACKEND", install: "composer install --no-dev --optimize-autoloader --no-interaction", build: "", start: "", out: ".", runtime: "php:8.3", port: "8080" },
  { id: "springboot", label: "Java (Spring Boot)", defaultAppType: "BACKEND", install: "", build: "./mvnw -B -DskipTests clean package", start: "", out: "", runtime: "java:21", port: "8080" },
  { id: "java", label: "Java (Maven/Gradle)", defaultAppType: "BACKEND", install: "", build: "mvn -B -DskipTests clean package", start: "", out: "", runtime: "java:21", port: "8080" },
  { id: "go", label: "Go (Golang)", defaultAppType: "BACKEND", install: "go mod download", build: "CGO_ENABLED=0 GOOS=linux go build -ldflags=\"-s -w\" -o /out/server .", start: "/app/server", out: "", runtime: "go:1.23", port: "8080" },
  { id: "dotnet", label: ".NET / ASP.NET Core", defaultAppType: "BACKEND", install: "dotnet restore", build: "dotnet publish -c Release -o /app/publish --no-restore", start: "", out: "", runtime: "dotnet:8.0", port: "8080" },
  { id: "static", label: "Static Website (HTML/CSS)", defaultAppType: "FRONTEND_STATIC", install: "", build: "", start: "", out: ".", runtime: "node:20", port: "80" },
  { id: "docker", label: "Custom Dockerfile", defaultAppType: "DOCKER", install: "", build: "", start: "", out: "", runtime: "node:20", port: "3000" },
] as const;

const STARTER_TEMPLATES = [
  {
    id: "tpl-nextjs",
    slug: "semay-nextjs",
    title: "Next.js Fullstack",
    badge: "FULLSTACK_SSR",
    desc: "App Router starter with server rendering and automatic Caddy TLS.",
    framework: "nextjs",
    appType: "FULLSTACK_SSR",
    installCommand: "npm install",
    buildCommand: "npm run build",
    startCommand: "npm start",
    outputDirectory: ".next",
    runtimeVersion: "node:20",
  },
  {
    id: "tpl-node",
    slug: "semay-node-api",
    title: "Node.js REST API",
    badge: "BACKEND",
    desc: "Lightweight Express HTTP service with /health probe & JSON endpoints.",
    framework: "express",
    appType: "BACKEND",
    installCommand: "npm install",
    buildCommand: "",
    startCommand: "node index.js",
    outputDirectory: "",
    runtimeVersion: "node:20",
  },
  {
    id: "tpl-static",
    slug: "semay-static-site",
    title: "Static Landing Site",
    badge: "FRONTEND_STATIC",
    desc: "Zero-config HTML/CSS/JS bundle served on hardened Nginx edge.",
    framework: "static",
    appType: "FRONTEND_STATIC",
    installCommand: "",
    buildCommand: "",
    startCommand: "",
    outputDirectory: ".",
    runtimeVersion: "node:20",
  },
] as const;

export default function NewProject() {
  const { canMutate } = useOrgRole();
  const [repos, setRepos] = useState<Repository[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [reposError, setReposError] = useState("");
  const [repoSearch, setRepoSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<Repository | null>(null);
  const [sourceMode, setSourceMode] = useState<"github" | "manual" | "archive">("github");
  const [manualRepoUrl, setManualRepoUrl] = useState("");
  const [archiveFile, setArchiveFile] = useState<File | null>(null);
  const [archiveDetectNote, setArchiveDetectNote] = useState("");

  const [projectName, setProjectName] = useState("");
  const [framework, setFramework] = useState("nextjs");
  const [appType, setAppType] = useState("FULLSTACK_SSR");
  const [branch, setBranch] = useState("main");
  const [branches, setBranches] = useState<string[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [detecting, setDetecting] = useState(false);

  const [showBuildOverrides, setShowBuildOverrides] = useState(false);
  const [buildCommand, setBuildCommand] = useState("npm run build");
  const [installCommand, setInstallCommand] = useState("npm install");
  const [startCommand, setStartCommand] = useState("npm start");
  const [outputDir, setOutputDir] = useState(".next");
  const [rootDir, setRootDir] = useState("");
  const [runtimeVersion, setRuntimeVersion] = useState("node:20");
  const [port, setPort] = useState("3000");

  const [cpuLimit, setCpuLimit] = useState(0.5);
  const [memoryLimitMb, setMemoryLimitMb] = useState(512);
  const [replicas, setReplicas] = useState(1);
  const [tagsInput, setTagsInput] = useState("");

  const [envVars, setEnvVars] = useState<EnvVar[]>([]);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const [dbMode, setDbMode] = useState<"none" | "existing" | "new">("none");
  const [existingDatabases, setExistingDatabases] = useState<
    Array<{ id: string; name: string; type: string }>
  >([]);
  const [selectedDbId, setSelectedDbId] = useState("");
  const [newDbName, setNewDbName] = useState("");
  const [newDbType, setNewDbType] = useState<"POSTGRES" | "REDIS" | "MYSQL" | "MONGODB">("POSTGRES");

  const [submitting, setSubmitting] = useState(false);
  const [deployingTemplate, setDeployingTemplate] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [quotaError, setQuotaError] = useState(false);
  const [spendWarning, setSpendWarning] = useState("");
  const [createdDbId, setCreatedDbId] = useState("");
  const [templateName, setTemplateName] = useState("");
  const [pendingTemplate, setPendingTemplate] = useState<{
    tpl: (typeof STARTER_TEMPLATES)[number];
    name: string;
  } | null>(null);
  const [dbLoadError, setDbLoadError] = useState("");
  const [detectNote, setDetectNote] = useState("");

  useEffect(() => {
    if (!pendingTemplate) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPendingTemplate(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingTemplate]);

  const loadRepos = async () => {
    const token = localStorage.getItem("user");
    if (!token) {
      window.location.href = "/login";
      return;
    }
    setLoadingRepos(true);
    setReposError("");
    try {
      const res = await api.get("/github/repositories");
      if (res.data && Array.isArray(res.data.repositories)) {
        setRepos(res.data.repositories);
        setIsConnected(Boolean(res.data.connected));
        setNeedsReconnect(Boolean(res.data.needsReconnect));
      } else if (Array.isArray(res.data)) {
        setRepos(res.data);
        setIsConnected(true);
      }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        clearClientSessionStorage();
        window.location.href = "/login";
        return;
      }
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setReposError(msg || "Could not load your GitHub repositories. Check your connection and try again.");
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tplName = params.get("name");
    const tplFramework = params.get("framework") || params.get("template");
    const tplAppType = params.get("appType");
    const tplInstall = params.get("installCommand");
    const tplBuild = params.get("buildCommand");
    const tplStart = params.get("startCommand");
    const tplOutput = params.get("outputDirectory");
    const tplRuntime = params.get("runtimeVersion");
    const tplPort = params.get("port");

    if (tplName) setProjectName(tplName);
    if (tplFramework) setFramework(tplFramework);
    if (tplAppType) setAppType(tplAppType);
    if (tplInstall !== null) setInstallCommand(tplInstall);
    if (tplBuild !== null) setBuildCommand(tplBuild);
    if (tplStart !== null) setStartCommand(tplStart);
    if (tplOutput !== null) setOutputDir(tplOutput);
    if (tplRuntime) setRuntimeVersion(tplRuntime);
    if (tplPort) setPort(tplPort);
    if (tplName || tplFramework || tplAppType) {
      setShowBuildOverrides(true);
    }

    const oauthErrParam = params.get("oauth_error");
    const oauthLinkedParam = params.get("oauth_linked");
    if (oauthErrParam) {
      setError(oauthErrParam);
    }
    if (oauthErrParam || oauthLinkedParam) {
      window.history.replaceState({}, "", "/new");
    }

    void loadRepos();
    api
      .get("/databases")
      .then((dbRes) => {
        if (Array.isArray(dbRes.data)) {
          setExistingDatabases(dbRes.data);
          if (dbRes.data.length > 0) {
            setSelectedDbId(dbRes.data[0].id);
          }
        }
      })
      .catch((err) => {
        setDbLoadError(getApiErrorMessage(err, "Could not load existing databases."));
      });
    api
      .get("/billing/spend-guard")
      .then((res) => {
        const g = res.data;
        if (g?.status === "exceeded") {
          setSpendWarning(
            `Birr Spend Guard cap reached (${g.spentEtb?.toLocaleString()} / ${g.monthlyCapEtb?.toLocaleString()} ETB) — creating a new project will be blocked until the cap is raised or the period resets.`,
          );
        } else if (g?.status === "warning") {
          setSpendWarning(
            `Birr Spend Guard warning: ${g.spentEtb?.toLocaleString()} / ${g.monthlyCapEtb?.toLocaleString()} ETB spent this period.`,
          );
        }
      })
      .catch(() => {});
  }, []);

  const handleConnectGitHub = async () => {
    try {
      await api.get("/auth/profile");
    } catch {}
    window.location.href = `${API_URL}/auth/github?mode=link&next=/new`;
  };

  const handleSelectRepo = async (repo: Repository) => {
    setSourceMode("github");
    setSelectedRepo(repo);
    setProjectName(repo.name);
    setBranch(repo.defaultBranch || "main");

    // Fetch branches
    setLoadingBranches(true);
    try {
      const res = await api.get(`/github/branches?repo=${encodeURIComponent(repo.fullName)}`);
      if (Array.isArray(res.data) && res.data.length > 0) {
        setBranches(res.data);
      } else {
        setBranches([repo.defaultBranch || "main"]);
      }
    } catch {
      setBranches([repo.defaultBranch || "main"]);
      setDetectNote("Could not load branches — using the default branch. You can edit it below.");
    } finally {
      setLoadingBranches(false);
    }

    // Auto-detect framework
    setDetecting(true);
    try {
      const res = await api.get(`/github/detect-framework?repo=${encodeURIComponent(repo.fullName)}`);
      if (res.data && res.data.framework) {
        setFramework(res.data.framework);
        if (res.data.appType) setAppType(res.data.appType);
        if (res.data.buildCommand !== undefined) setBuildCommand(res.data.buildCommand);
        if (res.data.installCommand !== undefined) setInstallCommand(res.data.installCommand);
        if (res.data.startCommand !== undefined) setStartCommand(res.data.startCommand);
        if (res.data.outputDirectory !== undefined) setOutputDir(res.data.outputDirectory);
        if (res.data.runtimeVersion) setRuntimeVersion(res.data.runtimeVersion);
      }
    } catch {
      setDetectNote("Framework auto-detect failed for this repo — check the preset and build commands below before deploying.");
    } finally {
      setDetecting(false);
    }
  };

  const cleanRepoPath = (raw: string) =>
    raw
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/^github\.com\//i, "")
      .replace(/^\.?\/+/, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/, "");

  const handleManualDetect = async () => {
    if (!manualRepoUrl.trim()) {
      setError("Paste a repository URL first, e.g. owner/repository.");
      return;
    }
    const cleanCheck = cleanRepoPath(manualRepoUrl);
    if (!/^[^/\s]+\/[^/\s]+$/.test(cleanCheck)) {
      setError("Framework auto-detect only works for GitHub repositories (owner/repository). For other public Git URLs, pick the framework preset and build commands manually below — deployment still works.");
      return;
    }
    setDetecting(true);
    setError("");
    setDetectNote("");
    try {
      const clean = cleanRepoPath(manualRepoUrl);
      const branchRes = await api.get(`/github/branches?repo=${encodeURIComponent(clean)}`);
      if (Array.isArray(branchRes.data) && branchRes.data.length > 0) {
        setBranches(branchRes.data);
      }

      const res = await api.get(`/github/detect-framework?repo=${encodeURIComponent(clean)}`);
      if (res.data && res.data.framework) {
        setFramework(res.data.framework);
        if (res.data.appType) setAppType(res.data.appType);
        if (res.data.buildCommand !== undefined) setBuildCommand(res.data.buildCommand);
        if (res.data.installCommand !== undefined) setInstallCommand(res.data.installCommand);
        if (res.data.startCommand !== undefined) setStartCommand(res.data.startCommand);
        if (res.data.outputDirectory !== undefined) setOutputDir(res.data.outputDirectory);
        if (res.data.runtimeVersion) setRuntimeVersion(res.data.runtimeVersion);
        setDetectNote(`Detected ${res.data.framework} — build settings filled in below. Check them before deploying.`);
        if (!projectName.trim()) setProjectName(clean.split("/")[1] || "");
      } else {
        setDetectNote("Could not detect a framework automatically — pick the preset manually below.");
      }
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not inspect that repository. Check the URL is public and correct, or pick the framework manually."));
    } finally {
      setDetecting(false);
    }
  };

  const handleFrameworkChange = (val: string) => {
    setFramework(val);
    const preset = FRAMEWORKS.find((f) => f.id === val);
    if (preset) {
      setAppType(preset.defaultAppType);
      setBuildCommand(preset.build);
      setInstallCommand(preset.install);
      setStartCommand(preset.start);
      setOutputDir(preset.out);
      setRuntimeVersion(preset.runtime);
      if (preset.port) setPort(preset.port);
    }
  };

  const handleArchiveSelected = async (file: File | null) => {
    if (file && !/\.zip$/i.test(file.name)) {
      setError("Only .zip archives can be deployed this way.");
      return;
    }
    if (file && file.size > 100 * 1024 * 1024) {
      setError("That archive is larger than 100 MB.");
      return;
    }
    setArchiveFile(file);
    setArchiveDetectNote("");
    if (!file) return;
    if (!projectName.trim()) {
      const stem = file.name
        .replace(/\.zip$/i, "")
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (stem) setProjectName(stem);
    }
    setDetecting(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await api.post("/projects/detect-archive", form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const d = res.data;
      if (d?.framework) {
        setFramework(d.framework);
        if (d.appType) setAppType(d.appType);
        if (d.runtimeVersion) setRuntimeVersion(d.runtimeVersion);
        if (d.installCommand !== undefined) setInstallCommand(d.installCommand);
        if (d.buildCommand !== undefined) setBuildCommand(d.buildCommand);
        if (d.startCommand !== undefined) setStartCommand(d.startCommand);
        if (d.outputDirectory !== undefined) setOutputDir(d.outputDirectory);
        if (d.port) setPort(String(d.port));
        setArchiveDetectNote(
          `Detected ${d.framework} (${d.runtimeVersion}) across ${d.fileCount || 0} files.`,
        );
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "ZIP archive validation failed.");
    } finally {
      setDetecting(false);
    }
  };

  const addEnvVar = () => {
    if (!newKey.trim()) {
      setError("Enter an env var key, then click Add. The value may be empty.");
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newKey.trim())) {
      setError("Env var keys must start with a letter or underscore and contain only letters, numbers and underscores.");
      return;
    }
    if (envVars.some((v) => v.key === newKey.trim())) {
      setError(`${newKey.trim()} is already in the list — remove it first to change its value.`);
      return;
    }
    setError("");
    setEnvVars([...envVars, { key: newKey.trim(), value: newValue }]);
    setNewKey("");
    setNewValue("");
  };

  const removeEnvVar = (index: number) => {
    setEnvVars(envVars.filter((_, i) => i !== index));
  };

  /** Resolve the manual source to a clone URL the backend accepts (public https). */
  const manualGitUrl = (): string | null => {
    const raw = manualRepoUrl.trim();
    if (!raw) return null;
    if (/^https:\/\//i.test(raw)) {
      try {
        const parsed = new URL(raw);
        if (parsed.username || parsed.password) return null;
        return raw.replace(/\/$/, "");
      } catch {
        return null;
      }
    }
    const clean = cleanRepoPath(raw);
    if (/^[^/\s]+\/[^/\s]+$/.test(clean)) return `https://github.com/${clean}`;
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectName.trim()) {
      setError("Project name is required.");
      return;
    }
    if (!PROJECT_NAME_RE.test(projectName.trim())) {
      const suggestion = slugifyProjectName(projectName);
      setError(
        `Project name becomes your subdomain, so it must be 2–63 lowercase letters, numbers, or hyphens.${suggestion && suggestion !== projectName.trim() ? ` Try "${suggestion}".` : ""}`,
      );
      return;
    }
    if (rootDir.trim().split("/").includes("..")) {
      setError("Root directory cannot contain .. — use a subfolder inside the repo, e.g. apps/web.");
      setShowBuildOverrides(true);
      return;
    }
    if (sourceMode === "archive" && !archiveFile) {
      setError("Please select a .zip archive file to deploy.");
      return;
    }
    if (!canMutate) {
      setError("Read-only viewers cannot create projects.");
      return;
    }
    if (sourceMode === "github" && !selectedRepo) {
      setError("Pick a GitHub repository on the left, switch to Git URL / ZIP, or deploy a starter template above. Deploying with no source would create an empty template project.");
      return;
    }
    if (sourceMode === "manual" && !manualGitUrl()) {
      setError("Enter a public Git repository: owner/repository, https://github.com/owner/repository, or any public https:// git URL. Private non-GitHub repos cannot be cloned.");
      return;
    }
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError("App listening port must be a whole number between 1 and 65535 (open Build overrides to fix it).");
      setShowBuildOverrides(true);
      return;
    }
    if (dbMode === "existing" && !selectedDbId) {
      setError("Choose an existing database, or switch the database option to None / Create New DB.");
      return;
    }
    if (newKey.trim() || newValue.trim()) {
      setError("You typed an env var but did not click Add — click Add to include it, or clear the fields.");
      return;
    }
    setSubmitting(true);
    setError("");

    const repositoryUrl =
      sourceMode === "manual"
        ? manualGitUrl() || undefined
        : sourceMode === "github"
          ? selectedRepo?.url
          : undefined;

    const parsedTags = tagsInput
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    setQuotaError(false);
    let attachDbId = dbMode === "existing" ? selectedDbId : createdDbId;
    try {
      if (dbMode === "new" && !createdDbId) {
        const dbRes = await api.post("/databases", {
          name: (newDbName.trim() || `${projectName.trim()}-db`).replace(/[^a-zA-Z0-9_-]/g, "_"),
          type: newDbType,
          engineVersion: newDbType === "POSTGRES" ? "16" : undefined,
          publicAccess: false,
          ipWhitelist: "",
        });
        attachDbId = dbRes.data?.id ?? dbRes.data?.data?.id ?? "";
        // Remember it: if project creation fails, a retry reuses this database
        // instead of provisioning another orphan.
        if (attachDbId) setCreatedDbId(attachDbId);
      }

      let res;
      if (sourceMode === "archive" && archiveFile) {
        const form = new FormData();
        form.append("file", archiveFile);
        form.append("name", projectName.trim());
        form.append("framework", framework);
        form.append("appType", appType);
        form.append("runtimeVersion", runtimeVersion);
        form.append("buildCommand", buildCommand);
        form.append("installCommand", installCommand);
        form.append("startCommand", startCommand);
        form.append("outputDirectory", outputDir);
        form.append("rootDirectory", rootDir);
        form.append("port", String(Number(port) || 3000));
        form.append("cpuLimit", String(Number(cpuLimit)));
        form.append("memoryLimitMb", String(Number(memoryLimitMb)));
        form.append("replicas", String(Number(replicas) || 1));
        if (parsedTags.length > 0) form.append("tags", JSON.stringify(parsedTags));
        if (attachDbId) form.append("databaseId", attachDbId);
        if (envVars.length > 0) form.append("envVars", JSON.stringify(envVars));

        res = await api.post("/projects/deploy-archive", form, {
          headers: { "Content-Type": "multipart/form-data" },
        });
      } else {
        res = await api.post("/projects", {
          name: projectName.trim(),
          framework,
          appType,
          branch: branch.trim() || "main",
          repositoryUrl,
          repositoryId: sourceMode === "github" ? selectedRepo?.id : undefined,
          buildCommand,
          installCommand,
          startCommand,
          outputDirectory: outputDir,
          rootDirectory: rootDir,
          runtimeVersion,
          port: Number(port) || 3000,
          cpuLimit: Number(cpuLimit),
          memoryLimitMb: Number(memoryLimitMb),
          replicas: Number(replicas) || 1,
          tags: parsedTags,
          databaseId: attachDbId || undefined,
          envVars,
        });
      }
      const projectId = res.data?.id ?? res.data?.data?.id;
      if (!projectId) {
        setError("The API did not return a project id — check the Projects list before retrying, to avoid creating a duplicate.");
        return;
      }
      window.location.href = `/projects/${projectId}`;
    } catch (err: unknown) {
      setQuotaError(isQuotaOrSpendError(err));
      const base = getApiErrorMessage(err, "Failed to create project.");
      setError(
        attachDbId && dbMode === "new"
          ? `${base} Note: the new database was already provisioned and will be reused if you retry — it is also listed under Databases.`
          : base,
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeployTemplate = (tpl: (typeof STARTER_TEMPLATES)[number]) => {
    const chosen = templateName.trim() || `${tpl.slug}-${Math.random().toString(36).slice(2, 6)}`;
    if (!PROJECT_NAME_RE.test(chosen)) {
      setError(`Template project name "${chosen}" must be 2–63 lowercase letters, numbers, or hyphens (it becomes your subdomain).`);
      return;
    }
    setError("");
    setPendingTemplate({ tpl, name: chosen });
  };

  const confirmDeployTemplate = async () => {
    if (!pendingTemplate) return;
    const { tpl, name: uniqueName } = pendingTemplate;
    setPendingTemplate(null);
    setDeployingTemplate(tpl.id);
    setError("");
    setQuotaError(false);
    try {
      const res = await api.post("/projects", {
        name: uniqueName,
        framework: tpl.framework,
        appType: tpl.appType,
        branch: "main",
        installCommand: tpl.installCommand,
        buildCommand: tpl.buildCommand,
        startCommand: tpl.startCommand,
        outputDirectory: tpl.outputDirectory,
        runtimeVersion: tpl.runtimeVersion,
        cpuLimit: 0.5,
        memoryLimitMb: 512,
      });
      const projectId = res.data?.id ?? res.data?.data?.id;
      if (!projectId) {
        setError("The API did not return a project id — check the Projects list before retrying.");
        return;
      }
      window.location.href = `/projects/${projectId}`;
    } catch (err: unknown) {
      setQuotaError(isQuotaOrSpendError(err));
      setError(getApiErrorMessage(err, `Failed to deploy ${tpl.title} template.`));
    } finally {
      setDeployingTemplate(null);
    }
  };

  const filteredRepos = repos.filter((r) =>
    r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase()),
  );

  return (
    <ConsoleShell breadcrumb="New project">
      <PageContainer>
        <div className="space-y-6">
          <PageHeader
            title="New project"
            description="Put a new app online. First step: connect your GitHub code, paste a Git link, or upload a ZIP file — Semay builds it and gives you a live web address."
          />

          {!canMutate && (
            <div role="alert" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
              Read-only viewer: you can look around, but creating a project needs an Owner or Developer.
            </div>
          )}

          {spendWarning && (
            <div role="alert" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex flex-wrap items-center gap-2">
              <span>{spendWarning}</span>
              <Link href="/billing" className="underline font-semibold">Review billing</Link>
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
              {quotaError && (
                <Link href="/billing" className="underline font-semibold">Check plan &amp; Spend Guard</Link>
              )}
            </div>
          )}

          {detectNote && (
            <p role="status" className="font-mono text-xs text-[#10B981]">{detectNote}</p>
          )}

          {/* One-Click Starter Templates */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Starter templates
              </p>
            </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="template-name" className="text-xs text-[var(--text-muted)]">
              Template project name (optional):
            </label>
            <input
              id="template-name"
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="my-starter-app"
              className="h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
            />
            <span className="text-xs text-[var(--text-muted)]">Leave empty for an auto-generated name. Templates scaffold real starter code server-side.</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {STARTER_TEMPLATES.map((tpl) => (
              <div
                key={tpl.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                      {tpl.title}
                    </h3>
                    <span className="font-mono text-xs px-1.5 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                      {tpl.badge}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">{tpl.desc}</p>
                </div>
                <button
                  type="button"
                  disabled={deployingTemplate !== null || !canMutate}
                  onClick={() => handleDeployTemplate(tpl)}
                  className="w-full min-h-10 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {deployingTemplate === tpl.id
                    ? "Provisioning..."
                    : "Deploy Template →"}
                </button>
              </div>
            ))}
          </div>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: GitHub Repository Picker / Manual Toggle */}
          <section className="lg:col-span-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)] inline-flex items-center gap-2">
                <span>Source Repository</span>
                {detecting && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono text-[#10B981] animate-pulse">
                    <Sparkles className="w-3 h-3" /> Detecting...
                  </span>
                )}
              </h2>
            </div>

            {/* Source selector: GitHub account picker, manual URL, or ZIP upload */}
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              <button
                type="button"
                onClick={() => setSourceMode("github")}
                aria-pressed={sourceMode === "github"}
                className={`min-h-10 rounded font-mono text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sourceMode === "github"
                    ? "bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/50"
                    : "text-[var(--text-muted)] border border-transparent hover:text-[var(--text-primary)]"
                }`}
              >
                <GitFork className="w-3.5 h-3.5" />
                <span>GitHub</span>
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("manual")}
                aria-pressed={sourceMode === "manual"}
                className={`min-h-10 rounded font-mono text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sourceMode === "manual"
                    ? "bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/50"
                    : "text-[var(--text-muted)] border border-transparent hover:text-[var(--text-primary)]"
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Git URL</span>
              </button>
              <button
                type="button"
                onClick={() => setSourceMode("archive")}
                aria-pressed={sourceMode === "archive"}
                className={`min-h-10 rounded font-mono text-xs inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  sourceMode === "archive"
                    ? "bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/50"
                    : "text-[var(--text-muted)] border border-transparent hover:text-[var(--text-primary)]"
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>ZIP Upload</span>
              </button>
            </div>

            {sourceMode === "archive" ? (
              <div className="space-y-3">
                <label className="block rounded-md border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-6 text-center cursor-pointer hover:border-[#10B981] transition-colors">
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    className="hidden"
                    onChange={(e) => void handleArchiveSelected(e.target.files?.[0] || null)}
                  />
                  <FileArchive className="w-7 h-7 text-[#10B981] mx-auto mb-2" />
                  <p className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                    {archiveFile ? archiveFile.name : "Choose a .zip project archive"}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    {archiveFile
                      ? `${(archiveFile.size / (1024 * 1024)).toFixed(2)} MB selected`
                      : "Max 100 MB · Validates entries, blocks path traversal & symlinks"}
                  </p>
                </label>
                {archiveDetectNote && (
                  <p className="font-mono text-xs text-[#10B981]">
                    {archiveDetectNote}
                  </p>
                )}
              </div>
            ) : sourceMode === "manual" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                    Git Repository URL
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      autoComplete="off"
                      spellCheck={false}
                      value={manualRepoUrl}
                      onChange={(e) => setManualRepoUrl(e.target.value)}
                      placeholder="owner/repository or https://git.example.com/owner/repo.git"
                      className="flex-1 h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      onClick={handleManualDetect}
                      disabled={detecting || !manualRepoUrl.trim()}
                      className="px-3 h-10 rounded-md semay-btn-secondary text-xs font-mono inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50"
                      title="Inspect repo files & autodetect framework"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#10B981]" />
                      <span>Detect</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : loadingRepos ? (
              <div className="py-8 flex items-center justify-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                <span className="w-3.5 h-3.5 rounded-full border-2 border-[#10B981]/30 border-t-[#10B981] animate-spin" />
                <span>Loading your repositories...</span>
              </div>
            ) : reposError ? (
              <div className="py-6 space-y-4">
                <p className="text-xs text-rose-400 leading-relaxed">{reposError}</p>
                <button
                  type="button"
                  onClick={() => void loadRepos()}
                  className="w-full h-10 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                >
                  <span>Try again</span>
                </button>
              </div>
            ) : needsReconnect ? (
              <div className="py-6 space-y-4">
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Your GitHub link is no longer valid, so we cannot list your
                  repositories. Reconnect GitHub to pick a repository from the
                  list. Or use the Manual Git URL tab.
                </p>
                <button
                  type="button"
                  onClick={handleConnectGitHub}
                  className="w-full h-10 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                >
                  <span>Reconnect GitHub</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : !isConnected && repos.length === 0 ? (
              <div className="py-6 space-y-4">
                <p className="font-mono text-xs uppercase tracking-wider text-amber-400">
                  GitHub is not connected for this account
                </p>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  This Semay account has no GitHub link yet, so there are no
                  repositories to list. Connect GitHub once and your repositories
                  appear here. You can also use the Manual Git URL tab.
                </p>
                <button
                  type="button"
                  onClick={handleConnectGitHub}
                  className="w-full h-10 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                >
                  <GitFork className="w-3.5 h-3.5" />
                  <span>Connect GitHub Account</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode("manual")}
                  className="w-full h-10 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Use a manual Git URL instead</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={repoSearch}
                    onChange={(e) => setRepoSearch(e.target.value)}
                    placeholder="Filter repositories..."
                    aria-label="Filter repositories"
                    className="w-full min-h-10 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                  />
                </div>

                <div className="max-h-96 overflow-y-auto divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                  {filteredRepos.length === 0 ? (
                    <p className="p-4 text-center font-mono text-xs text-[var(--text-muted)]">
                      {repos.length === 0
                        ? "No repositories found on your GitHub account."
                        : "No matching repositories."}
                      <button
                        type="button"
                        onClick={() => void loadRepos()}
                        className="mt-2 block mx-auto text-[#10B981] hover:underline cursor-pointer"
                      >
                        Reload list
                      </button>
                    </p>
                  ) : (
                    filteredRepos.map((repo) => {
                      const active = selectedRepo?.id === repo.id;
                      return (
                        <button
                          key={repo.id}
                          type="button"
                          onClick={() => handleSelectRepo(repo)}
                          className={`w-full text-left px-3.5 py-3 transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                            active
                              ? "bg-[var(--bg-elevated)]"
                              : "hover:bg-[var(--bg-elevated)]/60"
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="font-mono text-xs font-medium text-[var(--text-primary)] truncate">
                              {repo.fullName}
                            </p>
                            <p className="font-mono text-xs text-[var(--text-muted)] inline-flex items-center gap-1 mt-0.5">
                              <GitBranch className="w-3 h-3" />
                              <span>{repo.defaultBranch || "main"}</span>
                            </p>
                          </div>
                          {active && (
                            <span className="font-mono text-xs text-[#10B981] shrink-0">
                              SELECTED
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Right: Configuration Form */}
          <form
            onSubmit={handleSubmit}
            className="lg:col-span-7 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  Service Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="my-awesome-app"
                  required
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                />
              </div>

              {sourceMode !== "archive" ? (
              <div className="space-y-1.5">
                <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  Deployment Branch
                </label>
                {branches.length > 0 ? (
                  <select
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                  >
                    {branches.map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                  />
                )}
              </div>
              ) : (
                <div className="space-y-1.5">
                  <span className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">Source</span>
                  <p className="text-xs text-[var(--text-muted)] pt-2">ZIP archive — no branch. Re-deploy later by uploading a new archive from the project page.</p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  Framework Preset
                </label>
                <select
                  value={framework}
                  onChange={(e) => handleFrameworkChange(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                >
                  {FRAMEWORKS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                  Runtime Version
                </label>
                <select
                  value={runtimeVersion}
                  onChange={(e) => setRuntimeVersion(e.target.value)}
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
            </div>

            {/* AppType Selector */}
            <div className="space-y-2">
              <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Runtime Architecture
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {APP_TYPES.map((t) => {
                  const active = appType === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setAppType(t.id)}
                      aria-pressed={active}
                      className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                        active
                          ? "border-[#10B981] bg-[#10B981]/10"
                          : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-mono text-xs font-semibold text-[var(--text-primary)] truncate">
                        {t.label}
                      </p>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        {t.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Application Resources (CPU & RAM) */}
            <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
              <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#10B981]" />
                <span>Compute &amp; Memory Allocation</span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1">
                  <span className="text-xs font-mono text-[var(--text-muted)]">vCPU Limit:</span>
                  <select
                    value={cpuLimit}
                    onChange={(e) => setCpuLimit(parseFloat(e.target.value))}
                    className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    <option value={0.25}>0.25 vCPU (Economy)</option>
                    <option value={0.5}>0.5 vCPU (Standard)</option>
                    <option value={1.0}>1.0 vCPU (Pro)</option>
                    <option value={2.0}>2.0 vCPU (High Performance)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-mono text-[var(--text-muted)]">RAM Limit:</span>
                  <select
                    value={memoryLimitMb}
                    onChange={(e) => setMemoryLimitMb(parseInt(e.target.value, 10))}
                    className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    <option value={256}>256 MB RAM</option>
                    <option value={512}>512 MB RAM (Standard)</option>
                    <option value={1024}>1024 MB (1 GB) RAM</option>
                    <option value={2048}>2048 MB (2 GB) RAM</option>
                    <option value={4096}>4096 MB (4 GB) RAM</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-mono text-[var(--text-muted)]">Replicas (Horizontal Scaling):</span>
                  <select
                    value={replicas}
                    onChange={(e) => setReplicas(parseInt(e.target.value, 10))}
                    className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    <option value={1}>1 Replica (Single Container)</option>
                    <option value={2}>2 Replicas (Caddy Round-Robin)</option>
                    <option value={3}>3 Replicas (Caddy Round-Robin)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <span className="text-xs font-mono text-[var(--text-muted)] inline-flex items-center gap-1">
                    <Tag className="w-3 h-3" />
                    Project Tags (comma-separated):
                  </span>
                  <input
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    placeholder="production, payments, api"
                    className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>

            {/* Collapsible Build & Start Overrides */}
            <div className="border-t border-[var(--border-hairline)] pt-4">
              <button
                type="button"
                onClick={() => setShowBuildOverrides(!showBuildOverrides)}
                aria-expanded={showBuildOverrides}
                className="flex items-center justify-between w-full text-left font-mono text-xs text-[var(--text-primary)] cursor-pointer"
              >
                <span>Build, Start &amp; Output Overrides</span>
                {showBuildOverrides ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </button>

              {showBuildOverrides && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Install Command
                    </label>
                    <input
                      type="text"
                      value={installCommand}
                      onChange={(e) => setInstallCommand(e.target.value)}
                      placeholder="npm install"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Build Command
                    </label>
                    <input
                      type="text"
                      value={buildCommand}
                      onChange={(e) => setBuildCommand(e.target.value)}
                      placeholder="npm run build"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Start Command
                    </label>
                    <input
                      type="text"
                      value={startCommand}
                      onChange={(e) => setStartCommand(e.target.value)}
                      placeholder="npm start or uvicorn main:app"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Output Directory
                    </label>
                    <input
                      type="text"
                      value={outputDir}
                      onChange={(e) => setOutputDir(e.target.value)}
                      placeholder="dist or .next"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      Root Directory (Monorepo subfolder)
                    </label>
                    <input
                      type="text"
                      value={rootDir}
                      onChange={(e) => setRootDir(e.target.value)}
                      placeholder="./ or apps/web"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                      App Listening Port
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(e.target.value)}
                      placeholder="3000"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Database Connection (Optional) */}
            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
              <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Connect Database (Private Network)
              </label>
              <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                {(
                  [
                    { id: "none", label: "None" },
                    { id: "existing", label: "Connect Existing" },
                    { id: "new", label: "Create New DB" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDbMode(opt.id)}
                    aria-pressed={dbMode === opt.id}
                    className={`h-9 px-3 rounded-md border text-xs cursor-pointer transition-colors inline-flex items-center justify-center gap-1.5 ${
                      dbMode === opt.id
                        ? "border-[#10B981] bg-[#10B981]/10 text-[#10B981]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]"
                    }`}
                  >
                    {opt.id !== "none" && <Database className="w-3.5 h-3.5" />}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>

              {dbMode === "existing" && (
                <div>
                  {existingDatabases.length === 0 ? (
                    <p className="font-mono text-xs text-[var(--text-muted)]">
                      {dbLoadError
                        ? `${dbLoadError} Switch to "Create New DB" or None.`
                        : "No databases provisioned yet. Switch to Create New DB to provision one automatically."}
                    </p>
                  ) : (
                    <select
                      value={selectedDbId}
                      onChange={(e) => setSelectedDbId(e.target.value)}
                      className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    >
                      {existingDatabases.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.type})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              {dbMode === "new" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={newDbName}
                    onChange={(e) => setNewDbName(e.target.value)}
                    placeholder={`${projectName || "online_shop"}_db`}
                    className="h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  />
                  <select
                    value={newDbType}
                    onChange={(e) =>
                      setNewDbType(e.target.value as "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB")
                    }
                    className="h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                  >
                    <option value="POSTGRES">PostgreSQL 16 (Private)</option>
                    <option value="REDIS">Redis 7 (Private)</option>
                    <option value="MYSQL">MySQL 8 (Private)</option>
                    <option value="MONGODB">MongoDB 7 (Private)</option>
                  </select>
                </div>
              )}
            </div>

            {/* Environment Variables */}
            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
              <label className="block font-mono text-xs uppercase tracking-wider text-[var(--text-muted)]">
                Environment Variables
              </label>

              {envVars.length > 0 && (
                <div className="rounded-md border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                  {envVars.map((env, idx) => (
                    <div
                      key={`${env.key}-${idx}`}
                      className="flex items-center justify-between px-3 py-2 font-mono text-xs"
                    >
                      <div className="truncate">
                        <span className="text-[#10B981]">{env.key}</span>
                        <span className="text-[var(--text-muted)]"> = </span>
                        <span className="text-[var(--text-primary)]">••••••••</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeEnvVar(idx)}
                        aria-label={`Remove env var ${env.key}`}
                        className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer min-w-10 min-h-10 inline-flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  placeholder="KEY"
                  className="sm:w-1/3 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  placeholder="VALUE"
                  className="flex-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={addEnvVar}
                  className="h-9 px-3 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-1.5 text-xs font-mono cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting || !canMutate}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{submitting ? "Provisioning Service..." : "Deploy Service"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </div>
          </form>
        </div>
        </div>
      </PageContainer>

      {pendingTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="deploy-template-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingTemplate(null);
          }}
        >
          <div className="relative w-full max-w-md overflow-hidden rounded-2xl border border-white/10 bg-[#0B0B0D] text-white shadow-[0_32px_90px_-24px_rgba(0,0,0,0.85)]">
            <div className="space-y-5 p-6">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#10B981]">
                  New project · {pendingTemplate.tpl.badge}
                </p>
                <h3
                  id="deploy-template-title"
                  className="mt-1 font-display text-xl font-semibold tracking-tight text-white"
                >
                  Deploy {pendingTemplate.tpl.title}?
                </h3>
              </div>

              {/* Terminal-style deploy preview */}
              <div className="rounded-xl border border-white/10 bg-[#111115] p-4 font-mono text-xs leading-relaxed">
                <p className="text-white/40">$ semay deploy</p>
                <p className="mt-1 flex items-center gap-1.5 text-[#FCDD09]">
                  <span className="text-white/35">&gt;</span>
                  <span className="truncate">{pendingTemplate.name}</span>
                  <span aria-hidden className="inline-block h-3.5 w-1.5 animate-pulse bg-[#10B981]/80" />
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-white/70">
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5">0.5 vCPU</span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5">512 MB RAM</span>
                  <span className="rounded bg-white/[0.06] px-1.5 py-0.5">
                    {pendingTemplate.tpl.runtimeVersion}
                  </span>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-white/55">
                This makes a real project and queues its first build. It counts against your plan quota and your{" "}
                <span className="font-medium text-white/85">Birr Spend Guard</span> cap.
              </p>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPendingTemplate(null)}
                  className="h-10 px-4 rounded-lg border border-white/10 text-xs font-semibold text-white/75 hover:bg-white/[0.06] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void confirmDeployTemplate()}
                  disabled={!canMutate || deployingTemplate !== null}
                  className="h-10 px-4 rounded-lg bg-[#10B981] text-[#04140D] hover:bg-[#34D399] inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  Deploy project
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </ConsoleShell>
  );
}
