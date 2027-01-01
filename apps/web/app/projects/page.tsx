"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Boxes, Tag } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import {
  ProjectsLedger,
  projectStatusKey,
  PROJECT_STATUS_LABELS,
  type ProjectStatusKey,
} from "../../components/dashboard/ProjectsLedger";
import { RefreshCw } from "lucide-react";
import type { DashboardProject } from "../../components/dashboard/types";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";
import { MonorepoImportPanel } from "./monorepo-import-panel";

export default function ProjectsIndexPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState<string>("");
  const [viewMode, setViewMode] = useState<"active" | "archived">("active");
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [statusFilter, setStatusFilter] = useState<ProjectStatusKey | "all">("all");

  const fetchProjects = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const params = new URLSearchParams();
      params.set("archived", viewMode === "archived" ? "true" : "false");
      if (selectedTag) params.set("tag", selectedTag);
      const [projRes, tagsRes] = await Promise.all([
        api.get<DashboardProject[]>(`/projects?${params.toString()}`),
        api.get<{ tags: string[] }>("/projects/tags").catch(() => { setFeedback({ ok: false, text: "Tag filters could not be loaded." }); return { data: { tags: [] } }; }),
      ]);
      if (Array.isArray(projRes.data)) setProjects(projRes.data);
      if (Array.isArray(tagsRes.data?.tags)) setAllTags(tagsRes.data.tags);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      setLoadError(getApiErrorMessage(err, "Projects could not be loaded from the API — this list may be incomplete, not empty."));
    } finally {
      setLoading(false);
    }
  }, [viewMode, selectedTag]);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    void fetchProjects();
  }, [fetchProjects]);

  const handleToggleArchive = async (proj: DashboardProject) => {
    if (
      !proj.archivedAt &&
      !window.confirm(
        `Archive '${proj.name}'? Its containers stop and the live URL goes offline. Deployments, databases, domains and data are kept, and you can unarchive later.`,
      )
    ) {
      return;
    }
    setActioningId(proj.id);
    setFeedback(null);
    try {
      const isArchived = Boolean(proj.archivedAt);
      const res = await api.post(
        `/projects/${proj.id}/${isArchived ? "unarchive" : "archive"}`,
      );
      setFeedback({
        ok: true,
        text:
          res.data?.message ||
          (isArchived ? "Project unarchived." : "Project archived cleanly."),
      });
      await fetchProjects();
    } catch (err) {
      setFeedback({ ok: false, text: getApiErrorMessage(err, "Failed to update project archive state.") });
    } finally {
      setActioningId(null);
    }
  };

  return (
    <ConsoleShell breadcrumb="Projects">
      <PageContainer>
        <PageHeader
          title="Projects"
          description="All your apps and whether each one is live. First step: click a project to open it, or create a new project."
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
            <button
              type="button"
              onClick={() => setViewMode("active")}
              aria-pressed={viewMode === "active"}
              className={`min-h-10 px-3 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                viewMode === "active"
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Boxes className="w-3.5 h-3.5" />
              <span>Active Projects</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("archived")}
              aria-pressed={viewMode === "archived"}
              className={`min-h-10 px-3 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                viewMode === "archived"
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              <span>Archived Projects</span>
            </button>
          </div>

          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-mono text-[var(--text-muted)] mr-1">
                <Tag className="w-3 h-3" />
                Filter:
              </span>
              <button
                type="button"
                onClick={() => setSelectedTag("")}
                className={`px-2.5 py-1.5 min-h-9 rounded text-xs font-mono border cursor-pointer ${
                  selectedTag === ""
                    ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                    : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                All
              </button>
              {allTags.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setSelectedTag(selectedTag === t ? "" : t)}
                  className={`px-2.5 py-1.5 min-h-9 rounded text-xs font-mono border cursor-pointer ${
                    selectedTag === t
                      ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  #{t}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
            {(["all", "live", "building", "queued", "failed", "stopped", "not-deployed"] as const).map((key) => {
              const count = key === "all" ? projects.length : projects.filter((p) => projectStatusKey(p) === key).length;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className={`px-2.5 min-h-9 rounded text-xs font-mono border cursor-pointer ${
                    statusFilter === key
                      ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {key === "all" ? "All" : PROJECT_STATUS_LABELS[key]} ({count})
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void fetchProjects()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only VIEWER access: you can inspect projects, but creating, archiving, or deploying needs an Owner or Developer.
          </p>
        )}
        {projects.length >= 200 && (
          <p className="text-xs text-amber-400">
            Showing the first 200 projects returned by the API — use search or tag filters to narrow the list.
          </p>
        )}

        {loadError && (<div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">{loadError} <button type="button" className="underline cursor-pointer" onClick={() => void fetchProjects()}>Retry</button></div>)}

        {feedback && (
          <div
            role={feedback.ok ? "status" : "alert"}
            className={`rounded-md border px-4 py-2.5 text-xs font-mono ${
              feedback.ok
                ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                : "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
            }`}
          >
            {feedback.text}
          </div>
        )}

        {viewMode === "active" && (
          <MonorepoImportPanel
            canMutate={canMutate}
            onCreated={() => void fetchProjects()}
          />
        )}

        <ProjectsLedger
          projects={projects}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          loading={loading}
          canMutate={canMutate}
          showLiveUrl={viewMode === "active"}
          onToggleArchive={canMutate ? handleToggleArchive : undefined}
          archivingId={actioningId}
          onTagClick={(tag) => setSelectedTag(selectedTag === tag ? "" : tag)}
          statusFilter={statusFilter}
        />
      </PageContainer>
    </ConsoleShell>
  );
}
