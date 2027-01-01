"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Database, Globe, Plus, RefreshCw, ShieldCheck } from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell, type ConsoleUser } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { useOrgRole } from "../../hooks/useOrgRole";
import { WorkspaceTelemetryStrip } from "../../components/dashboard/WorkspaceTelemetryStrip";
import { ProjectsLedger, projectStatusKey } from "../../components/dashboard/ProjectsLedger";
import { ResourceMetricsPanel } from "../../components/dashboard/ResourceMetricsPanel";
import { DomainsSslLedger } from "../../components/dashboard/DomainsSslLedger";
import { SystemSummaryReport } from "../../components/dashboard/SystemSummaryReport";
import {
  MetricsRangeBar,
  metricsWindowLabel,
  metricsWindowQuery,
  type MetricsWindow,
} from "../../components/dashboard/MetricsRangeBar";
import { OnboardingChecklist } from "../../components/dashboard/OnboardingChecklist";
import type { DashboardProject, OverviewMetrics } from "../../components/dashboard/types";

interface SpendGuardState {
  monthlyCapEtb: number | null;
  autoPause: boolean;
  spentEtb: number;
  remainingEtb: number | null;
  percentUsed: number | null;
  periodEnd: string;
  status: "ok" | "warning" | "exceeded";
}

