"use client";

import { useState, FormEvent } from "react";
import {
  Activity,
  Download,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Server,
  Settings2,
  Trash2,
} from "lucide-react";
import { formatRelativeTime } from "../../lib/format";

export interface ServiceProbe {
  name: string;
  status: "HEALTHY" | "DEGRADED" | "DOWN" | "UNCONFIGURED";
  latencyMs: number | null;
  detail: string;
}

export interface ServiceHealthPayload {
  overallStatus: string;
  checkedAt: string;
  apiUptimeSeconds: number;
  apiMemoryRssMb: number;
  services: ServiceProbe[];
}

export interface PlatformResourcesPayload {
  host: {
    hostname: string;
    platform: string;
    cpuCount: number;
    loadAvg: number[];
    totalMemMb: number;
    usedMemMb: number;
    freeMemMb: number;
    uptimeSeconds: number;
  };
  allocated: {
    vcpu: number;
    memoryMb: number;
    activeProjects: number;
    projectReplicas: number;
    databases: number;
    databaseStorageGb: number;
    buckets: number;
    bucketQuotaMb: number;
    bucketUsedMb: number;
    runningPods: number;
    runningWorkers: number;
  };
  telemetry24h: {
    samples: number;
    avgCpuPercent: number;
    avgMemoryMb: number;
  };
}

export interface AdminProjectRow {
  id: string;
  name: string;
  framework: string;
  branch: string;
  status: string;
  cpuLimit: number;
  memoryLimitMb: number;
  replicas: number;
  archivedAt?: string | null;
  owner?: { email: string; firstName: string; lastName: string };
  organization?: { name: string } | null;
  deployments?: Array<{ status: string }>;
}

export interface AdminPlanRow {
  id: string;
  name: string;
  priceEtb: number;
  maxProjects: number;
  maxMemoryMb: number;
  maxCpu: number;
  maxStorageMb: number;
  maxDatabases: number;
  description?: string | null;
  _count?: { subscriptions: number; payments: number };
}

export interface AdminSubscriptionRow {
  id: string;
  planId: string;
  status: string;
  provider: string;
  updatedAt: string;
  user?: { email: string };
  organization?: { name: string } | null;
  plan?: { id: string; name: string; priceEtb: number };
}

export interface AdminTicketRow {
  id: string;
  subject: string;
  description: string;
  priority: string;
  status: string;
  resolutionNote?: string | null;
  createdAt: string;
  user?: { email: string } | null;
  organization?: { name: string } | null;
}

export interface AdminAnnouncementRow {
  id: string;
  title: string;
  message: string;
  severity: string;
  active: boolean;
  createdAt: string;
}

export interface AdminAuditRow {
  id: string;
  actorEmail?: string | null;
  category: string;
  action: string;
  title: string;
  subtitle: string;
  ipAddress?: string | null;
  createdAt: string;
}

export interface AdminSystemConfig {
  maintenanceMode: boolean;
  signupsEnabled: boolean;
  requireEmailVerification: boolean;
  defaultCpuLimit: number;
  defaultMemoryLimitMb: number;
  supportEmail: string;
}

export interface AdminReportPayload {
  generatedAt: string;
  summary: Record<string, number>;
  deploymentsByFramework: Array<{ framework: string; status: string; count: number }>;
  paymentsByProvider: Array<{ provider: string; status: string; transactions: number; amountEtb: number }>;
  revenueByPlan: Array<{ planId: string; planName: string; transactions: number; amountEtb: number }>;
  securityBySeverity: Array<{ severity: string; count: number }>;
}

