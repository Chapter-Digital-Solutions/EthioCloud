"use client";

import { useEffect, useState } from "react";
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
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    api
      .get<DashboardProject[]>("/projects")
      .then((res) => {
        if (Array.isArray(res.data)) setProjects(res.data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Projects">
      <PageContainer>
        <PageHeader
          title="Projects"
          description="Deployed services, live URLs, frameworks, and runtime status."
        />

        <ProjectsLedger
          projects={projects}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          loading={loading}
          canMutate={canMutate}
          showLiveUrl
        />
      </PageContainer>
    </ConsoleShell>
  );
}
