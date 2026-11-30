"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { ConsoleShell, type ConsoleUser } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { useOrgRole } from "../../hooks/useOrgRole";
import { WorkspaceTelemetryStrip } from "../../components/dashboard/WorkspaceTelemetryStrip";
import { ProjectsLedger } from "../../components/dashboard/ProjectsLedger";
import { ResourceMetricsPanel } from "../../components/dashboard/ResourceMetricsPanel";
import { DomainsSslLedger } from "../../components/dashboard/DomainsSslLedger";
import { OnboardingChecklist } from "../../components/dashboard/OnboardingChecklist";
import type { DashboardProject, OverviewMetrics } from "../../components/dashboard/types";

export default function DashboardPage() {
  const { canMutate } = useOrgRole();
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const rawUser = localStorage.getItem("user");
    if (!rawUser) {
      window.location.href = "/login";
      return;
    }
    try {
      setUser(JSON.parse(rawUser));
    } catch {
      localStorage.removeItem("user");
      window.location.href = "/login";
      return;
    }

    Promise.all([
      api.get<DashboardProject[]>("/projects"),
      api.get<OverviewMetrics>("/projects/metrics/overview").catch(() => ({ data: null })),
    ])
      .then(([projRes, metricsRes]) => {
        if (Array.isArray(projRes.data)) setProjects(projRes.data);
        if (metricsRes?.data) setMetrics(metricsRes.data);
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.removeItem("user");
          window.location.href = "/login";
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const hasLiveApp = (metrics?.counts.runningDeployments ?? 0) > 0;

  return (
    <ConsoleShell breadcrumb="Overview" user={user}>
      <PageContainer>
        <PageHeader
          title="Overview"
          description="Workspace applications, container health, and resource usage."
        />

        <WorkspaceTelemetryStrip
          metrics={metrics}
          projectsCount={projects.length}
          loading={loading}
        />

        {!loading && (
          <OnboardingChecklist
            hasApps={hasLiveApp}
            hasDbs={(metrics?.counts.databases ?? 0) > 0}
            hasDomains={(metrics?.counts.domains ?? 0) > 0}
          />
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8">
            <ProjectsLedger
              projects={projects}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              loading={loading}
              canMutate={canMutate}
            />
          </div>

          <div className="lg:col-span-4 space-y-6">
            <ResourceMetricsPanel metrics={metrics} loading={loading} />
            <DomainsSslLedger
              domains={metrics?.domains ?? []}
              loading={loading}
            />
          </div>
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
