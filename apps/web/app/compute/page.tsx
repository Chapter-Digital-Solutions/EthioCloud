"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import {
  Activity,
  AlertCircle,
  Box,
  CheckCircle2,
  ChevronRight,
  Clock,
  Cpu,
  FileText,
  FolderOpen,
  HardDrive,
  Info,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  ScrollText,
  Search,
  Server,
  SquareTerminal,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { useOrgRole } from "../../hooks/useOrgRole";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

type Tab = "pods" | "volumes" | "workers";

interface Pod {
  id: string;
  name: string;
  runtime: string;
  cpuLimit: number;
  memoryMb: number;
  status: string;
  expiresAt: string;
  createdAt: string;
  containerId?: string | null;
}

interface Volume {
  id: string;
  name: string;
  sizeGb: number;
  mountPath: string;
  attachedTo?: string | null;
  createdAt: string;
  exists?: boolean;
  usageBytes?: number;
  fileCount?: number;
}

interface Worker {
  id: string;
  projectId: string;
  projectName: string;
  name: string;
  command: string;
  status: string;
  restarts?: number;
  restartCount?: number | null;
  containerStatus?: string | null;
  crashLooping?: boolean;
  createdAt: string;
  pid?: number | null;
}

interface Project {
  id: string;
  name: string;
  framework?: string | null;
  branch?: string | null;
  runtimeVersion?: string | null;
  repositoryUrl?: string | null;
}

interface ComputeData {
  projects: Project[];
  pods: Pod[];
  volumes: Volume[];
  workers: Worker[];
}

const EMPTY_DATA: ComputeData = {
  projects: [],
  pods: [],
  volumes: [],
  workers: [],
};

const RUNTIME_PRESETS = [
  "node:20-alpine",
  "node:22-alpine",
  "python:3.12-slim",
  "ubuntu:24.04",
  "alpine:3.20",
];

const TTL_PRESETS = [
  { label: "10 minutes", value: 10 },
  { label: "30 minutes", value: 30 },
  { label: "1 hour", value: 60 },
  { label: "3 hours", value: 180 },
  { label: "12 hours", value: 720 },
  { label: "24 hours", value: 1440 },
];

const inputCls =
  "w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#10B981]/70 transition-colors";
const labelCls =
  "block text-xs font-medium uppercase tracking-wider text-[var(--text-muted)] mb-1.5";
const btnPrimary =
  "h-8 px-3 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed";
const btnSecondary =
  "h-8 px-3 rounded-md semay-btn-secondary text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed";
const btnDanger =
  "h-8 px-3 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed";

function formatBytes(bytes?: number | null): string {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
}

function effectiveStatus(item: { status: string; expiresAt?: string }, now: number) {
  if (item.status === "RUNNING" && item.expiresAt) {
    if (new Date(item.expiresAt).getTime() <= now) return "EXPIRED";
  }
  return item.status;
}

