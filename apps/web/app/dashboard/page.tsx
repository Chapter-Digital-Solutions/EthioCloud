"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Plus,
  Search,
  GitBranch,
  Globe,
  ExternalLink,
  AlertCircle,
} from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell, ConsoleUser } from "../../components/console/ConsoleShell";

interface Deployment {
  id: string;
  status: string;
  url: string | null;
  branch?: string | null;
  commitHash?: string | null;
  createdAt?: string;
}

interface Project {
  id: string;
  name: string;
  framework: string;
  appType?: string;
  status: string;
  repositoryUrl?: string | null;
  createdAt: string;
  deployments: Deployment[];
  domains?: Array<{
    id: string;
    domain: string;
    verified: boolean;
    sslStatus: string;
  }>;
}

interface CustomDomainRecord {
  id: string;
  domain: string;
  projectId?: string;
  verified: boolean;
  sslStatus: string;
  project?: {
    id: string;
    name: string;
  };
}

type StatusFilter = "ALL" | "LIVE" | "BUILDING";

function normalizeDeployStatus(raw?: string): {
  label: "LIVE" | "BUILDING" | "FAILED" | "IDLE";
  dotClass: string;
  textClass: string;
} {
  const s = (raw ?? "").toUpperCase();
  if (s === "READY" || s === "LIVE" || s === "ACTIVE") {
    return {
      label: "LIVE",
      dotClass: "bg-[#10B981]",
      textClass: "text-[#10B981]",
    };
  }
  if (s === "BUILDING" || s === "QUEUED" || s === "PROVISIONING" || s === "DEPLOYING") {
    return {
      label: "BUILDING",
      dotClass: "bg-[#F59E0B] animate-pulse",
      textClass: "text-[#F59E0B]",
    };
  }
  if (s === "ERROR" || s === "FAILED") {
    return {
      label: "FAILED",
      dotClass: "bg-[#EF4444]",
      textClass: "text-[#EF4444]",
    };
  }
  return {
    label: "IDLE",
    dotClass: "bg-[var(--text-muted)]",
    textClass: "text-[var(--text-muted)]",
  };
}

