"use client";

import { StatCard } from "../console/StatCard";
import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  projectsCount: number;
  loading: boolean;
}

export function WorkspaceTelemetryStrip({ metrics, projectsCount, loading }: Props) {
  const totalApps = metrics?.counts.totalApplications ?? projectsCount;
  const running = metrics?.counts.runningDeployments ?? 0;
  const failed = metrics?.monitoring.failedDeployments ?? 0;
  const databases = metrics?.counts.databases ?? 0;
  const domains = metrics?.counts.domains ?? 0;

  return (
    <section className="grid grid-cols-2 lg:grid-cols-4 border-y border-[var(--border-hairline)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
      <StatCard
        label="Total applications"
        value={totalApps}
        loading={loading}
      />
      <StatCard
        label="Running deployments"
        value={running}
        dotColor={running > 0 ? "emerald" : "grey"}
        sublabel={`${running} live, ${failed} failed`}
        loading={loading}
      />
      <StatCard
        label="Databases"
        value={databases}
        loading={loading}
      />
      <StatCard
        label="Domains"
        value={domains}
        loading={loading}
      />
    </section>
  );
}
