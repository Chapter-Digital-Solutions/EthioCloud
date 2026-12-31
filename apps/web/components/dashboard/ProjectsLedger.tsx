"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Boxes, ExternalLink, Search } from "lucide-react";
import { EmptyState } from "../console/EmptyState";
import {
  formatFrameworkLabel,
  formatFullDate,
  formatRelativeTime,
} from "../../lib/format";
import type { DashboardProject } from "./types";

export type ProjectStatusKey =
  | "live"
  | "building"
  | "queued"
  | "failed"
  | "stopped"
  | "archived"
  | "not-deployed";

/** Status truth: derived from the latest deployment, never from project.status alone. */
export function projectStatusKey(proj: DashboardProject): ProjectStatusKey {
  if (proj.archivedAt || (proj.status || "").toUpperCase() === "ARCHIVED") return "archived";
  if ((proj.status || "").toUpperCase() === "STOPPED") return "stopped";
  const latest = proj.deployments?.[0];
  if (!latest) return "not-deployed";
  const s = (latest.status || "").toUpperCase();
  if (s === "READY") return "live";
  if (s === "BUILDING") return "building";
  if (s === "QUEUED") return "queued";
  if (s === "ERROR" || s === "FAILED") return "failed";
  if (s === "CANCELLED") return "stopped";
  if (s === "STOPPED") return "stopped";
  return "not-deployed";
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatusKey, string> = {
  live: "Live",
  building: "Building",
  queued: "Queued",
  failed: "Failed",
  stopped: "Stopped",
  archived: "Archived",
  "not-deployed": "Not deployed",
};

const STATUS_BADGE: Record<ProjectStatusKey, string> = {
  live: "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]",
  building: "border-amber-500/35 bg-amber-500/10 text-amber-400",
  queued: "border-amber-500/35 bg-amber-500/10 text-amber-400",
  failed: "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]",
  stopped: "border-zinc-500/35 bg-zinc-500/10 text-zinc-400",
  archived: "border-zinc-500/35 bg-zinc-500/10 text-zinc-400",
  "not-deployed": "border-[var(--border-hairline)] text-[var(--text-muted)]",
};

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
  /** Optional status filter controlled by the parent page. */
  statusFilter?: ProjectStatusKey | "all";
  pageSize?: number;
}