function formatCountdown(expiresAt: string, now: number): string {
  const diff = new Date(expiresAt).getTime() - now;
  if (diff <= 0) return "Expired";
  const totalSec = Math.floor(diff / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (d > 0) return `${d}d ${h}h left`;
  if (h > 0) return `${h}h ${m}m left`;
  if (m > 0) return `${m}m ${s}s left`;
  return `${s}s left`;
}

function statusTone(status: string): string {
  switch (status) {
    case "RUNNING":
      return "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]";
    case "STARTING":
      return "border-amber-500/35 bg-amber-500/10 text-amber-400";
    case "FAILED":
      return "border-rose-500/35 bg-rose-500/10 text-rose-400";
    default:
      return "border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--text-muted)]";
  }
}

function StatusPill({ status }: { status: string }) {
  const live = status === "RUNNING";
  const label =
    status === "RUNNING"
      ? "Running"
      : status.charAt(0) + status.slice(1).toLowerCase();
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-medium ${statusTone(status)}`}
    >
      {live ? (
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full rounded-full bg-[#10B981] opacity-70 animate-ping" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-[#10B981]" />
        </span>
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60" />
      )}
      {label}
    </span>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  maxWidth = "max-w-md",
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative w-full ${maxWidth} rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] shadow-2xl overflow-hidden`}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--border-hairline)]">
          <div>
            <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
              {title}
            </h2>
            {subtitle && (
              <p className="text-xs text-[var(--text-muted)] mt-1">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2.5 min-w-10 min-h-10 inline-flex items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-4 max-h-[75vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export default function CloudComputePage() {
  const { canMutate } = useOrgRole();
  const [data, setData] = useState<ComputeData>(EMPTY_DATA);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [tab, setTab] = useState<Tab>("pods");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "stopped">(
    "all",
  );
  const [sort, setSort] = useState<"name" | "status">("name");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const [createKind, setCreateKind] = useState<Tab | null>(null);
  const [drawer, setDrawer] = useState<{ kind: Tab; id: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: Tab;
    id: string;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await api.get("/platform/compute");
      const d = res.data || {};
      setData({
        projects: Array.isArray(d.projects) ? d.projects : [],
        pods: Array.isArray(d.pods) ? d.pods : [],
        volumes: Array.isArray(d.volumes) ? d.volumes : [],
        workers: Array.isArray(d.workers) ? d.workers : [],
      });
      setError("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load compute data."));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const poll = setInterval(() => load(true), 6000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = useCallback((text: string, ok = true) => {
    setToast({ ok, text });
  }, []);

  const reportError = useCallback(
    (msg: string) => notify(msg, false),
    [notify],
  );

  const runningPods = data.pods.filter(
    (p) => effectiveStatus(p, now) === "RUNNING",
  );
  const runningWorkers = data.workers.filter((w) => w.status === "RUNNING");
  const totalStorageGb = data.volumes.reduce((sum, v) => sum + (v.sizeGb || 0), 0);
  const usedStorageBytes = data.volumes.reduce(
    (sum, v) => sum + (v.usageBytes || 0),
    0,
  );
  const linkedProjects = data.projects.filter((p) => p.repositoryUrl).length;
  const storagePercent =
    totalStorageGb > 0
      ? Math.min(100, (usedStorageBytes / (totalStorageGb * 1024 ** 3)) * 100)
      : 0;

  const selected = useMemo<Selected | null>(() => {
    if (!drawer) return null;
    if (drawer.kind === "pods") {
      const pod = data.pods.find((p) => p.id === drawer.id);
      return pod ? { kind: "pods", pod } : null;
    }
    if (drawer.kind === "volumes") {
      const volume = data.volumes.find((v) => v.id === drawer.id);
      return volume ? { kind: "volumes", volume } : null;
    }
    const worker = data.workers.find((w) => w.id === drawer.id);
    return worker ? { kind: "workers", worker } : null;
  }, [drawer, data]);

  const doDelete = async () => {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    try {
      await api.delete(`/platform/compute/${confirmDelete.kind.slice(0, -1)}/${confirmDelete.id}`);
      if (drawer?.id === confirmDelete.id) setDrawer(null);
      setConfirmDelete(null);
      notify(`${confirmDelete.name} deleted.`);
      await load(true);
    } catch (err) {
      notify(getApiErrorMessage(err, "Could not delete the item."), false);
    } finally {
      setDeleting(false);
    }
  };

  const filteredPods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.pods.filter((p) => {
      if (q && !p.name.toLowerCase().includes(q) && !p.runtime.toLowerCase().includes(q))
        return false;
      const st = effectiveStatus(p, now);
      if (statusFilter === "running" && st !== "RUNNING") return false;
      if (statusFilter === "stopped" && st === "RUNNING") return false;
      return true;
    });
  }, [data.pods, searchQuery, statusFilter, now]);

  const filteredVolumes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.volumes.filter((v) => {
      if (q && !v.name.toLowerCase().includes(q) && !v.mountPath.toLowerCase().includes(q))
        return false;
      if (statusFilter === "running" && !v.attachedTo) return false;
      if (statusFilter === "stopped" && v.attachedTo) return false;
      return true;
    });
  }, [data.volumes, searchQuery, statusFilter]);

  const filteredWorkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return data.workers.filter((w) => {
      if (
        q &&
        !w.name.toLowerCase().includes(q) &&
        !w.projectName.toLowerCase().includes(q) &&
        !w.command.toLowerCase().includes(q)
      )
        return false;
      if (statusFilter === "running" && w.status !== "RUNNING") return false;
      if (statusFilter === "stopped" && w.status === "RUNNING") return false;
      return true;
    });
  }, [data.workers, searchQuery, statusFilter]);

  const filteredItems = useMemo(() => {
    const rows =
      tab === "pods"
        ? filteredPods
        : tab === "volumes"
          ? filteredVolumes
          : filteredWorkers;
    return [...rows].sort((a, b) =>
      sort === "status"
        ? String((a as { status?: string }).status || "").localeCompare(
            String((b as { status?: string }).status || ""),
          ) || a.name.localeCompare(b.name)
        : a.name.localeCompare(b.name),
    );
  }, [tab, filteredPods, filteredVolumes, filteredWorkers, sort]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filteredItems.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  useEffect(() => {
    setPage(1);
  }, [tab, searchQuery, statusFilter, sort]);

  const counts: Record<Tab, string> = {
    pods: `${runningPods.length}/${data.pods.length}`,
    volumes: `${data.volumes.length}`,
    workers: `${runningWorkers.length}/${data.workers.length}`,
  };
  const createLabel: Record<Tab, string> = {
    pods: "New pod",
    volumes: "New volume",
    workers: "New worker",
  };

  return (
    <ConsoleShell breadcrumb="Extra server space">
      <PageContainer>
        <PageHeader
          title="Extra server space"
          description="Extra room to run things next to your apps: short test boxes (pods), folders that keep files (volumes), and always-on background tasks (workers). First step: choose a tab below and create one."
          action={
            <button
              type="button"
              onClick={() => load()}
              className={btnSecondary}
              disabled={refreshing}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          }
        />

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}

        {/* Overview stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatTile
            icon={<Box className="w-4 h-4 text-[#10B981]" />}
            label="Test boxes running (pods)"
            value={`${runningPods.length}`}
            hint={`${data.pods.length} total`}
          />
          <StatTile
            icon={<HardDrive className="w-4 h-4 text-[#10B981]" />}
            label="File folders (volumes)"
            value={formatBytes(usedStorageBytes)}
            hint={`of ${totalStorageGb} GB allocated`}
            bar={storagePercent}
            barClass="bg-[#10B981]"
          />
          <StatTile
            icon={<Cpu className="w-4 h-4 text-amber-400" />}
            label="Background tasks running"
            value={`${runningWorkers.length}`}
            hint={`${data.workers.length} total`}
          />
          <StatTile
            icon={<Server className="w-4 h-4 text-violet-400" />}
            label="Projects ready"
            value={`${linkedProjects}`}
            hint={`${data.projects.length} in workspace`}
          />
        </div>

        {/* Tabs + list */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-[var(--border-hairline)]">
            <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-1 gap-1">
              {(
                [
                  { key: "pods", label: "Test boxes (pods)", icon: Box },
                  { key: "volumes", label: "File folders (volumes)", icon: HardDrive },
                  { key: "workers", label: "Background tasks", icon: Cpu },
                ] as Array<{ key: Tab; label: string; icon: typeof Box }>
              ).map((t) => {
                const Icon = t.icon;
                const active = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    aria-pressed={active}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 h-8 text-xs font-medium transition-colors ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-hairline)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-transparent"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-px text-xs font-mono ${
                        active
                          ? "bg-[#10B981]/15 text-[#10B981]"
                          : "bg-white/5 text-[var(--text-muted)]"
                      }`}
                    >
                      {counts[t.key]}
                    </span>
                  </button>
                );
              })}
            </div>
            {canMutate && (
              <button
                type="button"
                onClick={() => setCreateKind(tab)}
                className={btnPrimary}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{createLabel[tab]}</span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 px-4 sm:px-5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/40">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name..."
                aria-label="Search test boxes, folders and tasks"
                className="h-8 w-full pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as "all" | "running" | "stopped")
              }
              aria-label="Filter by status"
              className="h-8 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            >
              <option value="all">All</option>
              <option value="running">
                {tab === "volumes" ? "Attached" : "Running"}
              </option>
              <option value="stopped">
                {tab === "volumes" ? "Free" : "Stopped / expired"}
              </option>
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              aria-label="Sort this list"
              className="h-8 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            >
              <option value="name">Name A–Z</option>
              <option value="status">Status</option>
            </select>
            <span className="text-xs text-[var(--text-muted)] ml-auto">
              {filteredItems.length} shown
            </span>
          </div>
          <div className="px-4 sm:px-5 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/40">
            <p className="flex items-start gap-2 text-xs text-[var(--text-muted)]">
              <Info className="w-3.5 h-3.5 shrink-0 mt-px" />
              {tab === "pods" && (
                <span>
                  Temporary Linux containers. A pod stays alive until its timer
                  ends, then Docker removes it. Run shell commands inside while it
                  is running.
                </span>
              )}
              {tab === "volumes" && (
                <span>
                  Real folders on the server disk. Files stay after restarts and
                  deploys. Deleting a volume deletes its files too.
                </span>
              )}
              {tab === "workers" && (
                <span>
                  Always-on containers (not scheduled jobs — for cron, use
                  Pipelines). Each worker checks out your project code into{" "}
                  <code className="font-mono">/app</code>, receives the
                  project&apos;s environment variables, joins the
                  project&apos;s private network, and runs your command as a
                  non-root user. It keeps running with no visitors.
                </span>
              )}
            </p>
          </div>

          {loading ? (
            <div className="p-5 space-y-3">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="h-[74px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] animate-pulse"
                />
              ))}
            </div>
          ) : tab === "pods" ? (
            <ItemList
              items={pageItems as Pod[]}
              emptyIcon={<Box className="w-5 h-5" />}
              emptyTitle={data.pods.length === 0 ? "No test boxes yet" : "No test boxes match"}
              emptyText={
                data.pods.length === 0
                  ? "Start a short-lived test box for scripts and quick experiments. First step: launch one below."
                  : "Try a different search or filter."
              }
              emptyAction={
                canMutate ? (
                  <button
                    type="button"
                    onClick={() => setCreateKind("pods")}
                    className={btnPrimary}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Launch a test box</span>
                  </button>
                ) : undefined
              }
              render={(pod) => {
                const status = effectiveStatus(pod, now);
                return (
                  <ItemRow
                    key={pod.id}
                    icon={
                      <div className="w-9 h-9 rounded-lg border border-[#10B981]/25 bg-[#10B981]/10 flex items-center justify-center text-[#10B981]">
                        <Box className="w-4 h-4" />
                      </div>
                    }
                    title={pod.name}
                    status={<StatusPill status={status} />}
                    meta={
                      <>
                        <span className="font-mono">{pod.runtime}</span>
                        <Dot />
                        <span>
                          {pod.cpuLimit} CPU · {pod.memoryMb} MB
                        </span>
                        <Dot />
                        <span
                          className={
                            status === "RUNNING"
                              ? "text-[#10B981]"
                              : "text-[var(--text-muted)]"
                          }
                        >
                          <Clock className="inline w-3 h-3 mr-1 -mt-px" />
                          {formatCountdown(pod.expiresAt, now)}
                        </span>
                      </>
                    }
                    onOpen={() => setDrawer({ kind: "pods", id: pod.id })}
                  />
                );
              }}
            />
          ) : tab === "volumes" ? (
            <ItemList
              items={pageItems as Volume[]}
              emptyIcon={<HardDrive className="w-5 h-5" />}
              emptyTitle={data.volumes.length === 0 ? "No file folders yet" : "No file folders match"}
              emptyText={
                data.volumes.length === 0
                  ? "Create a folder that keeps uploads and data files even when apps restart. First step: create one below."
                  : "Try a different search or filter."
              }
              emptyAction={
                canMutate ? (
                  <button
                    type="button"
                    onClick={() => setCreateKind("volumes")}
                    className={btnPrimary}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create a volume</span>
                  </button>
                ) : undefined
              }
              render={(volume) => {
                const percent =
                  volume.sizeGb > 0
                    ? Math.min(
                        100,
                        ((volume.usageBytes || 0) / (volume.sizeGb * 1024 ** 3)) *
                          100,
                      )
                    : 0;
                return (
                  <ItemRow
                    key={volume.id}
                    icon={
                      <div className="w-9 h-9 rounded-lg border border-[#10B981]/25 bg-[#10B981]/10 flex items-center justify-center text-[#10B981]">
                        <HardDrive className="w-4 h-4" />
                      </div>
                    }
                    title={volume.name}
                    status={
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)]">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${volume.exists ? "bg-[#10B981]" : "bg-rose-400"}`}
                        />
                        {volume.exists ? "Ready" : "Folder missing"}
                      </span>
                    }
                    meta={
                      <>
                        <span className="font-mono">{volume.mountPath}</span>
                        <Dot />
                        <span>{formatBytes(volume.usageBytes)} used</span>
                        <Dot />
                        <span>
                          {volume.fileCount || 0}{" "}
                          {volume.fileCount === 1 ? "file" : "files"}
                        </span>
                        <span className="ml-auto hidden sm:flex items-center gap-2 w-28">
                          <span className="flex-1 h-1.5 rounded-full bg-white/8 overflow-hidden">
                            <span
                              className="block h-full rounded-full bg-[#10B981]"
                              style={{ width: `${Math.max(percent, percent > 0 ? 3 : 0)}%` }}
                            />
                          </span>
                          <span className="text-xs font-mono text-[var(--text-muted)]">
                            {volume.sizeGb} GB
                          </span>
                        </span>
                      </>
                    }
                    onOpen={() => setDrawer({ kind: "volumes", id: volume.id })}
                  />
                );
              }}
            />
          ) : (
            <ItemList
              items={pageItems as Worker[]}
              emptyIcon={<Cpu className="w-5 h-5" />}
              emptyTitle={data.workers.length === 0 ? "No background tasks yet" : "No background tasks match"}
              emptyText={
                data.workers.length === 0
                  ? "Run code from a project all the time, like sending queued emails. For jobs on a schedule, use Scheduled jobs instead."
                  : "Try a different search or filter."
              }
              emptyAction={
                canMutate && data.projects.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setCreateKind("workers")}
                    className={btnPrimary}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Start a worker</span>
                  </button>
                ) : undefined
              }
              render={(worker) => (
                <ItemRow
                  key={worker.id}
                  icon={
                    <div className="w-9 h-9 rounded-lg border border-amber-500/25 bg-amber-500/10 flex items-center justify-center text-amber-400">
                      <Cpu className="w-4 h-4" />
                    </div>
                  }
                  title={worker.name}
                  status={<StatusPill status={worker.status} />}
                  meta={
                    <>
                      <span className="text-[var(--text-secondary)]">
                        {worker.projectName}
                      </span>
                      <Dot />
                      <span className="font-mono truncate max-w-[220px]">
                        {worker.command}
                      </span>
                      <Dot />
                      <span>Started {formatRelativeTime(worker.createdAt)}</span>
                      {typeof worker.restartCount === "number" &&
                        worker.restartCount > 0 && (
                          <>
                            <Dot />
                            <span
                              className={
                                worker.crashLooping
                                  ? "text-rose-400 font-semibold"
                                  : undefined
                              }
                            >
                              {worker.crashLooping
                                ? `Crash-looping (${worker.restartCount} restarts) — check logs`
                                : `${worker.restartCount} restart${worker.restartCount === 1 ? "" : "s"}`}
                            </span>
                          </>
                        )}
                    </>
                  }
                  onOpen={() => setDrawer({ kind: "workers", id: worker.id })}
                />
              )}
            />
          )}
          {filteredItems.length > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/40">
              <span className="text-xs text-[var(--text-muted)]">
                Page {currentPage} of {totalPages} · {filteredItems.length} items
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={btnSecondary}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
          <Activity className="w-3.5 h-3.5" />
          Status refreshes every few seconds.
        </p>
      </PageContainer>

      {createKind && canMutate && (
        <CreateModal
          key={createKind}
          kind={createKind}
          projects={data.projects}
          onClose={() => setCreateKind(null)}
          onError={reportError}
          onCreated={(kind, name) => {
            setCreateKind(null);
            setTab(kind);
            notify(
              kind === "pods"
                ? `Pod ${name} launched.`
                : kind === "volumes"
                  ? `Volume ${name} created.`
                  : `Worker ${name} started.`,
            );
            load(true);
          }}
        />
      )}

      {selected && (
        <DetailDrawer
          key={`${selected.kind}:${drawer?.id}`}
          selected={selected}
          now={now}
          canMutate={canMutate}
          projects={data.projects}
          pods={data.pods}
          workers={data.workers}
          onClose={() => setDrawer(null)}
          onChanged={() => load(true)}
          onError={reportError}
          onDeleted={(name) =>
            setConfirmDelete({
              kind: selected.kind,
              id: drawer?.id || "",
              name,
            })
          }
          onToast={notify}
        />
      )}

      {confirmDelete && (
        <Modal
          title={`Delete ${confirmDelete.name}?`}
          onClose={() => (deleting ? undefined : setConfirmDelete(null))}
        >
          <div className="space-y-4">
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              {confirmDelete.kind === "pods" &&
                "The pod record is removed. Its container is already gone or will be stopped now."}
              {confirmDelete.kind === "volumes" &&
                "This permanently deletes the folder and every file inside it. This cannot be undone."}
              {confirmDelete.kind === "workers" &&
                "The container stops and its copied project code is removed. This cannot be undone."}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className={btnSecondary}
                onClick={() => setConfirmDelete(null)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className={btnDanger}
                onClick={doDelete}
                disabled={deleting}
              >
                {deleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>Delete</span>
              </button>
            </div>
          </div>
        </Modal>
      )}

      {toast && (
        <div
          role={toast.ok ? "status" : "alert"}
          className={`fixed bottom-5 right-5 z-[60] flex items-start gap-2 rounded-lg border px-4 py-3 text-xs shadow-2xl max-w-sm ${
            toast.ok
              ? "border-[#10B981]/35 bg-[#0B1F19] text-[#A7F3D0]"
              : "border-rose-500/40 bg-[#231013] text-rose-300"
          }`}
        >
          {toast.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-[#10B981]" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
          )}
          <span className="leading-relaxed">{toast.text}</span>
        </div>
      )}
    </ConsoleShell>
  );
}

function StatTile({
  icon,
  label,
  value,
  hint,
  bar,
  barClass,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
  bar?: number;
  barClass?: string;
}) {
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5 space-y-2">
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-center">
          {icon}
        </span>
        <span className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
          {label}
        </span>
      </div>
      <p className="font-display text-xl font-semibold text-[var(--text-primary)] tracking-tight">
        {value}
      </p>
      {typeof bar === "number" && (
        <div className="h-1 rounded-full bg-white/8 overflow-hidden">
          <div
            className={`h-full rounded-full ${barClass || "bg-[#10B981]"}`}
            style={{ width: `${Math.max(bar, bar > 0 ? 3 : 0)}%` }}
          />
        </div>
      )}
      <p className="text-xs text-[var(--text-muted)]">{hint}</p>
    </div>
  );
}