export default function DashboardPage() {
  const { canMutate, isOwner } = useOrgRole();
  const [loadError, setLoadError] = useState("");
  const [user, setUser] = useState<ConsoleUser | null>(null);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [metricsWindow, setMetricsWindow] = useState<MetricsWindow>({
    kind: "preset",
    range: "7d",
  });
  const metricsWindowRef = useRef<MetricsWindow>(metricsWindow);
  metricsWindowRef.current = metricsWindow;
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [spendGuard, setSpendGuard] = useState<SpendGuardState | null>(null);
  const [spendGuardError, setSpendGuardError] = useState(false);

  const loadWorkspace = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setLoadError("");
    try {
      const [projRes, metricsRes, guardRes] = await Promise.all([
        api.get<DashboardProject[]>("/projects"),
        api
          .get<OverviewMetrics>(
            `/projects/metrics/overview?${metricsWindowQuery(metricsWindowRef.current)}`,
          )
          .catch((err) => {
          const status = (err as { response?: { status?: number } })?.response?.status;
          setLoadError(
            status === 404
              ? "Metrics endpoint not found on the API — your API copy is older than this web copy. Restart both from the same updated folder, then Retry."
              : `Workspace loaded, but metrics could not be loaded${status ? ` (API ${status})` : " (API unreachable)"} — usage and counts below are unavailable, not zero.`,
          );
          return { data: null };
        }),
        api.get<SpendGuardState>("/billing/spend-guard").catch(() => {
          setSpendGuardError(true);
          return { data: null };
        }),
      ]);
      if (Array.isArray(projRes.data)) setProjects(projRes.data);
      if (metricsRes?.data) setMetrics(metricsRes.data);
      if (guardRes?.data) {
        setSpendGuard(guardRes.data);
        setSpendGuardError(false);
      }
      setLastUpdated(new Date());
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        localStorage.removeItem("user");
        window.location.href = "/login";
      } else {
        setLoadError(
          "Could not load your workspace from the API. Nothing below is cached or sample data — retry when the API is reachable.",
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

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
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleMetricsWindowChange = async (nextWindow: MetricsWindow) => {
    const previousWindow = metricsWindow;
    setMetricsWindow(nextWindow);
    setMetricsLoading(true);
    try {
      const res = await api.get<OverviewMetrics>(
        `/projects/metrics/overview?${metricsWindowQuery(nextWindow)}`,
      );
      if (res?.data) setMetrics(res.data);
    } catch {
      setMetricsWindow(previousWindow);
      setLoadError("Metrics could not be refreshed; showing the last values the API returned.");
    } finally {
      setMetricsLoading(false);
    }
  };

  const hasLiveApp = (metrics?.counts.runningDeployments ?? 0) > 0;

  const alerts = useMemo(() => {
    const items: Array<{ key: string; tone: "error" | "warn"; text: string; href: string; cta: string }> = [];
    for (const p of projects) {
      const key = projectStatusKey(p);
      if (key === "failed") {
        items.push({
          key: `failed-${p.id}`,
          tone: "error",
          text: `${p.name}: latest deployment failed${p.deployments?.[0]?.failureReason ? ` — ${p.deployments[0].failureReason}` : ""}`,
          href: `/projects/${p.id}`,
          cta: "Inspect",
        });
      }
    }
    const inFlight = projects.filter((p) => ["queued", "building"].includes(projectStatusKey(p)));
    if (inFlight.length > 0) {
      items.push({
        key: "inflight",
        tone: "warn",
        text: `${inFlight.length} deployment${inFlight.length === 1 ? "" : "s"} queued or building (${inFlight.map((p) => p.name).join(", ")}). Nothing is live until the build finishes.`,
        href: "/deployments",
        cta: "View deployments",
      });
    }
    const pendingDomains = (metrics?.domains ?? []).filter(
      (d) => d.status !== "ACTIVE" || (d.sslStatus || "").toUpperCase() === "PENDING_PROXY",
    );
    if (pendingDomains.length > 0) {
      items.push({
        key: "domains",
        tone: "warn",
        text: `${pendingDomains.length} domain${pendingDomains.length === 1 ? "" : "s"} still need DNS verification or route sync (${pendingDomains.map((d) => d.domain).join(", ")}).`,
        href: "/domains",
        cta: "Fix domains",
      });
    }
    if (spendGuard && spendGuard.status !== "ok") {
      items.push({
        key: "spend",
        tone: spendGuard.status === "exceeded" ? "error" : "warn",
        text:
          spendGuard.status === "exceeded"
            ? `Birr Spend Guard cap reached: ${spendGuard.spentEtb.toLocaleString()} ETB spent of ${spendGuard.monthlyCapEtb?.toLocaleString()} ETB cap. New paid resources are blocked${spendGuard.autoPause ? " and auto-pause is on" : ""}.`
            : `Birr Spend Guard warning: ${spendGuard.spentEtb.toLocaleString()} ETB spent of ${spendGuard.monthlyCapEtb?.toLocaleString()} ETB cap (${spendGuard.percentUsed ?? "—"}%).`,
        href: "/billing",
        cta: "Review billing",
      });
    }
    return items;
  }, [projects, metrics, spendGuard]);

  return (
    <ConsoleShell breadcrumb="Overview" user={user}>
      <PageContainer>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <PageHeader title={"Overview"} description={"Everything in your workspace at a glance: your apps, whether they are running well, and how much you are using. First step: open a project, or create a new one."} />
          <div className="flex items-center gap-3 pt-1">
            {lastUpdated && (
              <span className="font-mono text-xs text-[var(--text-muted)]">
                Updated {lastUpdated.toLocaleTimeString()}
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadWorkspace(true)}
              disabled={refreshing || loading}
              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        {loadError && (
          <div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            {loadError}{" "}
            <button type="button" className="underline cursor-pointer min-h-10 px-2 font-semibold" onClick={() => void loadWorkspace(true)}>
              Retry
            </button>
          </div>
        )}

        {!loading && metrics?.unavailable && metrics.unavailable.length > 0 && (
          <div role="alert" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
            Some metrics could not be loaded ({metrics.unavailable.join(", ")}) — those counts show
            “—”, not zero. Everything else below is real.{" "}
            <button type="button" className="underline cursor-pointer min-h-10 px-2 font-semibold" onClick={() => void loadWorkspace(true)}>
              Retry
            </button>
          </div>
        )}

        {!loading && alerts.length > 0 && (
          <section aria-label="Workspace alerts" className="space-y-2">
            {alerts.map((alert) => (
              <div
                key={alert.key}
                role="alert"
                className={`rounded-md border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
                  alert.tone === "error"
                    ? "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-300"
                }`}
              >
                <span className="inline-flex items-start gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-px" />
                  <span>{alert.text}</span>
                </span>
                <Link href={alert.href} className="underline font-semibold shrink-0 min-h-10 inline-flex items-center">
                  {alert.cta}
                </Link>
              </div>
            ))}
          </section>
        )}

        {/* Spend Guard summary — the Birr cap, visible on the overview */}
        {!loading && (
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="inline-flex items-center gap-2 min-w-0">
              <ShieldCheck className="w-4 h-4 text-[#10B981] shrink-0" />
              {spendGuardError || !spendGuard ? (
                <span className="text-[var(--text-muted)]">
                  Birr Spend Guard status could not be loaded — check Billing before creating paid resources.
                </span>
              ) : spendGuard.monthlyCapEtb === null ? (
                <span className="text-[var(--text-muted)]">
                  <strong className="text-[var(--text-primary)]">Birr Spend Guard:</strong> no monthly
                  cap set — {spendGuard.spentEtb.toLocaleString()} ETB spent this period.
                  {isOwner ? " Set a hard cap so a runaway app cannot surprise you." : " Ask the workspace owner to set a hard cap."}
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">
                  <strong className="text-[var(--text-primary)]">Birr Spend Guard:</strong>{" "}
                  {spendGuard.spentEtb.toLocaleString()} / {spendGuard.monthlyCapEtb.toLocaleString()} ETB
                  this period
                  {spendGuard.remainingEtb !== null
                    ? ` · ${spendGuard.remainingEtb.toLocaleString()} ETB remaining`
                    : ""}
                  {spendGuard.autoPause ? " · auto-pause on" : " · auto-pause off"}
                </span>
              )}
            </span>
            <Link href="/billing" className="text-[#10B981] hover:underline font-semibold shrink-0 min-h-10 inline-flex items-center">
              {spendGuard?.monthlyCapEtb === null && isOwner ? "Set a cap →" : "Billing →"}
            </Link>
          </section>
        )}

        <WorkspaceTelemetryStrip
          metrics={metrics}
          projectsCount={projects.length}
          loading={loading}
        />

        {canMutate && !loading && (
          <nav aria-label="Next actions" className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[var(--text-muted)] mr-1">Next:</span>
            <Link href="/new" className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold">
              <Plus className="w-3.5 h-3.5" /> New project
            </Link>
            <Link href="/databases/new" className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold">
              <Database className="w-3.5 h-3.5" /> Add database
            </Link>
            <Link href="/domains" className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold">
              <Globe className="w-3.5 h-3.5" /> Connect domain
            </Link>
            <Link href="/deployments" className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold">
              Deployment history
            </Link>
          </nav>
        )}
        {!canMutate && !loading && (
          <p className="text-xs text-[var(--text-muted)]">
            You have read-only VIEWER access to this workspace — you can inspect everything, but
            creating or changing resources needs an Owner or Developer.
          </p>
        )}

        <ProjectsLedger
          projects={projects}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          loading={loading}
          canMutate={canMutate}
          showLiveUrl
        />

        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-hairline)] pb-2">
          <p className="text-xs text-[var(--text-muted)] max-w-xl">
            Date range for usage, deployment activity, and health. Live values such as
            Apps running do not change with the dates.
          </p>
          <MetricsRangeBar
            value={metricsWindow}
            onChange={(next) => void handleMetricsWindowChange(next)}
            busy={metricsLoading}
          />
        </div>

        <details className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-xs text-[var(--text-muted)]">
          <summary className="cursor-pointer font-medium text-[var(--text-primary)] min-h-10 inline-flex items-center">
            Page guide — Health, deployments and usage
          </summary>
          <p className="pb-2 leading-relaxed max-w-3xl">
            Health &amp; deployments and Deployment activity pair windowed reliability and
            resource cards (Today, Yesterday, 7d, 30d, or a custom range up to 90 days) with
            point-in-time container state. Build outcomes — success rate, failed count, and
            the activity series — follow the selected dates. Apps running, CPU, and memory
            are live values. See the{" "}
            <Link href="/monitoring" className="text-[#10B981] hover:underline">
              full telemetry page
            </Link>{" "}
            for per-project detail.
          </p>
        </details>

        <ResourceMetricsPanel
          metrics={metrics}
          loading={loading || metricsLoading}
          windowLabel={metricsWindowLabel(metricsWindow)}
        />

        <SystemSummaryReport
          metrics={metrics}
          loading={loading || metricsLoading}
          windowLabel={metricsWindowLabel(metricsWindow)}
        />

        <DomainsSslLedger domains={metrics ? metrics.domains : null} loading={loading} />

        {!loading && (
          <OnboardingChecklist
            hasApps={hasLiveApp}
            hasDbs={(metrics?.counts.databases ?? 0) > 0}
            hasDomains={(metrics?.counts.domains ?? 0) > 0}
            canMutate={canMutate}
          />
        )}
      </PageContainer>
    </ConsoleShell>
  );
}
