"use client";

import Link from "next/link";
import { Boxes, ExternalLink, Plus, Search } from "lucide-react";
import type { DashboardProject } from "./types";

interface Props {
  projects: DashboardProject[];
  searchQuery: string;
  onSearchChange: (value: string) => void;
  loading: boolean;
  canMutate: boolean;
}

export function ProjectsLedger({
  projects,
  searchQuery,
  onSearchChange,
  loading,
  canMutate,
}: Props) {
  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
            Application Deployments
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Live services running on Addis Ababa edge containers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter apps..."
              className="h-8 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
          </div>
          {canMutate && (
            <Link
              href="/new"
              className="h-8 px-3 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Deploy Project</span>
            </Link>
          )}
        </div>
      </div>

      {loading ? (
        <div className="p-6 space-y-3">
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 px-6 text-center space-y-3">
          <div className="w-10 h-10 rounded-md bg-[#10B981]/10 border border-[#10B981]/25 text-[#10B981] flex items-center justify-center mx-auto">
            <Boxes className="w-5 h-5" />
          </div>
          <div>
            <p className="font-display text-sm font-bold text-[var(--text-primary)]">
              No applications deployed yet
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Deploy a Next.js, Node.js, Python, or static service on Semay.
            </p>
          </div>
          {canMutate && (
            <Link
              href="/new"
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Deploy Starter Template</span>
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">App Name</th>
                <th className="px-5 py-3">Branch</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Last Deployed</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filtered.map((proj) => {
                const latest = proj.deployments?.[0];
                const status = latest?.status || proj.status || "ACTIVE";
                return (
                  <tr key={proj.id} className="hover:bg-[var(--bg-elevated)]/40">
                    <td className="px-5 py-3">
                      <Link
                        href={`/projects/${proj.id}`}
                        className="font-display font-semibold text-[var(--text-primary)] hover:text-[#10B981]"
                      >
                        {proj.name}
                      </Link>
                      <p className="text-[10px] text-[var(--text-muted)]">{proj.framework}</p>
                    </td>
                    <td className="px-5 py-3 text-[var(--text-muted)]">
                      {latest?.branch || proj.branch || "main"}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] border ${
                          status === "READY" || status === "ACTIVE"
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : status === "FAILED" || status === "ERROR"
                              ? "border-rose-500/35 bg-rose-500/10 text-rose-400"
                              : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                        }`}
                      >
                        {status}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-[var(--text-muted)]">
                      {new Date(latest?.createdAt || proj.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-5 py-3 text-right space-x-2">
                      {latest?.url && (
                        <a
                          href={latest.url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#10B981] hover:underline"
                        >
                          <span>Visit</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      <Link
                        href={`/projects/${proj.id}`}
                        className="inline-flex items-center px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#10B981]"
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
      )}
    </section>
  );
}
