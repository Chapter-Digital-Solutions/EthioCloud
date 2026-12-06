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
import { SystemSummaryReport } from "../../components/dashboard/SystemSummaryReport";
import { OnboardingChecklist } from "../../components/dashboard/OnboardingChecklist";
import type { DashboardProject, OverviewMetrics } from "../../components/dashboard/types";

export default function DashboardPage() {
  const { canMutate } = useOrgRole();
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [metricsRange, setMetricsRange] = useState<"1h" | "24h" | "7d">("7d");
  const [metricsLoading, setMetricsLoading] = useState(false);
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
      api
        .get<OverviewMetrics>("/projects/metrics/overview?range=7d")
        .catch(() => ({ data: null })),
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

  const handleMetricsRangeChange = async (nextRange: "1h" | "24h" | "7d") => {
    setMetricsRange(nextRange);
    setMetricsLoading(true);
    try {
      const res = await api.get<OverviewMetrics>(
        `/projects/metrics/overview?range=${nextRange}`,
      );
      if (res?.data) setMetrics(res.data);
    } catch {
      // keep existing metrics on transient error
    } finally {
      setMetricsLoading(false);
    }
  };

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

        <ProjectsLedger
          projects={projects}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          loading={loading}
          canMutate={canMutate}
          showLiveUrl
        />

        <ResourceMetricsPanel
          metrics={metrics}
          loading={loading || metricsLoading}
          range={metricsRange}
          onRangeChange={handleMetricsRangeChange}
        />

        <SystemSummaryReport metrics={metrics} loading={loading} />

        <DomainsSslLedger
          domains={metrics?.domains ?? []}
          loading={loading}
        />

        {!loading && (
          <OnboardingChecklist
            hasApps={hasLiveApp}
            hasDbs={(metrics?.counts.databases ?? 0) > 0}
            hasDomains={(metrics?.counts.domains ?? 0) > 0}
          />
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
