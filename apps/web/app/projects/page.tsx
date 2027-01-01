"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Boxes, Tag } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { ProjectsLedger } from "../../components/dashboard/ProjectsLedger";
import type { DashboardProject } from "../../components/dashboard/types";
import { api } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

export default function ProjectsIndexPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTag, setSelectedTag] = useState<string>("");
  const [viewMode, setViewMode] = useState<"active" | "archived">("active");
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [actioningId, setActioningId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState("");

  const fetchProjects = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("archived", viewMode === "archived" ? "true" : "false");
      if (selectedTag) params.set("tag", selectedTag);
      const [projRes, tagsRes] = await Promise.all([
        api.get<DashboardProject[]>(`/projects?${params.toString()}`),
        api.get<{ tags: string[] }>("/projects/tags").catch(() => ({ data: { tags: [] } })),
      ]);
      if (Array.isArray(projRes.data)) setProjects(projRes.data);
      if (Array.isArray(tagsRes.data?.tags)) setAllTags(tagsRes.data.tags);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
        return;
      }
      setFeedback(
        err?.response?.data?.message ||
          "Failed to load projects. Please refresh and try again.",
      );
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
    setActioningId(proj.id);
    setFeedback("");
    try {
      const isArchived = Boolean(proj.archivedAt);
      const res = await api.post(
        `/projects/${proj.id}/${isArchived ? "unarchive" : "archive"}`,
      );
      setFeedback(
        res.data?.message ||
          (isArchived ? "Project unarchived." : "Project archived cleanly."),
      );
      await fetchProjects();
    } catch {
      setFeedback("Failed to update project archive state.");
    } finally {
      setActioningId(null);
    }
  };

  return (
    <ConsoleShell breadcrumb="Projects">
      <PageContainer>
        <PageHeader
          title="Projects"
          description="Deployed services, live URLs, tags, archived workloads, and runtime status."
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
            <button
              type="button"
              onClick={() => setViewMode("active")}
              className={`h-8 px-3 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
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
              className={`h-8 px-3 rounded text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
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
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)] mr-1">
                <Tag className="w-3 h-3" />
                Filter:
              </span>
              <button
                type="button"
                onClick={() => setSelectedTag("")}
                className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer ${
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
                  className={`px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer ${
                    selectedTag === t
                      ? "border-[#0EA5E9]/50 bg-[#0EA5E9]/15 text-[#0EA5E9]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  #{t}
                </button>
              ))}
            </div>
          )}
        </div>

        {feedback && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-2.5 text-xs font-mono text-[#10B981]">
            {feedback}
          </div>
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
        />
      </PageContainer>
    </ConsoleShell>
  );
}