export function HealthAndResourcesPanel({
  health,
  resources,
  onRefresh,
  busy,
}: {
  health: ServiceHealthPayload | null;
  resources: PlatformResourcesPayload | null;
  onRefresh: () => void;
  busy: boolean;
}) {
  return (
    <div className="space-y-6">
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#10B981]" />
            <div>
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Infrastructure Health &amp; Service Status
              </h2>
              {health && (
                <p className="text-[12px] font-mono text-[var(--text-muted)]">
                  API uptime {health.apiUptimeSeconds}s · RSS {health.apiMemoryRssMb} MB · Overall {health.overallStatus}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="h-8 px-3 rounded semay-btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Probe Services</span>
          </button>
        </div>
        {!health && (
          <p className="px-6 py-6 text-xs text-[var(--text-muted)]">
            Service health unavailable — use Probe Services to retry. This does not mean services are healthy.
          </p>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 p-5">
          {(health?.services || []).map((svc) => (
            <div
              key={svc.name}
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 space-y-1.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)]">{svc.name}</span>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[12px] border ${
                    svc.status === "HEALTHY"
                      ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                      : svc.status === "DOWN"
                        ? "border-rose-500/35 bg-rose-500/10 text-rose-400"
                        : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                  }`}
                >
                  {svc.status}
                  {svc.latencyMs !== null ? ` · ${svc.latencyMs}ms` : ""}
                </span>
              </div>
              <p className="text-[12px] font-mono text-[var(--text-muted)] break-all">
                {svc.detail}
              </p>
            </div>
          ))}
        </div>
      </section>

      {!resources && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-muted)]">
          Platform resource usage unavailable right now.
        </section>
      )}
      {resources && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Overall Platform Resource Usage
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-1">
              <p className="font-mono text-[12px] uppercase text-[var(--text-muted)]">Host Compute</p>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {resources.host.cpuCount} CPUs · {resources.host.usedMemMb}/{resources.host.totalMemMb} MB RAM
              </p>
              <p className="font-mono text-[12px] text-[var(--text-muted)]">
                {resources.host.hostname} ({resources.host.platform}) · load {resources.host.loadAvg.join(", ")}
              </p>
            </div>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-1">
              <p className="font-mono text-[12px] uppercase text-[var(--text-muted)]">Allocated Cluster Quotas</p>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {resources.allocated.vcpu} vCPU · {resources.allocated.memoryMb} MB RAM
              </p>
              <p className="font-mono text-[12px] text-[var(--text-muted)]">
                {resources.allocated.activeProjects} apps ({resources.allocated.projectReplicas} replicas) · {resources.allocated.databases} DBs ({resources.allocated.databaseStorageGb} GB)
              </p>
            </div>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-1">
              <p className="font-mono text-[12px] uppercase text-[var(--text-muted)]">Storage &amp; 24h Telemetry</p>
              <p className="text-sm font-semibold text-[var(--text-primary)]">
                {resources.allocated.bucketUsedMb}/{resources.allocated.bucketQuotaMb} MB S3 · {resources.allocated.runningPods} pods · {resources.allocated.runningWorkers} workers
              </p>
              <p className="font-mono text-[12px] text-[var(--text-muted)]">
                24h avg {resources.telemetry24h.avgCpuPercent}% CPU · {resources.telemetry24h.avgMemoryMb} MB ({resources.telemetry24h.samples} samples)
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

export function ProjectOversightPanel({
  projects,
  search,
  onSearchChange,
  onUpdateProject,
  busyId,
}: {
  projects: AdminProjectRow[];
  search: string;
  onSearchChange: (v: string) => void;
  onUpdateProject: (id: string, body: { status?: "ACTIVE" | "STOPPED"; archived?: boolean }) => void;
  busyId: string | null;
}) {
  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Project Oversight
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Inspect deployed applications across all workspaces and halt or archive non-compliant projects.
          </p>
        </div>
        <input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search project or owner email..."
          className="h-8 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] w-full sm:w-64"
        />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-[var(--border-hairline)] text-[12px] uppercase text-[var(--text-muted)]">
            <tr>
              <th className="px-6 py-3">Project</th>
              <th className="px-6 py-3">Owner / Workspace</th>
              <th className="px-6 py-3">Quota</th>
              <th className="px-6 py-3">State</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {projects.length === 0 && (
              <tr>
                <td colSpan={5} className="px-6 py-8 text-center text-[var(--text-muted)]">
                  {search ? `No projects match "${search}".` : "No projects on the platform yet."}
                </td>
              </tr>
            )}
            {projects.map((p) => (
              <tr key={p.id}>
                <td className="px-6 py-3">
                  <p className="font-display font-semibold text-[var(--text-primary)]">{p.name}</p>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {p.framework} · {p.branch}
                  </p>
                </td>
                <td className="px-6 py-3 text-[var(--text-muted)]">
                  <p>{p.owner?.email}</p>
                  {p.organization?.name && <p className="text-[12px]">{p.organization.name}</p>}
                </td>
                <td className="px-6 py-3 text-[var(--text-muted)]">
                  {p.cpuLimit} vCPU · {p.memoryLimitMb}MB · {p.replicas}x
                </td>
                <td className="px-6 py-3">
                  <span
                    className={`px-2 py-0.5 rounded text-[12px] border ${
                      p.archivedAt
                        ? "border-slate-500/35 bg-slate-500/10 text-slate-400"
                        : p.status === "ACTIVE"
                          ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                    }`}
                  >
                    {p.archivedAt ? "ARCHIVED" : p.status}
                  </span>
                </td>
                <td className="px-6 py-3 text-right space-x-2">
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => {
                      if (
                        p.status === "ACTIVE" &&
                        !window.confirm(`Stop project "${p.name}"? It will go offline for its owner.`)
                      ) {
                        return;
                      }
                      onUpdateProject(p.id, {
                        status: p.status === "ACTIVE" ? "STOPPED" : "ACTIVE",
                      });
                    }}
                    className="px-2.5 py-1 rounded text-[12px] border border-[var(--border-hairline)] hover:bg-[var(--bg-canvas)] cursor-pointer disabled:opacity-40"
                  >
                    {p.status === "ACTIVE" ? "Stop" : "Activate"}
                  </button>
                  <button
                    type="button"
                    disabled={busyId === p.id}
                    onClick={() => {
                      if (
                        !p.archivedAt &&
                        !window.confirm(`Archive project "${p.name}"?`)
                      ) {
                        return;
                      }
                      onUpdateProject(p.id, { archived: !p.archivedAt });
                    }}
                    className="px-2.5 py-1 rounded text-[12px] border border-amber-500/35 text-amber-400 hover:bg-amber-500/10 cursor-pointer disabled:opacity-40"
                  >
                    {p.archivedAt ? "Unarchive" : "Archive"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function BillingAdminPanel({
  plans,
  subscriptions,
  onSavePlan,
  onCreatePlan,
  onUpdateSubscription,
  busyId,
}: {
  plans: AdminPlanRow[];
  subscriptions: AdminSubscriptionRow[];
  onSavePlan: (planId: string, patch: { priceEtb: number; maxProjects: number; maxMemoryMb: number }) => void;
  onCreatePlan: (dto: {
    id: string;
    name: string;
    priceEtb: number;
    maxProjects: number;
    maxMemoryMb: number;
    maxCpu: number;
    maxStorageMb: number;
    maxDatabases: number;
    description?: string;
  }) => Promise<boolean>;
  onUpdateSubscription: (id: string, patch: { planId?: string; status?: "ACTIVE" | "PAST_DUE" | "CANCELLED" }) => void;
  busyId: string | null;
}) {
  const [planEdits, setPlanEdits] = useState<
    Record<string, { priceEtb: string; maxProjects: string; maxMemoryMb: string }>
  >({});
  const [newPlan, setNewPlan] = useState({
    id: "",
    name: "",
    priceEtb: "3500",
    maxProjects: "20",
    maxMemoryMb: "2048",
    maxCpu: "2",
    maxStorageMb: "10240",
    maxDatabases: "5",
    description: "",
  });

  const [planError, setPlanError] = useState("");
  const submitNewPlan = async (e: FormEvent) => {
    e.preventDefault();
    setPlanError("");
    const id = newPlan.id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,49}$/.test(id)) {
      setPlanError("Plan id must start with a letter/number and contain only lowercase letters, numbers, hyphens, or underscores.");
      return;
    }
    const nums = {
      priceEtb: Number(newPlan.priceEtb),
      maxProjects: Number(newPlan.maxProjects),
      maxMemoryMb: Number(newPlan.maxMemoryMb),
      maxCpu: Number(newPlan.maxCpu),
      maxStorageMb: Number(newPlan.maxStorageMb),
      maxDatabases: Number(newPlan.maxDatabases),
    };
    if (
      !Number.isInteger(nums.priceEtb) || nums.priceEtb < 0 ||
      !Number.isInteger(nums.maxProjects) || nums.maxProjects < -1 || nums.maxProjects === 0 ||
      !Number.isInteger(nums.maxMemoryMb) || nums.maxMemoryMb < 64 ||
      !(nums.maxCpu > 0) ||
      !Number.isInteger(nums.maxStorageMb) || nums.maxStorageMb < 0 ||
      !Number.isInteger(nums.maxDatabases) || nums.maxDatabases < -1
    ) {
      setPlanError("Check the numbers: price ≥ 0 ETB, max apps −1 (unlimited) or ≥ 1, RAM ≥ 64 MB, vCPU > 0, storage ≥ 0 MB, databases −1 or ≥ 0.");
      return;
    }
    const ok = await onCreatePlan({
      id,
      name: newPlan.name.trim(),
      ...nums,
      description: newPlan.description.trim() || undefined,
    });
    if (ok) {
      setNewPlan((prev) => ({ ...prev, id: "", name: "", description: "" }));
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-hairline)]">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Subscription Plans
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[12px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-6 py-3">Plan</th>
                <th className="px-6 py-3">Price (ETB)</th>
                <th className="px-6 py-3">Max Apps (-1 unlim)</th>
                <th className="px-6 py-3">Max RAM (MB)</th>
                <th className="px-6 py-3">Subscribers</th>
                <th className="px-6 py-3 text-right">Save</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {plans.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-[var(--text-muted)]">No plans loaded.</td></tr>
              )}
              {plans.map((pl) => {
                const draft = planEdits[pl.id] || {
                  priceEtb: String(pl.priceEtb),
                  maxProjects: String(pl.maxProjects),
                  maxMemoryMb: String(pl.maxMemoryMb),
                };
                return (
                  <tr key={pl.id}>
                    <td className="px-6 py-3">
                      <span className="font-semibold text-[var(--text-primary)]">{pl.name}</span>{" "}
                      <span className="text-[var(--text-muted)]">({pl.id})</span>
                    </td>
                    <td className="px-6 py-3">
                      <input
                        type="number"
                        value={draft.priceEtb}
                        onChange={(e) =>
                          setPlanEdits((prev) => ({
                            ...prev,
                            [pl.id]: { ...draft, priceEtb: e.target.value },
                          }))
                        }
                        className="w-24 min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                      />
                    </td>
                    <td className="px-6 py-3">
                      <input
                        type="number"
                        value={draft.maxProjects}
                        onChange={(e) =>
                          setPlanEdits((prev) => ({
                            ...prev,
                            [pl.id]: { ...draft, maxProjects: e.target.value },
                          }))
                        }
                        className="w-20 min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                      />
                    </td>
                    <td className="px-6 py-3">
                      <input
                        type="number"
                        value={draft.maxMemoryMb}
                        onChange={(e) =>
                          setPlanEdits((prev) => ({
                            ...prev,
                            [pl.id]: { ...draft, maxMemoryMb: e.target.value },
                          }))
                        }
                        className="w-24 min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                      />
                    </td>
                    <td className="px-6 py-3 text-[var(--text-muted)]">
                      {pl._count?.subscriptions ?? 0}
                    </td>
                    <td className="px-6 py-3 text-right">
                      <button
                        type="button"
                        disabled={busyId === pl.id}
                        onClick={() => {
                          const priceEtb = Number(draft.priceEtb);
                          const maxProjects = Number(draft.maxProjects);
                          const maxMemoryMb = Number(draft.maxMemoryMb);
                          if (
                            !Number.isInteger(priceEtb) || priceEtb < 0 ||
                            !Number.isInteger(maxProjects) || maxProjects < -1 || maxProjects === 0 ||
                            !Number.isInteger(maxMemoryMb) || maxMemoryMb < 64
                          ) {
                            setPlanError(`Plan "${pl.id}": price must be ≥ 0 ETB, max apps −1 (unlimited) or ≥ 1, RAM ≥ 64 MB. Nothing was saved.`);
                            return;
                          }
                          setPlanError("");
                          if (
                            priceEtb !== pl.priceEtb &&
                            !window.confirm(`Change ${pl.name} price from ${pl.priceEtb.toLocaleString("en-US")} to ${priceEtb.toLocaleString("en-US")} ETB/mo? New checkouts will use the new price.`)
                          ) {
                            return;
                          }
                          onSavePlan(pl.id, { priceEtb, maxProjects, maxMemoryMb });
                        }}
                        className="px-3 py-1 rounded semay-btn-primary text-[12px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Update
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <form
          onSubmit={submitNewPlan}
          className="border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 p-5 space-y-3 text-xs"
        >
          <p className="font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
            Create custom subscription plan
          </p>
          {planError && <p role="alert" className="text-xs text-rose-400">{planError}</p>}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <input
              type="text"
              required
              placeholder="plan id (e.g. team)"
              value={newPlan.id}
              onChange={(e) => setNewPlan({ ...newPlan, id: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="text"
              required
              placeholder="Display Name (e.g. Team)"
              value={newPlan.name}
              onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              required
              placeholder="Price ETB"
              value={newPlan.priceEtb}
              onChange={(e) => setNewPlan({ ...newPlan, priceEtb: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              required
              placeholder="Max Apps (-1 unlim)"
              value={newPlan.maxProjects}
              onChange={(e) => setNewPlan({ ...newPlan, maxProjects: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              required
              placeholder="Max RAM (MB)"
              value={newPlan.maxMemoryMb}
              onChange={(e) => setNewPlan({ ...newPlan, maxMemoryMb: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              step="0.1"
              required
              placeholder="Max vCPU"
              value={newPlan.maxCpu}
              onChange={(e) => setNewPlan({ ...newPlan, maxCpu: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              required
              placeholder="Storage Quota (MB)"
              value={newPlan.maxStorageMb}
              onChange={(e) => setNewPlan({ ...newPlan, maxStorageMb: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <input
              type="number"
              required
              placeholder="Max DBs (-1 unlim)"
              value={newPlan.maxDatabases}
              onChange={(e) => setNewPlan({ ...newPlan, maxDatabases: e.target.value })}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              placeholder="Description (optional)"
              value={newPlan.description}
              onChange={(e) => setNewPlan({ ...newPlan, description: e.target.value })}
              className="flex-1 min-w-[220px] h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            />
            <button
              type="submit"
              disabled={busyId === "create-plan"}
              className="h-8 px-4 rounded semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Create Plan
            </button>
          </div>
        </form>
      </section>

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-hairline)]">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Workspace Subscriptions ({subscriptions.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead className="border-b border-[var(--border-hairline)] text-[12px] uppercase text-[var(--text-muted)]">
              <tr>
                <th className="px-6 py-3">Account / Workspace</th>
                <th className="px-6 py-3">Plan</th>
                <th className="px-6 py-3">Status</th>
                <th className="px-6 py-3">Provider</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {subscriptions.length === 0 && (
                <tr><td colSpan={4} className="px-6 py-8 text-center text-[var(--text-muted)]">No subscriptions yet.</td></tr>
              )}
              {subscriptions.map((sub) => (
                <tr key={sub.id}>
                  <td className="px-6 py-3">
                    <p className="text-[var(--text-primary)]">{sub.user?.email}</p>
                    {sub.organization?.name && (
                      <p className="text-[12px] text-[var(--text-muted)]">{sub.organization.name}</p>
                    )}
                  </td>
                  <td className="px-6 py-3">
                    <select
                      aria-label={`Plan for ${sub.user?.email || sub.id}`}
                      value={sub.planId}
                      disabled={busyId === sub.id}
                      onChange={(e) => {
                        const next = plans.find((p) => p.id === e.target.value);
                        if (
                          window.confirm(
                            `Move ${sub.user?.email || "this workspace"} to ${next?.name || e.target.value} (${(next?.priceEtb ?? 0).toLocaleString("en-US")} ETB/mo) without a checkout payment?`,
                          )
                        ) {
                          onUpdateSubscription(sub.id, { planId: e.target.value });
                        }
                      }}
                      className="min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                    >
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.priceEtb} ETB)
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-6 py-3">
                    <select
                      aria-label={`Status for ${sub.user?.email || sub.id}`}
                      value={sub.status}
                      disabled={busyId === sub.id}
                      onChange={(e) => {
                        const status = e.target.value as "ACTIVE" | "PAST_DUE" | "CANCELLED";
                        if (
                          status === "CANCELLED" &&
                          !window.confirm(`Cancel the subscription for ${sub.user?.email || "this workspace"}? Paid quotas will end.`)
                        ) {
                          return;
                        }
                        onUpdateSubscription(sub.id, { status });
                      }}
                      className="min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
                    >
                      <option value="ACTIVE">ACTIVE</option>
                      <option value="PAST_DUE">PAST_DUE</option>
                      <option value="CANCELLED">CANCELLED</option>
                    </select>
                  </td>
                  <td className="px-6 py-3 text-[var(--text-muted)]">{sub.provider}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

      </section>
    </div>
  );
}

export function SupportAndAnnouncementsPanel({
  tickets,
  announcements,
  onUpdateTicket,
  onCreateAnnouncement,
  onToggleAnnouncement,
  onDeleteAnnouncement,
  busyId,
}: {
  tickets: AdminTicketRow[];
  announcements: AdminAnnouncementRow[];
  onUpdateTicket: (id: string, status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED", note?: string) => void;
  onCreateAnnouncement: (dto: { title: string; message: string; severity: string }) => Promise<boolean>;
  onToggleAnnouncement: (id: string, active: boolean) => void;
  onDeleteAnnouncement: (id: string) => void;
  busyId: string | null;
}) {
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [severity, setSeverity] = useState("INFO");
  const [notes, setNotes] = useState<Record<string, string>>({});

  const submitAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) return;
    if (
      !window.confirm(
        `Publish this ${severity} announcement to all user consoles now?`,
      )
    ) {
      return;
    }
    const ok = await onCreateAnnouncement({
      title: title.trim(),
      message: message.trim(),
      severity,
    });
    if (ok) {
      setTitle("");
      setMessage("");
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Platform Announcements */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Platform Announcements
          </h2>
        </div>
        <form onSubmit={submitAnnouncement} className="space-y-2.5 text-xs">
          <div className="flex gap-2">
            <input
              type="text"
              required
              maxLength={200}
              aria-label="Announcement title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Scheduled Maintenance Window"
              className="flex-1 h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
            />
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
              className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
            >
              <option value="INFO">INFO</option>
              <option value="WARNING">WARNING</option>
              <option value="MAINTENANCE">MAINTENANCE</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
          <textarea
            required
            rows={2}
            maxLength={2000}
            aria-label="Announcement message"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Announcement message displayed across user consoles..."
            className="w-full p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={busyId === "new-announcement"}
            className="h-8 px-3.5 rounded semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Publish Announcement
          </button>
        </form>
        <div className="space-y-2 text-xs">
          {announcements.length === 0 && (
            <p className="text-[var(--text-muted)] py-4 text-center">No announcements yet.</p>
          )}
          {announcements.map((a) => (
            <div
              key={a.id}
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 flex items-start justify-between gap-3"
            >
              <div>
                <p className="font-semibold text-[var(--text-primary)]">
                  [{a.severity}] {a.title}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">{a.message}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => onToggleAnnouncement(a.id, !a.active)}
                  className={`px-2 py-0.5 rounded text-[12px] border cursor-pointer ${
                    a.active
                      ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                      : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                  }`}
                >
                  {a.active ? "Active" : "Paused"}
                </button>
                <button
                  type="button"
                  disabled={busyId === a.id}
                  onClick={() => {
                    if (window.confirm(`Delete announcement "${a.title}"?`)) {
                      onDeleteAnnouncement(a.id);
                    }
                  }}
                  className="min-h-9 min-w-9 inline-flex items-center justify-center text-rose-400 cursor-pointer disabled:opacity-50"
                  aria-label={`Delete announcement ${a.title}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Support Tickets Management */}
      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#10B981]" />
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Support Tickets Queue ({tickets.length})
          </h2>
        </div>
        <div className="space-y-3 text-xs max-h-[460px] overflow-y-auto">
          {tickets.length === 0 ? (
            <p className="text-[var(--text-muted)] py-6 text-center">No support tickets submitted.</p>
          ) : (
            tickets.map((t) => (
              <div
                key={t.id}
                className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-[var(--text-primary)]">{t.subject}</p>
                  <span className="font-mono text-[12px] text-[var(--text-muted)]">
                    {t.priority} · {formatRelativeTime(t.createdAt)}
                  </span>
                </div>
                <p className="text-[12px] text-[var(--text-muted)]">
                  {t.user?.email || "User"} {t.organization?.name ? `(${t.organization.name})` : ""} — {t.description}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="Resolution note (optional)..."
                    value={notes[t.id] ?? t.resolutionNote ?? ""}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [t.id]: e.target.value }))}
                    className="flex-1 min-w-[160px] min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px]"
                  />
                  <button
                    type="button"
                    disabled={busyId === t.id}
                    onClick={() =>
                      onUpdateTicket(
                        t.id,
                        t.status as "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED",
                        notes[t.id] ?? t.resolutionNote ?? undefined,
                      )
                    }
                    className="min-h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px] cursor-pointer disabled:opacity-50"
                  >
                    {busyId === t.id ? "Saving…" : "Save note"}
                  </button>
                  <select
                    aria-label={`Status for ticket ${t.subject}`}
                    value={t.status}
                    disabled={busyId === t.id}
                    onChange={(e) =>
                      onUpdateTicket(
                        t.id,
                        e.target.value as "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED",
                        notes[t.id] ?? t.resolutionNote ?? undefined,
                      )
                    }
                    className="min-h-9 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[12px]"
                  >
                    <option value="OPEN">OPEN</option>
                    <option value="IN_PROGRESS">IN_PROGRESS</option>
                    <option value="RESOLVED">RESOLVED</option>
                    <option value="CLOSED">CLOSED</option>
                  </select>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

export function AuditAndConfigPanel({
  auditLogs,
  category,
  onCategoryChange,
  config,
  onSaveConfig,
  busy,
}: {
  auditLogs: AdminAuditRow[];
  category: string;
  onCategoryChange: (cat: string) => void;
  config: AdminSystemConfig | null;
  onSaveConfig: (next: AdminSystemConfig) => void;
  busy: boolean;
}) {
  const [draft, setDraft] = useState<AdminSystemConfig | null>(null);
  const [configError, setConfigError] = useState("");
  const [lastConfig, setLastConfig] = useState<AdminSystemConfig | null>(null);
  if (config !== lastConfig) {
    // Server copy changed (initial load or after save): drop stale draft.
    setLastConfig(config);
    if (draft) setDraft(null);
  }
  const current = draft || config;

  const submitConfig = (e: FormEvent) => {
    e.preventDefault();
    if (!current) return;
    setConfigError("");
    if (!(current.defaultCpuLimit > 0) || current.defaultCpuLimit > 16) {
      setConfigError("Default CPU limit must be between 0.1 and 16 vCPU. Nothing was saved.");
      return;
    }
    if (
      !Number.isInteger(current.defaultMemoryLimitMb) ||
      current.defaultMemoryLimitMb < 64 ||
      current.defaultMemoryLimitMb > 65536
    ) {
      setConfigError("Default RAM must be a whole number between 64 and 65536 MB. Nothing was saved.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(current.supportEmail.trim())) {
      setConfigError("Support email is not a valid email address. Nothing was saved.");
      return;
    }
    if (
      config &&
      (current.maintenanceMode !== config.maintenanceMode ||
        current.signupsEnabled !== config.signupsEnabled) &&
      !window.confirm(
        `Apply platform changes? Maintenance mode: ${current.maintenanceMode ? "ON" : "off"}. Public signups: ${current.signupsEnabled ? "enabled" : "DISABLED"}.`,
      )
    ) {
      return;
    }
    onSaveConfig({ ...current, supportEmail: current.supportEmail.trim() });
  };

  return (
    <div className="space-y-6">
      {current && (
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Settings2 className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              System Configuration
            </h2>
          </div>
          {configError && <p role="alert" className="text-xs text-rose-400">{configError}</p>}
          <form onSubmit={submitConfig} className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={current.signupsEnabled}
                onChange={(e) => setDraft({ ...current, signupsEnabled: e.target.checked })}
                className="accent-[#10B981]"
              />
              <span>Allow Public User Registrations</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={current.maintenanceMode}
                onChange={(e) => setDraft({ ...current, maintenanceMode: e.target.checked })}
                className="accent-amber-400"
              />
              <span>Platform Maintenance Mode Banner</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={current.requireEmailVerification}
                onChange={(e) => setDraft({ ...current, requireEmailVerification: e.target.checked })}
                className="accent-[#10B981]"
              />
              <span>Require Email Verification</span>
            </label>
            <div>
              <span className="block text-[12px] font-mono text-[var(--text-muted)] mb-1">Default CPU Limit</span>
              <input
                type="number"
                step="0.1"
                value={current.defaultCpuLimit}
                onChange={(e) => setDraft({ ...current, defaultCpuLimit: Number(e.target.value) })}
                className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div>
              <span className="block text-[12px] font-mono text-[var(--text-muted)] mb-1">Default RAM (MB)</span>
              <input
                type="number"
                value={current.defaultMemoryLimitMb}
                onChange={(e) => setDraft({ ...current, defaultMemoryLimitMb: Number(e.target.value) })}
                className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div>
              <span className="block text-[12px] font-mono text-[var(--text-muted)] mb-1">Support Email</span>
              <input
                type="email"
                value={current.supportEmail}
                onChange={(e) => setDraft({ ...current, supportEmail: e.target.value })}
                className="w-full h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              />
            </div>
            <div className="md:col-span-3 flex items-center gap-3">
              <button
                type="submit"
                disabled={busy || !draft}
                className="h-9 px-4 rounded semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busy ? "Saving…" : "Save System Settings"}
              </button>
              {draft && (
                <span className="text-[12px] text-amber-400">Unsaved changes</span>
              )}
            </div>
          </form>
        </section>
      )}

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            System Audit Logs
          </h2>
          <select
            value={category}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="h-8 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs"
          >
            <option value="ALL">All categories</option>
            <option value="admin">admin</option>
            <option value="auth">auth</option>
            <option value="billing">billing</option>
            <option value="deploy">deploy</option>
            <option value="database">database</option>
            <option value="storage">storage</option>
            <option value="domain">domain</option>
          </select>
        </div>
        <div className="divide-y divide-[var(--border-hairline)] max-h-[420px] overflow-y-auto text-xs">
          {auditLogs.length === 0 && (
            <p className="px-6 py-8 text-center text-[var(--text-muted)]">
              No audit logs for this category.
            </p>
          )}
          {auditLogs.map((l) => (
            <div key={l.id} className="px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-[var(--text-primary)]">
                  [{l.category}] {l.title}{" "}
                  <span className="font-mono text-[12px] text-[var(--text-muted)]">({l.action})</span>
                </p>
                <p className="font-mono text-[12px] text-[var(--text-muted)]">
                  {l.actorEmail || "system"} — {l.subtitle} {l.ipAddress ? `· ${l.ipAddress}` : ""}
                </p>
              </div>
              <span className="font-mono text-[12px] text-[var(--text-muted)] shrink-0">
                {formatRelativeTime(l.createdAt)}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ReportsPanel({
  report,
  onGenerate,
  onDownloadCsv,
  busy,
  exporting,
}: {
  report: AdminReportPayload | null;
  onGenerate: () => void;
  onDownloadCsv: () => void;
  busy: boolean;
  exporting: boolean;
}) {
  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Administrative Reports &amp; Analytics
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Platform revenue, deployment reliability, framework distribution, and security findings export.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onGenerate}
            className="h-8 px-3.5 rounded semay-btn-secondary text-xs cursor-pointer disabled:opacity-50"
          >
            {busy ? "Generating…" : "Refresh Report"}
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={onDownloadCsv}
            className="h-9 px-3.5 rounded semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? "Exporting…" : "Export CSV"}</span>
          </button>
        </div>
      </div>

      {!report && !busy && (
        <p className="text-xs text-[var(--text-muted)]">
          No report generated yet — click Refresh Report. Export CSV works without generating first.
        </p>
      )}
      {report && (
        <p className="text-[12px] font-mono text-[var(--text-muted)]">
          Generated {new Date(report.generatedAt).toLocaleString()}
        </p>
      )}
      {report && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-2">
            <h3 className="font-mono text-[12px] uppercase text-[var(--text-muted)]">Summary Metrics</h3>
            <div className="grid grid-cols-2 gap-2 font-mono text-[12px]">
              {Object.entries(report.summary).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-2 border-b border-[var(--border-hairline)] pb-1">
                  <span className="text-[var(--text-muted)]">{k}</span>
                  <span className="text-[var(--text-primary)] font-semibold">{v}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="space-y-4">
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-1.5">
              <h3 className="font-mono text-[12px] uppercase text-[var(--text-muted)]">ETB Revenue by Plan</h3>
              {report.revenueByPlan.length === 0 ? (
                <p className="text-[var(--text-muted)]">No verified ETB payments yet.</p>
              ) : (
                report.revenueByPlan.map((r) => (
                  <div key={r.planId} className="flex justify-between font-mono text-[12px]">
                    <span>{r.planName} ({r.transactions} tx)</span>
                    <span className="text-[#10B981] font-semibold">{r.amountEtb.toLocaleString("en-US")} ETB</span>
                  </div>
                ))
              )}
            </div>
            <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-1.5">
              <h3 className="font-mono text-[12px] uppercase text-[var(--text-muted)]">Projects by Framework</h3>
              {report.deploymentsByFramework.length === 0 ? (
                <p className="text-[var(--text-muted)]">No deployments yet.</p>
              ) : (
                report.deploymentsByFramework.map((d, i) => (
                  <div key={`${d.framework}-${d.status}-${i}`} className="flex justify-between font-mono text-[12px]">
                    <span>{d.framework} ({d.status})</span>
                    <span>{d.count}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