function extractRepoSlug(url?: string | null): string | null {
  if (!url) return null;
  return url.replace(/^https?:\/\/(www\.)?github\.com\//i, "").replace(/\.git$/i, "");
}

export default function Dashboard() {
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [domains, setDomains] = useState<CustomDomainRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  useEffect(() => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    const userData = localStorage.getItem("user");

    if (!token || !userData) {
      window.location.href = "/login";
      return;
    }

    try {
      setUser(JSON.parse(userData));
    } catch {
      localStorage.clear();
      window.location.href = "/login";
      return;
    }

    Promise.all([
      api.get("/projects"),
      api.get("/domains").catch(() => ({ data: [] })),
    ])
      .then(([projRes, domRes]) => {
        const projList = Array.isArray(projRes.data)
          ? projRes.data
          : Array.isArray(projRes.data?.data)
            ? projRes.data.data
            : [];
        const domList = Array.isArray(domRes.data)
          ? domRes.data
          : Array.isArray(domRes.data?.data)
            ? domRes.data.data
            : [];

        setProjects(projList);
        setDomains(domList);
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.removeItem("token");
          localStorage.removeItem("access_token");
          localStorage.removeItem("refresh_token");
          localStorage.removeItem("user");
          window.location.href = "/login";
          return;
        }
        setError("Unable to load workspace telemetry. Verify the API server is running.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      const latest = p.deployments?.[0]?.status ?? p.status;
      const statusLabel = normalizeDeployStatus(latest).label;
      if (statusFilter === "LIVE" && statusLabel !== "LIVE") return false;
      if (statusFilter === "BUILDING" && statusLabel !== "BUILDING") return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.framework?.toLowerCase().includes(q) ||
        (p.appType ?? "").toLowerCase().includes(q) ||
        (p.repositoryUrl ?? "").toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, statusFilter]);

  const liveCount = useMemo(
    () =>
      projects.filter((p) => {
        const latest = p.deployments?.[0]?.status ?? p.status;
        return normalizeDeployStatus(latest).label === "LIVE";
      }).length,
    [projects],
  );

  const activeDomainsCount = useMemo(
    () => domains.filter((d) => d.verified).length,
    [domains],
  );

  return (
    <ConsoleShell breadcrumb="Overview" user={user}>
      <div className="space-y-10">
        {/* Top Editorial Header */}
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              WORKSPACE CONTROL PLANE
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Workspace{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                Overview
              </span>
              .
            </h1>
          </div>

          <Link
            href="/new"
            className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Deploy Project</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </section>

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 1. Workspace Health Telemetry Strip (Open 4-Column Hairline Ledger) */}
        <section
          aria-label="Workspace Health Telemetry"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-y border-[var(--border-hairline)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-hairline)]"
        >
          <div className="py-5 sm:px-5 first:sm:pl-0 space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
              LIVE SERVICES
            </span>
            {loading ? (
              <div className="h-7 w-24 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
            ) : (
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                <span className="font-mono text-xl font-bold text-[var(--text-primary)]">
                  {liveCount} / {projects.length}
                </span>
              </div>
            )}
          </div>

          <div className="py-5 sm:px-5 space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
              VERIFIED SSL DOMAINS
            </span>
            {loading ? (
              <div className="h-7 w-28 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
            ) : (
              <div className="flex items-baseline gap-2.5">
                <span className="font-mono text-xl font-bold text-[var(--text-primary)]">
                  {activeDomainsCount} / {domains.length}
                </span>
                <span className="font-mono text-[11px] text-[#10B981]">
                  Caddy TLS 1.3
                </span>
              </div>
            )}
          </div>

          <div className="py-5 sm:px-5 space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
              EDGE REGION
            </span>
            <div className="space-y-0.5">
              <p className="font-display text-base font-bold text-[var(--text-primary)]">
                Addis Ababa (ET-ADD-1)
              </p>
              <p className="font-mono text-[11px] text-[#10B981]">
                &lt; 4ms Local Peering
              </p>
            </div>
          </div>

          <div className="py-5 sm:px-5 last:sm:pr-0 space-y-1.5">
            <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
              SETTLEMENT CURRENCY
            </span>
            <div className="space-y-0.5">
              <p className="font-display text-base font-bold text-[var(--text-primary)]">
                ETB
              </p>
              <p className="font-mono text-[11px] text-[var(--text-muted)]">
                Chapa &amp; Telebirr
              </p>
            </div>
          </div>
        </section>

        {/* 2. Projects Ledger */}
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)]">
                Projects Ledger
              </h2>
              <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                {projects.length}
              </span>
            </div>

            {projects.length > 0 && (
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="inline-flex rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-surface)]">
                  {(["ALL", "LIVE", "BUILDING"] as const).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStatusFilter(tab)}
                      className={`px-2.5 py-1 rounded-sm font-mono text-[11px] transition-colors cursor-pointer ${
                        statusFilter === tab
                          ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tab === "ALL" ? "All" : tab === "LIVE" ? "Live" : "Building"}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter projects..."
                    className="w-full h-8 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)] transition-colors"
                  />
                </div>
              </div>
            )}
          </div>

          {loading ? (
            <div className="rounded-md border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
              {[0, 1, 2].map((i) => (
                <div key={i} className="px-5 py-4 flex items-center justify-between gap-4">
                  <div className="space-y-2 w-1/2">
                    <div className="h-4 w-40 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
                    <div className="h-3 w-64 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
                  </div>
                  <div className="h-5 w-20 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
                </div>
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div
              className="relative rounded-md border border-[var(--border-hairline)] overflow-hidden p-8 sm:p-10"
              style={{
                backgroundImage:
                  "linear-gradient(to right, var(--border-hairline) 1px, transparent 1px), linear-gradient(to bottom, var(--border-hairline) 1px, transparent 1px)",
                backgroundSize: "32px 32px",
              }}
            >
              <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                <div className="space-y-2 max-w-lg">
                  <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#10B981]">
                    READY TO DEPLOY
                  </p>
                  <h3 className="font-display text-xl font-bold text-[var(--text-primary)]">
                    No containerized services running yet.
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    Import a GitHub repository to build and route Next.js, NestJS, or Docker workloads on Addis Ababa edge nodes.
                  </p>
                </div>
                <Link
                  href="/new"
                  className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold shrink-0"
                >
                  <span>Import GitHub Repository</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          ) : filteredProjects.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] px-5 py-6 text-center font-mono text-xs text-[var(--text-muted)]">
              No services match the current filter.
            </div>
          ) : (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden divide-y divide-[var(--border-hairline)]">
              {filteredProjects.map((project) => {
                const latestDeploy = project.deployments?.[0];
                const statusInfo = normalizeDeployStatus(
                  latestDeploy?.status ?? project.status,
                );
                const matchedDomain = domains.find(
                  (d) => d.projectId === project.id || d.project?.id === project.id,
                );
                const liveHost =
                  matchedDomain?.domain ??
                  latestDeploy?.url ??
                  `${project.name}.semay.app`;
                const repoSlug = extractRepoSlug(project.repositoryUrl);

                return (
                  <Link
                    key={project.id}
                    href={`/projects/${project.id}`}
                    className="group flex flex-col md:flex-row md:items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-display font-semibold text-sm text-[var(--text-primary)] group-hover:text-[#10B981] transition-colors">
                          {project.name}
                        </span>
                        {repoSlug && (
                          <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                            {repoSlug}
                          </span>
                        )}
                        <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                          {project.appType || "BACKEND"}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[var(--text-muted)]">
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <ExternalLink className="w-3 h-3 shrink-0" />
                          <span className="truncate">{liveHost}</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <GitBranch className="w-3 h-3" />
                          <span>{latestDeploy?.branch || "main"}</span>
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-5 shrink-0">
                      <span
                        className={`inline-flex items-center gap-2 font-mono text-xs font-medium ${statusInfo.textClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${statusInfo.dotClass}`} />
                        <span>{statusInfo.label}</span>
                      </span>

                      <ArrowRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition-colors" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. Custom Domains & SSL Ledger */}
        <section className="space-y-4">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)]">
              Custom Domains &amp; SSL
            </h2>
            <span className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
              {domains.length}
            </span>
          </div>

          {loading ? (
            <div className="rounded-md border border-[var(--border-hairline)] px-5 py-4">
              <div className="h-4 w-56 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
            </div>
          ) : domains.length === 0 ? (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 flex items-center gap-2.5 font-mono text-xs text-[var(--text-muted)]">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>
                No custom domains configured. Open any project in the ledger above to bind a `.et` or custom domain with Caddy TLS 1.3.
              </span>
            </div>
          ) : (
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden divide-y divide-[var(--border-hairline)]">
              {domains.map((dom) => {
                const isActive = dom.verified;
                const targetProjectId = dom.projectId ?? dom.project?.id;
                const rowContent = (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <Globe className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                      <div className="min-w-0">
                        <p className="font-mono text-xs font-medium text-[var(--text-primary)] truncate">
                          {dom.domain}
                        </p>
                        {dom.project?.name && (
                          <p className="font-mono text-[10px] text-[var(--text-muted)]">
                            Project: {dom.project.name}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border ${
                          isActive
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : "border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]"
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isActive ? "bg-[#10B981]" : "bg-[#F59E0B]"
                          }`}
                        />
                        <span>{isActive ? "ACTIVE" : "PENDING_DNS"}</span>
                      </span>
                      <span className="px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                        Caddy TLS 1.3 ({dom.sslStatus || (isActive ? "SECURED" : "PENDING")})
                      </span>
                    </div>
                  </div>
                );

                return targetProjectId ? (
                  <Link
                    key={dom.id}
                    href={`/projects/${targetProjectId}`}
                    className="block hover:bg-[var(--bg-elevated)] transition-colors"
                  >
                    {rowContent}
                  </Link>
                ) : (
                  <div key={dom.id}>{rowContent}</div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </ConsoleShell>
  );
}
