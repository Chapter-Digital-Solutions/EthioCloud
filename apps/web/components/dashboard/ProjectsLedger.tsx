"use client";

import Link from "next/link";
import { Boxes, ExternalLink, Search } from "lucide-react";
import { EmptyState } from "../console/EmptyState";
import {
  formatFrameworkLabel,
  formatFullDate,
  formatRelativeTime,
  formatStatusLabel,
} from "../../lib/format";
import type { DashboardProject } from "./types";

interface Props {
  projects: DashboardProject[];
  searchQuery: string;
  onSearchChange: (value: string) => void;
  loading: boolean;
  canMutate: boolean;
  showLiveUrl?: boolean;
  onToggleArchive?: (project: DashboardProject) => void;
  archivingId?: string | null;
  onTagClick?: (tag: string) => void;
}

export function ProjectsLedger({
  projects,
  searchQuery,
  onSearchChange,
  loading,
  canMutate,
  showLiveUrl = false,
  onToggleArchive,
  archivingId,
  onTagClick,
}: Props) {
  const baseDomain = process.env.NEXT_PUBLIC_APP_BASE_DOMAIN;
  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  return (
    <section className="border-b border-[var(--border-hairline)] overflow-hidden">
      <div className="py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Application deployments
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Active and recent services in your workspace.
          </p>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Filter apps..."
            className="h-8 w-44 sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
          />
        </div>
      </div>

      {loading ? (
        <div className="p-6 space-y-3">
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Boxes className="w-5 h-5" />}
          title="No applications yet"
          description="Deploy a starter template or connect a Git repository to launch your first service."
          action={
            canMutate ? (
              <Link
                href="/templates"
                className="inline-flex items-center h-8 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
              >
                Browse templates
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">App name</th>
                {showLiveUrl && <th className="px-5 py-3">Live URL</th>}
                <th className="px-5 py-3">Framework</th>
                <th className="px-5 py-3">Branch</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Last deployed</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filtered.map((proj) => {
                const latest = proj.deployments?.[0];
                const rawStatus = proj.archivedAt || (proj.status || "").toUpperCase() === "ARCHIVED"
                  ? "ARCHIVED"
                  : (proj.status || "").toUpperCase() === "STOPPED"
                    ? "STOPPED"
                    : latest?.status || proj.status || "ACTIVE";
                const statusLabel = rawStatus === "ARCHIVED" ? "Archived" : formatStatusLabel(rawStatus);
                const isHealthy = statusLabel === "Live";
                const isErr = statusLabel === "Error";
                const deployedAt = latest?.createdAt || proj.createdAt;
                const liveUrl =
                  latest?.url ||
                  (baseDomain ? `https://${proj.name.toLowerCase()}.${baseDomain}` : null);

                return (
                  <tr key={proj.id} className="hover:bg-[var(--bg-elevated)]/40">
                    <td className="px-5 py-3.5">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Link
                            href={`/projects/${proj.id}`}
                            className="font-display font-semibold text-[var(--text-primary)] hover:text-[#0EA5E9]"
                          >
                            {proj.name}
                          </Link>
                          {proj.sourceType === "ARCHIVE" && (
                            <span className="font-mono text-[9px] px-1.5 py-0.5 rounded border border-[#0EA5E9]/30 bg-[#0EA5E9]/10 text-[#0EA5E9]">
                              ZIP
                            </span>
                          )}
                          {(proj.replicas ?? 1) > 1 && (
                            <span className="font-mono text-[9px] px-1.5 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                              {proj.replicas}x
                            </span>
                          )}
                        </div>
                        {Array.isArray(proj.tags) && proj.tags.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {proj.tags.map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => onTagClick?.(t)}
                                className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[#0EA5E9] hover:text-[#0EA5E9] cursor-pointer"
                              >
                                #{t}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>
                    {showLiveUrl && (
                      <td className="px-5 py-3.5 font-mono text-[11px]">
                        {liveUrl ? (
                          <a
                            href={liveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[#0EA5E9] hover:underline inline-flex items-center gap-1"
                          >
                            <span className="truncate max-w-[220px]">{liveUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-[var(--text-muted)]">Pending</span>
                        )}
                      </td>
                    )}
                    <td className="px-5 py-3.5 text-[var(--text-muted)]">
                      {formatFrameworkLabel(proj.framework)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-[11px] text-[var(--text-muted)]">
                      {latest?.branch || proj.branch || "main"}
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
                      {isErr && latest?.failureReason && (
                        <p
                          className="text-[11px] text-[#EF4444] mt-1 max-w-[240px] truncate"
                          title={latest.failureReason}
                        >
                          {latest.failureReason}
                        </p>
                      )}
                    </td>
                    <td
                      className="px-5 py-3 text-[var(--text-muted)] whitespace-nowrap"
                      title={formatFullDate(deployedAt)}
                    >
                      {formatRelativeTime(deployedAt)}
                    </td>
                    <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                      {!showLiveUrl && liveUrl && isHealthy && (
                        <a
                          href={liveUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#0EA5E9] hover:underline"
                        >
                          <span>Visit</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {onToggleArchive && (
                        <button
                          type="button"
                          disabled={archivingId === proj.id}
                          onClick={() => onToggleArchive(proj)}
                          className="inline-flex items-center px-2.5 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-amber-500/50 cursor-pointer disabled:opacity-50"
                        >
                          {archivingId === proj.id
                            ? "..."
                            : proj.archivedAt
                              ? "Unarchive"
                              : "Archive"}
                        </button>
                      )}
                      <Link
                        href={`/projects/${proj.id}`}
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
      )}
    </section>
  );
}
