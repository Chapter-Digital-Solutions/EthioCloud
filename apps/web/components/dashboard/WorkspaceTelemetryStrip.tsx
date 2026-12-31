"use client";

import { StatCard } from "../console/StatCard";
import type { OverviewMetrics } from "./types";

interface Props {
  metrics: OverviewMetrics | null;
  projectsCount: number;
  loading: boolean;
}

export function WorkspaceTelemetryStrip({ metrics, projectsCount, loading }: Props) {
  // When metrics failed to load, show "—" rather than invented zeros.
  const unavailable = !loading && metrics === null;
  const totalApps = metrics?.counts.totalApplications ?? projectsCount;
  const running = metrics?.counts.runningDeployments;
  const failed = metrics?.monitoring.failedDeployments;
  const databases = metrics?.counts.databases;
  const domains = metrics?.counts.domains;

  return (
    <section className="grid grid-cols-2 lg:grid-cols-4 border-y border-[var(--border-hairline)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
      <StatCard label="Total applications" value={totalApps} loading={loading} />
      <StatCard
        label="Running deployments"
        value={unavailable || running === null || running === undefined ? "—" : running}
        dotColor={!unavailable && (running ?? 0) > 0 ? "emerald" : "grey"}
        sublabel={
          unavailable
            ? "metrics unavailable"
            : `${running ?? 0} live, ${failed ?? 0} failed in range`
        }
        loading={loading}
      />
      <StatCard
        label="Databases"
        value={unavailable || databases === null || databases === undefined ? "—" : databases}
        sublabel={unavailable || databases === null ? "metrics unavailable" : undefined}
        loading={loading}
      />
      <StatCard
        label="Domains"
        value={unavailable || domains === null || domains === undefined ? "—" : domains}
        sublabel={unavailable || domains === null ? "metrics unavailable" : undefined}
        loading={loading}
      />
    </section>
  );
}