function Dot() {
  return <span className="text-[var(--text-muted)]/50">·</span>;
}

function ItemList<T>({
  items,
  render,
  emptyIcon,
  emptyTitle,
  emptyText,
  emptyAction,
}: {
  items: T[];
  render: (item: T) => React.ReactNode;
  emptyIcon: React.ReactNode;
  emptyTitle: string;
  emptyText: string;
  emptyAction?: React.ReactNode;
}) {
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center px-6 py-14">
        <div className="w-11 h-11 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-center text-[var(--text-muted)]">
          {emptyIcon}
        </div>
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)] mt-4">
          {emptyTitle}
        </h3>
        <p className="text-xs text-[var(--text-muted)] mt-1.5 max-w-sm leading-relaxed">
          {emptyText}
        </p>
        {emptyAction && <div className="mt-4">{emptyAction}</div>}
      </div>
    );
  }
  return <div className="p-3 sm:p-4 space-y-2">{items.map(render)}</div>;
}

function ItemRow({
  icon,
  title,
  status,
  meta,
  onOpen,
}: {
  icon: React.ReactNode;
  title: string;
  status: React.ReactNode;
  meta: React.ReactNode;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group w-full text-left flex items-center gap-3.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 hover:bg-[var(--bg-canvas)] hover:border-[#10B981]/45 transition-colors px-3.5 py-3"
    >
      {icon}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
            {title}
          </span>
          {status}
        </div>
        <div className="flex items-center gap-2 flex-wrap text-xs text-[var(--text-muted)] mt-1.5">
          {meta}
        </div>
      </div>
      <ChevronRight className="w-4 h-4 shrink-0 text-[var(--text-muted)] group-hover:text-[#10B981] group-hover:translate-x-0.5 transition-all" />
    </button>
  );
}

function CreateModal({
  kind,
  projects,
  onClose,
  onCreated,
  onError,
}: {
  kind: Tab;
  projects: Project[];
  onClose: () => void;
  onCreated: (kind: Tab, name: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");

  // Pod fields
  const [podName, setPodName] = useState("");
  const [runtime, setRuntime] = useState(RUNTIME_PRESETS[0]);
  const [customRuntime, setCustomRuntime] = useState("");
  const [ttl, setTtl] = useState(60);

  // Volume fields
  const [volName, setVolName] = useState("");
  const [sizeGb, setSizeGb] = useState("10");
  const [mountPath, setMountPath] = useState("/data");

  // Worker fields
  const initialProject =
    projects.find((p) => p.repositoryUrl) || projects[0];
  const [projectId, setProjectId] = useState(initialProject?.id || "");
  const [workerName, setWorkerName] = useState("");
  const [command, setCommand] = useState("npm start");
  const selectedProject = projects.find((p) => p.id === projectId);

  const title =
    kind === "pods"
      ? "Launch a sandbox pod"
      : kind === "volumes"
        ? "Create a persistent volume"
        : "Start a background worker";
  const subtitle =
    kind === "pods"
      ? "A small temporary Docker container. It is removed when the timer ends."
      : kind === "volumes"
        ? "A real folder on the server that keeps files across restarts."
        : "An always-on Docker container that runs a command from your project code.";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setLocalError("");
    try {
      if (kind === "pods") {
        const chosenRuntime =
          runtime === "__custom__" ? customRuntime.trim() : runtime;
        await api.post("/platform/compute/pods", {
          name: podName.trim(),
          runtime: chosenRuntime || RUNTIME_PRESETS[0],
          ttlMinutes: ttl,
        });
        onCreated("pods", podName.trim());
      } else if (kind === "volumes") {
        const size = Number(sizeGb);
        if (!Number.isFinite(size) || size < 1 || size > 500) {
          setLocalError("Volume size must be between 1 and 500 GB.");
          setBusy(false);
          return;
        }
        if (!mountPath.trim().startsWith("/")) {
          setLocalError("Mount path must be an absolute path like /data.");
          setBusy(false);
          return;
        }
        await api.post("/platform/compute/volumes", {
          name: volName.trim(),
          sizeGb: size,
          mountPath: mountPath.trim(),
        });
        onCreated("volumes", volName.trim());
      } else {
        if (!projectId) {
          setLocalError("Create a project first — a worker runs one project's code.");
          setBusy(false);
          return;
        }
        await api.post("/platform/compute/workers", {
          projectId,
          name: workerName.trim(),
          command: command.trim(),
        });
        onCreated("workers", workerName.trim());
      }
    } catch (err) {
      const msg = getApiErrorMessage(err, "Could not complete the request.");
      setLocalError(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={title} subtitle={subtitle} onClose={busy ? () => {} : onClose}>
      <form onSubmit={submit} className="space-y-4">
        {kind === "pods" && (
          <>
            <div>
              <label className={labelCls} htmlFor="pod-name">
                Pod name
              </label>
              <input
                id="pod-name"
                type="text"
                required
                autoFocus
                maxLength={120}
                value={podName}
                onChange={(e) => setPodName(e.target.value)}
                placeholder="eval-pod-1"
                className={inputCls}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="pod-runtime">
                  Docker image
                </label>
                <select
                  id="pod-runtime"
                  value={runtime}
                  onChange={(e) => setRuntime(e.target.value)}
                  className={inputCls}
                >
                  {RUNTIME_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                  <option value="__custom__">Custom image…</option>
                </select>
              </div>
              <div>
                <label className={labelCls} htmlFor="pod-ttl">
                  Time limit
                </label>
                <select
                  id="pod-ttl"
                  value={ttl}
                  onChange={(e) => setTtl(Number(e.target.value))}
                  className={inputCls}
                >
                  {TTL_PRESETS.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {runtime === "__custom__" && (
              <div>
                <label className={labelCls} htmlFor="pod-custom-runtime">
                  Custom image name
                </label>
                <input
                  id="pod-custom-runtime"
                  type="text"
                  required
                  value={customRuntime}
                  onChange={(e) => setCustomRuntime(e.target.value)}
                  placeholder="node:20-alpine"
                  className={`${inputCls} font-mono`}
                />
                <p className="text-xs text-[var(--text-muted)] mt-1.5">
                  Official runtime images only (node, python, php, golang,
                  ruby, rust, alpine, ubuntu, debian, busybox, bun, deno,
                  temurin, dotnet). Arbitrary registry images are rejected.
                </p>
              </div>
            )}
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
              Fixed size: <span className="text-[var(--text-primary)]">0.5 CPU</span>{" "}
              and <span className="text-[var(--text-primary)]">512 MB RAM</span>,
              no outbound network. When the time ends, the container is
              removed and the pod shows as expired.
            </div>
          </>
        )}

        {kind === "volumes" && (
          <>
            <div>
              <label className={labelCls} htmlFor="vol-name">
                Volume name
              </label>
              <input
                id="vol-name"
                type="text"
                required
                autoFocus
                maxLength={120}
                value={volName}
                onChange={(e) => setVolName(e.target.value)}
                placeholder="shared-assets-vol"
                className={inputCls}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={labelCls} htmlFor="vol-size">
                  Size (GB)
                </label>
                <input
                  id="vol-size"
                  type="number"
                  min={1}
                  max={500}
                  required
                  value={sizeGb}
                  onChange={(e) => setSizeGb(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="vol-mount">
                  Container mount path
                </label>
                <input
                  id="vol-mount"
                  type="text"
                  required
                  value={mountPath}
                  onChange={(e) => setMountPath(e.target.value)}
                  placeholder="/data"
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              The folder is created on the server disk right away. Size
              (1–500 GB) is the declared quota used for usage reporting; it
              is not a hard disk cap, so keep an eye on actual usage.
            </p>
          </>
        )}

        {kind === "workers" && (
          <>
            <div>
              <label className={labelCls} htmlFor="worker-project">
                Project
              </label>
              <select
                id="worker-project"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className={inputCls}
                required
              >
                {projects.length === 0 && <option value="">No projects yet</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.branch ? ` · ${p.branch}` : ""}
                    {p.repositoryUrl ? "" : " (no repository)"}
                  </option>
                ))}
              </select>
              {projects.length === 0 && (
                <p className="text-xs text-amber-400 mt-1.5">
                  No projects in this workspace.{" "}
                  <Link href="/new" className="underline font-semibold">Create one first</Link>{" "}
                  — a worker runs that project&apos;s code.
                </p>
              )}
              {selectedProject && !selectedProject.repositoryUrl && (
                <p className="flex items-start gap-1.5 text-xs text-amber-400 mt-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" />
                  This project has no Git repository. The worker will run in an
                  empty /app folder.
                </p>
              )}
            </div>
            <div>
              <label className={labelCls} htmlFor="worker-name">
                Worker name
              </label>
              <input
                id="worker-name"
                type="text"
                required
                maxLength={120}
                value={workerName}
                onChange={(e) => setWorkerName(e.target.value)}
                placeholder="queue-worker"
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls} htmlFor="worker-command">
                Command
              </label>
              <select
                className={`${inputCls} mb-2`}
                value=""
                onChange={(e) => {
                  if (e.target.value) setCommand(e.target.value);
                }}
                aria-label="Command templates"
              >
                <option value="">Choose a template (optional)</option>
                <option value="npm start">npm start</option>
                <option value="npm run dev">npm run dev</option>
                <option value="npm test">npm test</option>
                <option value="node index.js">node index.js</option>
                <option value="node server.js">node server.js</option>
                <option value="python main.py">python main.py</option>
                <option value="python -m uvicorn main:app --host 0.0.0.0 --port 8000">
                  python -m uvicorn main:app
                </option>
                <option value="gunicorn app:app --bind 0.0.0.0:8000">
                  gunicorn app:app
                </option>
              </select>
              <input

                id="worker-command"
                type="text"
                required
                maxLength={255}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="npm start"
                className={`${inputCls} font-mono`}
              />
              <p className="text-xs text-[var(--text-muted)] mt-1.5">
                Runs with <code className="font-mono">sh -c</code> inside the
                container, in the project folder <code className="font-mono">/app</code>.
                The file you name must exist in your project (for example
                <code className="font-mono"> node index.js</code>,
                <code className="font-mono"> npm start</code>, or
                <code className="font-mono"> python main.py</code>).
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3.5 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
              Fixed size: <span className="text-[var(--text-primary)]">0.5 CPU</span>{" "}
              and <span className="text-[var(--text-primary)]">512 MB RAM</span>.
              Restart rule is <code className="font-mono">unless-stopped</code>, so
              the worker comes back if it crashes.
            </div>
          </>
        )}

        {localError && (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
            <span>{localError}</span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            className={btnSecondary}
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : kind === "pods" ? (
              <Play className="w-3.5 h-3.5" />
            ) : kind === "volumes" ? (
              <Plus className="w-3.5 h-3.5" />
            ) : (
              <Cpu className="w-3.5 h-3.5" />
            )}
            <span>
              {kind === "pods"
                ? "Launch pod"
                : kind === "volumes"
                  ? "Create volume"
                  : "Start worker"}
            </span>
          </button>
        </div>
      </form>
    </Modal>
  );
}

type Selected =
  | { kind: "pods"; pod: Pod }
  | { kind: "volumes"; volume: Volume }
  | { kind: "workers"; worker: Worker };

function DetailDrawer({
  selected,
  now,
  canMutate,
  projects,
  pods,
  workers,
  onClose,
  onChanged,
  onError,
  onDeleted,
  onToast,
}: {
  selected: Selected;
  now: number;
  canMutate: boolean;
  projects: Project[];
  pods: Pod[];
  workers: Worker[];
  onClose: () => void;
  onChanged: () => void;
  onError: (message: string) => void;
  onDeleted: (name: string) => void;
  onToast: (message: string, ok?: boolean) => void;
}) {
  const header = (() => {
    if (selected.kind === "pods") {
      const status = effectiveStatus(selected.pod, now);
      return {
        icon: <Box className="w-4 h-4 text-[#10B981]" />,
        iconClass: "border-[#10B981]/25 bg-[#10B981]/10",
        kindLabel: "Cloud Pod",
        name: selected.pod.name,
        status: <StatusPill status={status} />,
      };
    }
    if (selected.kind === "volumes") {
      return {
        icon: <HardDrive className="w-4 h-4 text-[#10B981]" />,
        iconClass: "border-[#10B981]/25 bg-[#10B981]/10",
        kindLabel: "Persistent Volume",
        name: selected.volume.name,
        status: (
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)]">
            <span
              className={`h-1.5 w-1.5 rounded-full ${selected.volume.exists ? "bg-[#10B981]" : "bg-rose-400"}`}
            />
            {selected.volume.exists ? "Ready" : "Folder missing"}
          </span>
        ),
      };
    }
    return {
      icon: <Cpu className="w-4 h-4 text-amber-400" />,
      iconClass: "border-amber-500/25 bg-amber-500/10",
      kindLabel: "Background Worker",
      name: selected.worker.name,
      status: <StatusPill status={selected.worker.status} />,
    };
  })();

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <aside className="relative h-full w-full max-w-xl border-l border-[var(--border-hairline)] bg-[var(--bg-canvas)] shadow-2xl overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${header.iconClass}`}
            >
              {header.icon}
            </div>
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
                {header.kindLabel}
              </p>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
                  {header.name}
                </h2>
                {header.status}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details"
            className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {selected.kind === "pods" && (
            <PodDetail
              pod={selected.pod}
              now={now}
              canMutate={canMutate}
              onChanged={onChanged}
              onError={onError}
              onToast={onToast}
              onDelete={() => onDeleted(selected.pod.name)}
            />
          )}
          {selected.kind === "volumes" && (
            <VolumeDetail
              volume={selected.volume}
              canMutate={canMutate}
              projects={projects}
              pods={pods}
              workers={workers}
              onChanged={onChanged}
              onError={onError}
              onToast={onToast}
              onDelete={() => onDeleted(selected.volume.name)}
            />
          )}
          {selected.kind === "workers" && (
            <WorkerDetail
              worker={selected.worker}
              canMutate={canMutate}
              onChanged={onChanged}
              onError={onError}
              onToast={onToast}
              onDelete={() => onDeleted(selected.worker.name)}
            />
          )}
        </div>
      </aside>
    </div>
  );
}

function Fact({
  label,
  children,
  mono,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="text-xs uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </p>
      <p
        className={`text-xs text-[var(--text-primary)] mt-1 break-words ${mono ? "font-mono" : ""}`}
      >
        {children}
      </p>
    </div>
  );
}

function LogBlock({
  text,
  loading,
  placeholder,
}: {
  text: string;
  loading?: boolean;
  placeholder: string;
}) {
  return (
    <pre className="rounded-lg border border-[var(--border-hairline)] bg-black/45 px-3.5 py-3 text-xs leading-relaxed font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-words max-h-64 overflow-y-auto min-h-[76px]">
      {loading ? "Loading…" : text || placeholder}
    </pre>
  );
}

function PodDetail({
  pod,
  now,
  canMutate,
  onChanged,
  onError,
  onToast,
  onDelete,
}: {
  pod: Pod;
  now: number;
  canMutate: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
  onToast: (message: string, ok?: boolean) => void;
  onDelete: () => void;
}) {
  const status = effectiveStatus(pod, now);
  const running = status === "RUNNING";
  const [extending, setExtending] = useState<number | null>(null);
  const [command, setCommand] = useState("");
  const [execBusy, setExecBusy] = useState(false);
  const [history, setHistory] = useState<
    Array<{ command: string; output: string; exitCode: number; at: string }>
  >([]);
  const [logs, setLogs] = useState("");
  const [logsBusy, setLogsBusy] = useState(false);

  const extend = async (minutes: number) => {
    if (extending) return;
    setExtending(minutes);
    try {
      await api.post(`/platform/compute/pods/${pod.id}/extend`, { minutes });
      onToast(`Added ${minutes} minutes to this pod.`);
      onChanged();
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not extend the pod."));
    } finally {
      setExtending(null);
    }
  };

  const runCommand = async (e: FormEvent) => {
    e.preventDefault();
    const cmd = command.trim();
    if (!cmd || execBusy) return;
    setExecBusy(true);
    try {
      const res = await api.post(`/platform/compute/pods/${pod.id}/exec`, {
        command: cmd,
      });
      setHistory((prev) => [
        {
          command: res.data?.command || cmd,
          output: res.data?.output || "(no output)",
          exitCode: Number(res.data?.exitCode ?? 0),
          at: new Date().toLocaleTimeString(),
        },
        ...prev,
      ]);
      setCommand("");
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not run the command."));
    } finally {
      setExecBusy(false);
    }
  };

  const loadLogs = async () => {
    if (logsBusy) return;
    setLogsBusy(true);
    try {
      const res = await api.get(`/platform/compute/pods/${pod.id}/logs`);
      setLogs(res.data?.logs || "");
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not load pod logs."));
    } finally {
      setLogsBusy(false);
    }
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <Fact label="Image" mono>
          {pod.runtime}
        </Fact>
        <Fact label="Size">
          {pod.cpuLimit} CPU · {pod.memoryMb} MB RAM
        </Fact>
        <Fact label="Container" mono>
          {pod.containerId ? pod.containerId.slice(0, 12) : "Removed"}
        </Fact>
        <Fact label="Created">
          {formatRelativeTime(pod.createdAt)}
        </Fact>
      </div>

      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Timer className="w-3.5 h-3.5 text-[#10B981]" />
            Time left
          </h3>
          <span
            className={`text-xs font-mono ${running ? "text-[#10B981]" : "text-[var(--text-muted)]"}`}
          >
            {formatCountdown(pod.expiresAt, now)}
          </span>
        </div>
        <p
          className="text-xs text-[var(--text-muted)]"
          title={formatFullDate(pod.expiresAt)}
        >
          Expires {formatFullDate(pod.expiresAt)}. Docker removes the container
          after this time.
        </p>
        {canMutate && running && (
          <div className="flex flex-wrap gap-2">
            {[15, 30, 60, 180].map((m) => (
              <button
                key={m}
                type="button"
                className={btnSecondary}
                disabled={extending !== null}
                onClick={() => extend(m)}
              >
                {extending === m ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Plus className="w-3 h-3" />
                )}
                <span>{m >= 60 ? `+${m / 60}h` : `+${m}m`}</span>
              </button>
            ))}
          </div>
        )}
        {!running && (
          <p className="text-xs text-amber-400/90">
            This pod is no longer running. Launch a new pod to run commands again.
          </p>
        )}
      </section>

      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <SquareTerminal className="w-3.5 h-3.5 text-[#10B981]" />
            Run a command
          </h3>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            sh -c · 20s limit
          </span>
        </div>
        {canMutate ? (
          <form onSubmit={runCommand} className="flex gap-2">
            <input
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              disabled={!running || execBusy}
              placeholder={running ? "node -v" : "Pod is not running"}
              className={`${inputCls} font-mono flex-1 disabled:opacity-50`}
              aria-label="Command to run in pod"
            />
            <button
              type="submit"
              className={btnPrimary}
              disabled={!running || execBusy || !command.trim()}
            >
              {execBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>Run</span>
            </button>
          </form>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            Your role cannot run commands in this workspace.
          </p>
        )}
        {history.length > 0 ? (
          <div className="space-y-2">
            {history.map((h, i) => (
              <div
                key={`${h.at}-${i}`}
                className="rounded-lg border border-[var(--border-hairline)] bg-black/45 overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-hairline)] bg-white/[0.02]">
                  <span className="font-mono text-xs text-[var(--text-secondary)] truncate">
                    $ {h.command}
                  </span>
                  <span
                    className={`text-xs font-mono shrink-0 ${h.exitCode === 0 ? "text-[#10B981]" : "text-rose-400"}`}
                  >
                    exit {h.exitCode}
                  </span>
                </div>
                <pre className="px-3.5 py-2.5 text-xs leading-relaxed font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-words max-h-52 overflow-y-auto">
                  {h.output}
                </pre>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            Output appears here. Try <code className="font-mono">ls -la</code>,{" "}
            <code className="font-mono">node -v</code>, or{" "}
            <code className="font-mono">echo hello</code>.
          </p>
        )}
      </section>

      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <ScrollText className="w-3.5 h-3.5 text-[#10B981]" />
            Container logs
          </h3>
          <button
            type="button"
            className={btnSecondary}
            onClick={loadLogs}
            disabled={!running || logsBusy}
          >
            <RefreshCw
              className={`w-3 h-3 ${logsBusy ? "animate-spin" : ""}`}
            />
            <span>Load logs</span>
          </button>
        </div>
        <LogBlock
          text={logs}
          loading={logsBusy}
          placeholder={
            running
              ? "Click “Load logs” to read the last 200 lines."
              : "Logs are only available while the pod is running."
          }
        />
      </section>

      {canMutate && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/[0.04] p-4">
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">
              Remove this pod record
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Stops the container if it still runs, then deletes the record.
            </p>
          </div>
          <button type="button" className={btnDanger} onClick={onDelete}>
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </>
  );
}

function VolumeDetail({
  volume,
  canMutate,
  projects,
  pods,
  workers,
  onChanged,
  onError,
  onToast,
  onDelete,
}: {
  volume: Volume;
  canMutate: boolean;
  projects: Project[];
  pods: Pod[];
  workers: Worker[];
  onChanged: () => void;
  onError: (message: string) => void;
  onToast: (message: string, ok?: boolean) => void;
  onDelete: () => void;
}) {
  const [files, setFiles] = useState<
    Array<{ path: string; size: number; isDir: boolean; modifiedAt: string }>
  >([]);
  const [filesBusy, setFilesBusy] = useState(true);
  const [filesError, setFilesError] = useState("");
  const [exists, setExists] = useState(volume.exists !== false);
  const [usageBytes, setUsageBytes] = useState(volume.usageBytes || 0);
  const [attachTarget, setAttachTarget] = useState("");
  const [attaching, setAttaching] = useState(false);
  const [detaching, setDetaching] = useState(false);

  const runningPods = pods.filter((p) => p.status === "RUNNING");
  const runningWorkers = workers.filter((w) => w.status === "RUNNING");
  const defaultTarget =
    runningPods[0]
      ? `pod:${runningPods[0].id}`
      : runningWorkers[0]
        ? `worker:${runningWorkers[0].id}`
        : projects[0]
          ? `project:${projects[0].id}`
          : "";
  const selectedTarget = attachTarget || defaultTarget;

  useEffect(() => {
    setAttachTarget(defaultTarget);
  }, [defaultTarget]);

  const attachVolume = async (volumeId: string, target: string) => {
    if (!target || attaching) return;
    const colonIdx = target.indexOf(":");
    if (colonIdx <= 0) return;
    const targetKind = target.slice(0, colonIdx);
    const targetId = target.slice(colonIdx + 1);
    setAttaching(true);
    try {
      await api.post(`/platform/compute/volumes/${volumeId}/attach`, {
        targetKind,
        targetId,
      });
      onToast("Volume attached.");
      onChanged();
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not attach volume."));
    } finally {
      setAttaching(false);
    }
  };

  const detachVolume = async (volumeId: string) => {
    if (detaching) return;
    setDetaching(true);
    try {
      await api.post(`/platform/compute/volumes/${volumeId}/detach`);
      onToast("Volume detached.");
      onChanged();
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not detach volume."));
    } finally {
      setDetaching(false);
    }
  };

  const loadFiles = useCallback(async () => {
    setFilesBusy(true);
    setFilesError("");
    try {
      const res = await api.get(`/platform/compute/volumes/${volume.id}/files`);
      setFiles(Array.isArray(res.data?.files) ? res.data.files : []);
      setExists(Boolean(res.data?.exists));
      setUsageBytes(Number(res.data?.usageBytes) || 0);
    } catch (err) {
      setFilesError(getApiErrorMessage(err, "Could not list the volume files."));
    } finally {
      setFilesBusy(false);
    }
  }, [volume.id]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const percent =
    volume.sizeGb > 0
      ? Math.min(100, (usageBytes / (volume.sizeGb * 1024 ** 3)) * 100)
      : 0;


  return (
    <>
      <div className="grid grid-cols-2 gap-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <Fact label="Mount path" mono>
          {volume.mountPath}
        </Fact>
        <Fact label="Quota">{volume.sizeGb} GB</Fact>
        <Fact label="Files">
          {files.length} shown · {formatBytes(usageBytes)} used
        </Fact>
        <Fact label="Created">{formatRelativeTime(volume.createdAt)}</Fact>
      </div>

      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Disk usage
          </h3>
          <span className="text-xs font-mono text-[var(--text-muted)]">
            {formatBytes(usageBytes)} / {volume.sizeGb} GB
          </span>
        </div>
        <div className="h-2 rounded-full bg-white/8 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#10B981] transition-all"
            style={{ width: `${Math.max(percent, percent > 0 ? 2 : 0)}%` }}
          />
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          {percent < 0.1 && usageBytes > 0
            ? "Less than 0.1% of the quota is used."
            : `${percent.toFixed(1)}% of the quota is used on the host disk.`}
        </p>
      </section>


      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <FolderOpen className="w-3.5 h-3.5 text-[#10B981]" />
            Files
          </h3>
          <button
            type="button"
            className={btnSecondary}
            onClick={loadFiles}
            disabled={filesBusy}
          >
            <RefreshCw className={`w-3 h-3 ${filesBusy ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>
        {filesError ? (
          <div className="flex items-start gap-2 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-400">
            <AlertCircle className="w-4 h-4 shrink-0 mt-px" />
            <span>{filesError}</span>
          </div>
        ) : filesBusy ? (
          <div className="space-y-2">
            <div className="h-8 rounded-md bg-white/5 animate-pulse" />
            <div className="h-8 rounded-md bg-white/5 animate-pulse" />
          </div>
        ) : !exists ? (
          <p className="text-xs text-amber-400/90">
            The folder is missing on the host disk. It may have been removed
            manually.
          </p>
        ) : files.length === 0 ? (
          <p className="text-xs text-[var(--text-muted)]">
            This folder is empty. Files placed in the host folder or written by a
            container mounted here appear in this list.
          </p>
        ) : (
          <ul className="rounded-lg border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)] overflow-hidden">
            {files.map((f) => (
              <li
                key={f.path}
                className="flex items-center gap-3 px-3 py-2 text-xs bg-[var(--bg-canvas)]/50"
              >
                {f.isDir ? (
                  <FolderOpen className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                ) : (
                  <FileText className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                )}
                <span
                  className="font-mono text-xs text-[var(--text-secondary)] truncate flex-1"
                  title={f.path}
                >
                  {f.path}
                </span>
                <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">
                  {f.isDir ? "folder" : formatBytes(f.size)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canMutate && (
        <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">
            Attachment
          </h3>
          {volume.attachedTo ? (
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-xs text-emerald-400 truncate">
                Mounted to {volume.attachedTo}
              </p>
              <button
                type="button"
                className={btnSecondary}
                onClick={() => detachVolume(volume.id)}
                disabled={detaching}
              >
                {detaching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>Detach</span>
                )}
              </button>
            </div>
          ) : runningPods.length > 0 ||
            runningWorkers.length > 0 ||
            projects.length > 0 ? (
            <div className="flex gap-2">
              <select
                value={selectedTarget}
                onChange={(e) => setAttachTarget(e.target.value)}
                className={inputCls}
              >
                {runningPods.map((p) => (
                  <option key={`pod:${p.id}`} value={`pod:${p.id}`}>
                    Pod: {p.name}
                  </option>
                ))}
                {runningWorkers.map((w) => (
                  <option key={`worker:${w.id}`} value={`worker:${w.id}`}>
                    Worker: {w.name}
                  </option>
                ))}
                {projects.map((pr) => (
                  <option key={`project:${pr.id}`} value={`project:${pr.id}`}>
                    Project: {pr.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={btnPrimary}
                disabled={attaching || !selectedTarget}
                onClick={() => attachVolume(volume.id, selectedTarget)}
              >
                {attaching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <span>Attach</span>
                )}
              </button>
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              Launch a pod or worker, or create a project, to attach this volume.
            </p>
          )}
        </section>
      )}

      {canMutate && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/[0.04] p-4">
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">
              Delete volume and files
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              This removes the folder from the host disk forever.
            </p>
          </div>
          <button
            type="button"
            className={btnDanger}
            onClick={onDelete}
            disabled={Boolean(volume.attachedTo)}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </>
  );
}

function WorkerDetail({
  worker,
  canMutate,
  onChanged,
  onError,
  onToast,
  onDelete,
}: {
  worker: Worker;
  canMutate: boolean;
  onChanged: () => void;
  onError: (message: string) => void;
  onToast: (message: string, ok?: boolean) => void;
  onDelete: () => void;
}) {
  const [logs, setLogs] = useState("");
  const [logsBusy, setLogsBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const loadLogs = useCallback(async () => {
    setLogsBusy(true);
    try {
      const res = await api.get(`/platform/compute/workers/${worker.id}/logs`);
      setLogs(res.data?.logs || "");
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not load worker logs."));
    } finally {
      setLogsBusy(false);
    }
  }, [worker.id, onError]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const restart = async () => {
    if (restarting) return;
    setRestarting(true);
    try {
      await api.post(`/platform/compute/workers/${worker.id}/restart`);
      onToast("Worker restarted.");
      onChanged();
      await loadLogs();
    } catch (err) {
      onError(getApiErrorMessage(err, "Could not restart the worker."));
    } finally {
      setRestarting(false);
    }
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-4 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <Fact label="Project">{worker.projectName}</Fact>
        <Fact label="Status">{worker.status}</Fact>
        <Fact label="Restarts">{worker.restarts || 0}</Fact>
        <Fact label="Started">{formatRelativeTime(worker.createdAt)}</Fact>
        <div className="col-span-2">
          <Fact label="Command" mono>
            {worker.command}
          </Fact>
        </div>
      </div>

      <section className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <ScrollText className="w-3.5 h-3.5 text-amber-400" />
            Live logs
          </h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className={btnSecondary}
              onClick={loadLogs}
              disabled={logsBusy}
            >
              <RefreshCw
                className={`w-3 h-3 ${logsBusy ? "animate-spin" : ""}`}
              />
              <span>Refresh</span>
            </button>
            {canMutate && (
              <button
                type="button"
                className={btnSecondary}
                onClick={restart}
                disabled={restarting}
              >
                {restarting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RotateCw className="w-3 h-3" />
                )}
                <span>Restart</span>
              </button>
            )}
          </div>
        </div>
        <LogBlock
          text={logs}
          loading={logsBusy}
          placeholder="No logs yet. Start the worker, then refresh."
        />
        <p className="text-xs text-[var(--text-muted)]">
          Shows the last 200 lines from{" "}
          <code className="font-mono">docker logs semay-worker-{worker.id.slice(0, 8)}…</code>.
          Restart works only if the container still exists on this machine.
        </p>
      </section>

      <div className="flex items-start gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-4 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
        <span>
          Commands run inside <code className="font-mono">/app</code> with your
          project code. Restart rule is <code className="font-mono">unless-stopped</code>.
        </span>
      </div>

      {canMutate && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/[0.04] p-4">
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">
              Stop and delete this worker
            </p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Stops the container and removes its copied code.
            </p>
          </div>
          <button type="button" className={btnDanger} onClick={onDelete}>
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </>
  );
}