type SortKey = "recent" | "name" | "status";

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
  statusFilter = "all",
  pageSize = 10,
}: Props) {
  const [sort, setSort] = useState<SortKey>("recent");
  const [visibleCount, setVisibleCount] = useState(pageSize);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = projects.filter((p) => {
      if (statusFilter !== "all" && projectStatusKey(p) !== statusFilter) return false;
      if (!q) return true;
      return [p.name, p.framework, p.status, ...(p.tags || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    const sorted = [...rows];
    if (sort === "name") sorted.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "status")
      sorted.sort((a, b) =>
        PROJECT_STATUS_LABELS[projectStatusKey(a)].localeCompare(
          PROJECT_STATUS_LABELS[projectStatusKey(b)],
        ),
      );
    else
      sorted.sort(
        (a, b) =>
          new Date(b.deployments?.[0]?.createdAt || b.createdAt).getTime() -
          new Date(a.deployments?.[0]?.createdAt || a.createdAt).getTime(),
      );
    return sorted;
  }, [projects, searchQuery, statusFilter, sort]);

  const visible = filtered.slice(0, visibleCount);
  const q = searchQuery.trim();

  return (
    <section className="border-b border-[var(--border-hairline)] overflow-hidden">
      <div className="py-4 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Application deployments
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            {loading
              ? "Loading services…"
              : `${filtered.length} of ${projects.length} service${projects.length === 1 ? "" : "s"} shown. Status comes from each project's latest deployment.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="projects-sort">Sort projects</label>
          <select
            id="projects-sort"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer"
          >
            <option value="recent">Most recent deploy</option>
            <option value="name">Name A–Z</option>
            <option value="status">Status</option>
          </select>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter by name, framework, tag..."
              aria-label="Filter projects"
              className="h-10 w-full sm:w-64 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="p-6 space-y-3" aria-label="Loading projects">
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
          <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
        </div>
      ) : filtered.length === 0 ? (
        projects.length > 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">
              No projects match the current filter{q ? ` (“${q}”)` : ""}.
            </p>
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="inline-flex items-center h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
            >
              Clear search
            </button>
          </div>
        ) : (
          <EmptyState
            icon={<Boxes className="w-5 h-5" />}
            title="No applications yet"
            description={
              canMutate
                ? "Deploy a starter template or connect a Git repository to launch your first service."
                : "No applications in this workspace yet. An Owner or Developer can deploy the first one."
            }
            action={
              canMutate ? (
                <span className="inline-flex flex-wrap justify-center gap-2">
                  <Link
                    href="/new"
                    className="inline-flex items-center h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold"
                  >
                    New project
                  </Link>
                  <Link
                    href="/templates"
                    className="inline-flex items-center h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold"
                  >
                    Browse templates
                  </Link>
                </span>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--border-hairline)] text-xs font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3">App name</th>
                  {showLiveUrl && <th className="px-4 py-3">Live URL</th>}
                  <th className="px-4 py-3">Framework</th>
                  <th className="px-4 py-3">Branch</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last deployed</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {visible.map((proj) => {
                  const latest = proj.deployments?.[0];
                  const statusKey = projectStatusKey(proj);
                  const deployedAt = latest?.createdAt || proj.createdAt;
                  // Only link a URL when the deployment that owns it is actually READY.
                  const liveUrl =
                    latest?.url && (latest.status || "").toUpperCase() === "READY"
                      ? latest.url
                      : null;

                  return (
                    <tr key={proj.id} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="px-4 py-3.5">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Link
                              href={`/projects/${proj.id}`}
                              className="font-display font-semibold text-[var(--text-primary)] hover:text-[#10B981]"
                            >
                              {proj.name}
                            </Link>
                            {proj.sourceType === "ARCHIVE" && (
                              <span className="font-mono text-xs px-1.5 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                                ZIP
                              </span>
                            )}
                            {proj.sourceType === "TEMPLATE" && (
                              <span className="font-mono text-xs px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]">
                                Template
                              </span>
                            )}
                            {(proj.replicas ?? 1) > 1 && (
                              <span className="font-mono text-xs px-1.5 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                                {proj.replicas}x
                              </span>
                            )}
                          </div>
                          {Array.isArray(proj.tags) && proj.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {proj.tags.map((t) =>
                                onTagClick ? (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => onTagClick(t)}
                                    aria-label={`Filter by tag ${t}`}
                                    className="font-mono text-xs px-2 py-1 min-h-8 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[#10B981] hover:text-[#10B981] cursor-pointer"
                                  >
                                    #{t}
                                  </button>
                                ) : (
                                  <span
                                    key={t}
                                    className="font-mono text-xs px-2 py-1 rounded border border-[var(--border-hairline)] text-[var(--text-muted)]"
                                  >
                                    #{t}
                                  </span>
                                ),
                              )}
                            </div>
                          )}
                        </div>
                      </td>
                      {showLiveUrl && (
                        <td className="px-4 py-3.5 font-mono text-xs">
                          {liveUrl ? (
                            <a
                              href={liveUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#10B981] hover:underline inline-flex items-center gap-1"
                            >
                              <span className="truncate max-w-[180px]">{liveUrl}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-[var(--text-muted)]">
                              {statusKey === "not-deployed"
                                ? "Not deployed"
                                : statusKey === "failed"
                                  ? "Deploy failed"
                                  : "Not live"}
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-[var(--text-muted)]">
                        {formatFrameworkLabel(proj.framework)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-[var(--text-muted)]">
                        {latest?.branch || proj.branch || "—"}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-xs font-medium border ${STATUS_BADGE[statusKey]}`}
                        >
                          {PROJECT_STATUS_LABELS[statusKey]}
                        </span>
                        {statusKey === "failed" && latest?.failureReason && (
                          <p
                            className="text-xs text-[#EF4444] mt-1 max-w-[240px] truncate"
                            title={latest.failureReason}
                          >
                            {latest.failureReason}
                          </p>
                        )}
                      </td>
                      <td
                        className="px-4 py-3 text-[var(--text-muted)] whitespace-nowrap"
                        title={formatFullDate(deployedAt)}
                      >
                        {latest ? formatRelativeTime(deployedAt) : "Never"}
                      </td>
                      <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                        {!showLiveUrl && liveUrl && (
                          <a
                            href={liveUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#10B981] hover:underline"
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
                            className="inline-flex items-center min-h-10 px-3 py-1.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-amber-500/50 cursor-pointer disabled:opacity-50"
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
                          className="inline-flex items-center min-h-10 px-3 py-1.5 rounded border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[#10B981]"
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
          {filtered.length > visibleCount && (
            <div className="py-3 text-center">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + pageSize)}
                className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer"
              >
                Show more ({filtered.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
