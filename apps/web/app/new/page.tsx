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
} from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";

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

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

const APP_TYPES = [
  { id: "BACKEND", label: "BACKEND", desc: "Node, NestJS, APIs" },
  { id: "FRONTEND_STATIC", label: "FRONTEND_STATIC", desc: "Vite, React SPA" },
  { id: "FULLSTACK_SSR", label: "FULLSTACK_SSR", desc: "Next.js SSR" },
  { id: "DOCKER", label: "DOCKER", desc: "Custom Dockerfile" },
] as const;

export default function NewProject() {
  const [repos, setRepos] = useState<Repository[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const [loadingRepos, setLoadingRepos] = useState(true);
  const [repoSearch, setRepoSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<Repository | null>(null);
  const [useManualUrl, setUseManualUrl] = useState(false);
  const [manualRepoUrl, setManualRepoUrl] = useState("");

  const [projectName, setProjectName] = useState("");
  const [framework, setFramework] = useState("nextjs");
  const [appType, setAppType] = useState("BACKEND");
  const [showBuildOverrides, setShowBuildOverrides] = useState(false);
  const [buildCommand, setBuildCommand] = useState("");
  const [installCommand, setInstallCommand] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [rootDir, setRootDir] = useState("");
  const [envVars, setEnvVars] = useState<EnvVar[]>([]);
  const [newKey, setNewKey] = useState("");
  const [newValue, setNewValue] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const fetchRepos = async () => {
      const token =
        localStorage.getItem("token") || localStorage.getItem("access_token");
      if (!token) {
        window.location.href = "/login";
        return;
      }
      try {
        const res = await api.get("/github/repositories");
        if (res.data && Array.isArray(res.data.repositories)) {
          setRepos(res.data.repositories);
          setIsConnected(Boolean(res.data.connected));
        } else if (Array.isArray(res.data)) {
          setRepos(res.data);
        }
      } catch (err: unknown) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 401) {
          localStorage.clear();
          window.location.href = "/login";
        }
      } finally {
        setLoadingRepos(false);
      }
    };
    fetchRepos();
  }, []);

  const handleConnectGitHub = () => {
    window.location.href = `${API_URL}/auth/github`;
  };

  const handleSelectRepo = (repo: Repository) => {
    setUseManualUrl(false);
    setSelectedRepo(repo);
    setProjectName(repo.name);
    setBuildCommand("npm run build");
    setInstallCommand("npm install");
    setOutputDir(".next");
  };

  const handleFrameworkChange = (val: string) => {
    setFramework(val);
    if (val === "nextjs") {
      setBuildCommand("npm run build");
      setInstallCommand("npm install");
      setOutputDir(".next");
    } else if (val === "vite" || val === "react") {
      setBuildCommand("npm run build");
      setInstallCommand("npm install");
      setOutputDir("dist");
    } else {
      setBuildCommand("");
      setInstallCommand("");
      setOutputDir("");
    }
  };

  const addEnvVar = () => {
    if (!newKey.trim() || !newValue.trim()) return;
    setEnvVars([...envVars, { key: newKey.trim(), value: newValue.trim() }]);
    setNewKey("");
    setNewValue("");
  };

  const removeEnvVar = (index: number) => {
    setEnvVars(envVars.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectName.trim()) {
      setError("Project name is required.");
      return;
    }
    setSubmitting(true);
    setError("");

    const repositoryUrl = useManualUrl
      ? manualRepoUrl.trim() || undefined
      : selectedRepo?.url;

    try {
      const res = await api.post("/projects", {
        name: projectName.trim(),
        framework,
        appType,
        repositoryUrl,
        repositoryId: useManualUrl ? undefined : selectedRepo?.id,
        buildCommand,
        installCommand,
        outputDirectory: outputDir,
        rootDirectory: rootDir,
        envVars,
      });
      const projectId = res.data?.id ?? res.data?.data?.id;
      window.location.href = `/projects/${projectId}`;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to create project.");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredRepos = repos.filter((r) =>
    r.fullName.toLowerCase().includes(repoSearch.trim().toLowerCase()),
  );

  return (
    <ConsoleShell breadcrumb="New Deployment">
      <div className="space-y-8">
        {/* Header */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              GIT-TO-CLOUD PROVISIONING
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Deploy a{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                new
              </span>{" "}
              service.
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Import a GitHub repository or specify a Git URL to build and route on Addis Ababa edge nodes.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] shrink-0"
          >
            &larr; Overview
          </Link>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: GitHub Repository Picker / Manual Toggle */}
          <section className="lg:col-span-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-hairline)]">
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Source Repository
              </h2>
              <button
                type="button"
                onClick={() => setUseManualUrl(!useManualUrl)}
                className="font-mono text-[11px] text-[#10B981] hover:underline cursor-pointer"
              >
                {useManualUrl ? "Pick from GitHub" : "Use manual Git URL"}
              </button>
            </div>

            {useManualUrl ? (
              <div className="space-y-2">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Git Repository URL
                </label>
                <input
                  type="url"
                  value={manualRepoUrl}
                  onChange={(e) => setManualRepoUrl(e.target.value)}
                  placeholder="https://github.com/shegerpay/api"
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                />
              </div>
            ) : loadingRepos ? (
              <div className="space-y-2 py-2">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="h-12 rounded-md bg-[var(--bg-elevated)] animate-pulse"
                  />
                ))}
              </div>
            ) : !isConnected && repos.length === 0 ? (
              <div className="py-6 space-y-4">
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Connect your GitHub account to import repositories with automatic webhook deployments, or switch to manual Git URL above.
                </p>
                <button
                  type="button"
                  onClick={handleConnectGitHub}
                  className="w-full h-10 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer"
                >
                  <span>Connect GitHub Account</span>
                  <ArrowRight className="w-3.5 h-3.5" />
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
                    className="w-full h-9 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                  />
                </div>

                <div className="max-h-80 overflow-y-auto divide-y divide-[var(--border-hairline)] border border-[var(--border-hairline)] rounded-md">
                  {filteredRepos.length === 0 ? (
                    <p className="p-4 text-center font-mono text-xs text-[var(--text-muted)]">
                      No matching repositories.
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
                            <p className="font-mono text-[10px] text-[var(--text-muted)] inline-flex items-center gap-1 mt-0.5">
                              <GitBranch className="w-3 h-3" />
                              <span>{repo.defaultBranch || "main"}</span>
                            </p>
                          </div>
                          {active && (
                            <span className="font-mono text-[10px] text-[#10B981] shrink-0">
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
            {error && (
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Service Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="shegerpay-api"
                  required
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Framework Preset
                </label>
                <select
                  value={framework}
                  onChange={(e) => handleFrameworkChange(e.target.value)}
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-strong)]"
                >
                  <option value="nextjs">Next.js</option>
                  <option value="nestjs">NestJS</option>
                  <option value="vite">Vite / React</option>
                  <option value="node">Node.js</option>
                  <option value="docker">Dockerfile</option>
                </select>
              </div>
            </div>

            {/* AppType Selector */}
            <div className="space-y-2">
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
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
                      className={`p-3 rounded-md border text-left transition-colors cursor-pointer ${
                        active
                          ? "border-[#10B981] bg-[#10B981]/10"
                          : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <p className="font-mono text-[11px] font-semibold text-[var(--text-primary)] truncate">
                        {t.label}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                        {t.desc}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Collapsible Build Overrides */}
            <div className="border-t border-[var(--border-hairline)] pt-4">
              <button
                type="button"
                onClick={() => setShowBuildOverrides(!showBuildOverrides)}
                className="flex items-center justify-between w-full text-left font-mono text-xs text-[var(--text-primary)] cursor-pointer"
              >
                <span>Build &amp; Output Overrides</span>
                {showBuildOverrides ? (
                  <ChevronUp className="w-4 h-4 text-[var(--text-muted)]" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[var(--text-muted)]" />
                )}
              </button>

              {showBuildOverrides && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4">
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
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
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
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
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      Output Directory
                    </label>
                    <input
                      type="text"
                      value={outputDir}
                      onChange={(e) => setOutputDir(e.target.value)}
                      placeholder=".next"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      Root Directory
                    </label>
                    <input
                      type="text"
                      value={rootDir}
                      onChange={(e) => setRootDir(e.target.value)}
                      placeholder="./"
                      className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Environment Variables */}
            <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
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
                        <span className="text-[var(--text-primary)]">{env.value}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeEnvVar(idx)}
                        className="text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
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
                disabled={submitting}
                className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <span>{submitting ? "Provisioning Service..." : "Deploy Service"}</span>
                {!submitting && <ArrowRight className="w-4 h-4" />}
              </button>
            </div>
          </form>
        </div>
      </div>
    </ConsoleShell>
  );
}
