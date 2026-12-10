"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, ExternalLink, Loader2, Rocket, Search } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import {
  formatFrameworkLabel,
  formatFullDate,
  formatRelativeTime,
  formatStatusLabel,
} from "../../lib/format";

interface GlobalDeployment {
  id: string;
  projectId: string;
  status: string;
  branch?: string | null;
  url?: string | null;
  failureReason?: string | null;
  createdAt: string;
  project?: {
    name: string;
    framework: string;
    branch?: string | null;
  } | null;
}

export default function GlobalDeploymentsPage() {
  const [deployments, setDeployments] = useState<GlobalDeployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const load = useCallback(async () => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await api.get("/deployments");
      setDeployments(
        Array.isArray(res.data?.deployments) ? res.data.deployments : [],
      );
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { message?: string } } })?.response?.data
          ?.message || "Could not load deployments.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return deployments;
    return deployments.filter((dep) =>
      [dep.project?.name, dep.project?.framework, dep.branch]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [deployments, searchQuery]);

  let body: React.ReactNode;
  if (loading) {
    body = (
      <div className="p-6 flex items-center gap-2 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        <span>Loading deployments...</span>
      </div>
    );
  } else if (error) {
    body = (
      <div className="p-6 flex flex-wrap items-center gap-3 text-xs text-[#EF4444]">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>{error}</span>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#0EA5E9]"
        >
          Try again
        </button>
      </div>
    );
  } else if (deployments.length === 0) {
    body = (
      <EmptyState
        icon={<Rocket className="w-5 h-5" />}
        title="No deployments yet"
        description="Deploy a starter template or connect a Git repository to create your first build."
      />
    );
  } else if (filtered.length === 0) {
    body = (
      <div className="p-6 text-xs text-[var(--text-muted)]">
        No deployments match “{searchQuery.trim()}”.
      </div>
    );
  } else {
    body = (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-muted)]">
            <tr>
              <th className="px-5 py-3">App name</th>
              <th className="px-5 py-3">Live URL</th>
              <th className="px-5 py-3">Framework</th>
              <th className="px-5 py-3">Branch</th>
              <th className="px-5 py-3">Status</th>
              <th className="px-5 py-3">Last deployed</th>
              <th className="px-5 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filtered.map((dep) => {
              const statusLabel = formatStatusLabel(dep.status);
              const isHealthy = statusLabel === "Live";
              const isErr = statusLabel === "Error";

              return (
                <tr key={dep.id} className="hover:bg-[var(--bg-elevated)]/40">
                  <td className="px-5 py-3.5">
                    <Link
                      href={`/projects/${dep.projectId}`}
                      className="font-display font-semibold text-[var(--text-primary)] hover:text-[#0EA5E9]"
                    >
                      {dep.project?.name || "Unknown project"}
                    </Link>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[11px]">
                    {dep.url ? (
                      <a
                        href={dep.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#0EA5E9] hover:underline inline-flex items-center gap-1"
                      >
                        <span className="truncate max-w-[220px]">{dep.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-[var(--text-muted)]">Pending</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-[var(--text-muted)]">
                    {formatFrameworkLabel(dep.project?.framework)}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-[11px] text-[var(--text-muted)]">
                    {dep.branch || dep.project?.branch || "main"}
                  </td>
                  <td className="px-5 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${
                        isHealthy
                          ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          : isErr
                            ? "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                            : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                      }`}
                    >
                      {statusLabel}
                    </span>
                    {isErr && dep.failureReason && (
                      <p
                        className="text-[11px] text-[#EF4444] mt-1 max-w-[240px] truncate"
                        title={dep.failureReason}
                      >
                        {dep.failureReason}
                      </p>
                    )}
                  </td>
                  <td
                    className="px-5 py-3 text-[var(--text-muted)] whitespace-nowrap"
                    title={formatFullDate(dep.createdAt)}
                  >
                    {formatRelativeTime(dep.createdAt)}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <Link
                      href={`/projects/${dep.projectId}`}
                      className="inline-flex items-center px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#0EA5E9]"
                    >
                      Inspect
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <ConsoleShell breadcrumb="Deployments">
      <PageContainer>
        <PageHeader
          title="Deployments"
          description="Build history across all projects in your workspace, newest first."
        />

        <section className="border-b border-[var(--border-hairline)] overflow-hidden">
          <div className="py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Application deployments
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                All builds in your workspace, newest first.
              </p>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter apps..."
                aria-label="Filter deployments"
                className="h-8 w-44 sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
              />
            </div>
          </div>

          {body}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
