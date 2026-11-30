"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell, type ConsoleUser } from "../../components/console/ConsoleShell";
import { useOrgRole } from "../../hooks/useOrgRole";
import { WorkspaceTelemetryStrip } from "../../components/dashboard/WorkspaceTelemetryStrip";
import { ProjectsLedger } from "../../components/dashboard/ProjectsLedger";
import { ResourceMetricsPanel } from "../../components/dashboard/ResourceMetricsPanel";
import { DomainsSslLedger } from "../../components/dashboard/DomainsSslLedger";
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
        if (Array.isArray(projRes.data)) {
          setProjects(projRes.data);
        }
        if (metricsRes?.data) {
          setMetrics(metricsRes.data);
        }
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.removeItem("user");
          window.location.href = "/login";
        }
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Overview" user={user}>
      <div className="space-y-8">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              WORKSPACE CONTROL PLANE
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
            >
              Welcome back,{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                {user?.firstName || "Developer"}
              </span>
              .
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Here&apos;s what&apos;s happening with your applications and infrastructure today.
            </p>
          </div>

          {canMutate && (
            <Link
              href="/new"
              className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-2 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Deployment &rarr;</span>
            </Link>
          )}
        </section>

        <WorkspaceTelemetryStrip
          metrics={metrics}
          projectsCount={projects.length}
          loading={loading}
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-6">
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
      </div>
    </ConsoleShell>
  );
}
