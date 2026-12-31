"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ShieldAlert,
  ShieldCheck,
  ScanLine,
  RefreshCw,
  AlertTriangle,
  CircleCheck,
  Search,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

interface AuditFinding {
  id: string;
  projectId: string;
  projectName: string;
  scanKind: string;
  severity: string;
  title: string;
  recommendation: string;
  createdAt: string;
}

function severityTone(severity: string) {
  const value = severity.toUpperCase();
  if (value === "PASS") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-400";
  if (value === "CRITICAL" || value === "HIGH")
    return "border-rose-500/40 bg-rose-500/10 text-rose-400";
  if (value === "MEDIUM") return "border-amber-500/40 bg-amber-500/10 text-amber-400";
  if (value === "INFO")
    return "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-muted)]";
  return "border-sky-500/40 bg-sky-500/10 text-sky-400";
}

const SEVERITY_RANK: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  INFO: 4,
  PASS: 5,
};

export default function SecurityCenterPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [reports, setReports] = useState<AuditFinding[]>([]);
  const [projectId, setProjectId] = useState("");
  const [filterProject, setFilterProject] = useState("ALL");
  const [filterKind, setFilterKind] = useState("ALL");
  const [filterSeverity, setFilterSeverity] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"severity" | "newest" | "oldest">("severity");
  // Default view answers "am I secure now?": newest finding per project +
  // scan kind. History keeps every past finding (old HIGHs stay visible
  // there even after a fix, so it must not be the headline posture).
  const [view, setView] = useState<"current" | "history">("current");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/security");
      const list = res.data?.projects || [];
      setProjects(list);
      setReports(res.data?.reports || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load security audit reports."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async () => {
    if (!projectId) return;
    setScanning(true);
    setError("");
    setNotice("");
    try {
      const res = await api.post("/platform/security/scan", { projectId });
      const created: AuditFinding[] = Array.isArray(res.data) ? res.data : [];
      const count = (sev: string) =>
        created.filter((f) => f.severity.toUpperCase() === sev).length;
      const projectName =
        projects.find((p) => p.id === projectId)?.name || "project";
      setNotice(
        `Scan finished for ${projectName}: ${created.length} finding(s) — ${count(
          "CRITICAL",
        )} critical, ${count("HIGH")} high, ${count("MEDIUM")} medium, ${count(
          "LOW",
        )} low, ${count("INFO")} not-checked, ${count("PASS")} passed.`,
      );
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to run security scan."));
    } finally {
      setScanning(false);
    }
  };

  const posture = useMemo(() => {
    const latest = new Map<string, AuditFinding>();
    for (const r of reports) {
      const key = `${r.projectId}:${r.scanKind}`;
      const prev = latest.get(key);
      if (!prev || +new Date(r.createdAt) > +new Date(prev.createdAt)) {
        latest.set(key, r);
      }
    }
    return [...latest.values()];
  }, [reports]);

  const stats = useMemo(() => {
    const counts = { pass: 0, low: 0, medium: 0, high: 0, critical: 0, info: 0 };
    for (const r of posture) {
      const sev = r.severity.toUpperCase();
      if (sev === "PASS") counts.pass += 1;
      else if (sev === "CRITICAL") counts.critical += 1;
      else if (sev === "HIGH") counts.high += 1;
      else if (sev === "MEDIUM") counts.medium += 1;
      else if (sev === "INFO") counts.info += 1;
      else counts.low += 1;
    }
    return counts;
  }, [posture]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rank = SEVERITY_RANK;
    const rows = (view === "current" ? posture : reports).filter((r) => {
      if (filterProject !== "ALL" && r.projectId !== filterProject) return false;
      if (filterKind !== "ALL" && r.scanKind !== filterKind) return false;
      if (
        filterSeverity !== "ALL" &&
        r.severity.toUpperCase() !== filterSeverity
      ) {
        return false;
      }
      if (
        q &&
        !`${r.title} ${r.recommendation} ${r.projectName}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...rows].sort((a, b) =>
      sort === "severity"
        ? (rank[a.severity.toUpperCase()] ?? 2) -
            (rank[b.severity.toUpperCase()] ?? 2) ||
          +new Date(b.createdAt) - +new Date(a.createdAt)
        : sort === "oldest"
          ? +new Date(a.createdAt) - +new Date(b.createdAt)
          : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [reports, posture, view, filterProject, filterKind, filterSeverity, search, sort]);

  const exportCsv = () => {
    const esc = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      ["created_at", "project", "scan_kind", "severity", "title", "recommendation"].join(","),
      ...filtered.map((r) =>
        [r.createdAt, r.projectName, r.scanKind, r.severity, r.title, r.recommendation]
          .map(esc)
          .join(","),
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "semay-security-reports.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const lastScanAt = reports[0]?.createdAt;

  return (
    <ConsoleShell breadcrumb="Security Center">
      <PageContainer>
        <PageHeader
          title="Security Audits & Dependency CVEs"
          description="Real checks on your projects: firewall and TLS posture, committed-secret scan of the repo, dependency CVEs (npm audit in an isolated container; Trivy when installed on the runner), and container-image CVEs. A scan is a point-in-time check, not a guarantee — INFO means that check could not run."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Project to scan"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              >
                {projects.length === 0 && <option value="">No projects</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={scanning || !projectId || !canMutate}
                title={!canMutate ? "VIEWER role cannot run scans" : undefined}
                onClick={handleScan}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <ScanLine className={`w-3.5 h-3.5 ${scanning ? "animate-pulse" : ""}`} />
                <span>{scanning ? "Scanning..." : canMutate ? "Run Security Scan" : "Scan (owner/developer)"}</span>
              </button>
            </div>
          }
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-3">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-medium cursor-pointer min-h-8">
              Retry
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
            {notice}
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
              <CircleCheck className="w-3.5 h-3.5 text-emerald-400" /> Passed
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-400">
              {loading || error ? "—" : stats.pass}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-sky-400" /> Low
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-sky-400">
              {loading || error ? "—" : stats.low}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" /> Medium
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-amber-400">
              {loading || error ? "—" : stats.medium}
            </p>
          </div>
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Critical + High
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-rose-400">
              {loading || error ? "—" : stats.critical + stats.high}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-md border border-[var(--border-hairline)] overflow-hidden" role="group" aria-label="Report view">
            {(["current", "history"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={`min-h-9 px-3 font-medium cursor-pointer ${
                  view === v
                    ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "text-[var(--text-muted)]"
                }`}
              >
                {v === "current" ? "Current posture" : "History"}
              </button>
            ))}
          </div>
          <span className="text-[var(--text-muted)]">
            {view === "current"
              ? "Newest finding per project and check kind. Re-run a scan after fixing something — old findings only leave this view when a newer scan replaces them."
              : "Every stored finding, newest first in the data (40 most recent loaded). Fixed issues remain here as history."}
            {stats.info > 0 &&
              ` ${stats.info} check(s) could not run (INFO) — treat those as unknown, not passed.`}
          </span>
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs text-[var(--text-muted)] mr-1">
            <Search className="w-3.5 h-3.5" />
            <span>Filter</span>
          </div>
          <select
            aria-label="Filter by project"
            value={filterProject}
            onChange={(e) => setFilterProject(e.target.value)}
            className="h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by scan kind"
            value={filterKind}
            onChange={(e) => setFilterKind(e.target.value)}
            className="h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All scan kinds</option>
            <option value="CONFIG_AUDIT">Config audit</option>
            <option value="CVE_SCAN">Dependency CVE scan</option>
            <option value="IMAGE_CVE_SCAN">Image CVE scan</option>
            <option value="SECRET_SCAN">Committed-secret scan</option>
          </select>
          <select
            aria-label="Filter by severity"
            value={filterSeverity}
            onChange={(e) => setFilterSeverity(e.target.value)}
            className="h-8 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All severities</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
            <option value="INFO">Not checked (info)</option>
            <option value="PASS">Pass</option>
          </select>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search findings…"
            aria-label="Search security findings"
            className="h-9 min-w-[160px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort security reports"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="severity">Severity first</option>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <button
            type="button"
            onClick={exportCsv}
            disabled={filtered.length === 0}
            className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            Export CSV
          </button>
          {(filterProject !== "ALL" || filterKind !== "ALL" || filterSeverity !== "ALL" || search) && (
            <button
              type="button"
              onClick={() => {
                setFilterProject("ALL");
                setFilterKind("ALL");
                setFilterSeverity("ALL");
                setSearch("");
              }}
              className="min-h-9 px-2 text-xs text-[#10B981] underline cursor-pointer"
            >
              Clear filters
            </button>
          )}
          <span className="ml-auto text-[12px] text-[var(--text-muted)]">
            {lastScanAt ? `Last scan ${formatRelativeTime(lastScanAt)}` : "No scans yet"}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            aria-label="Refresh reports"
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              Loading security reports...
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <ShieldCheck className="w-6 h-6 mx-auto mb-2" />
              <p>
                {error
                  ? "Security reports unavailable — this does not mean your projects passed."
                  : reports.length === 0
                    ? projects.length === 0
                      ? "No projects in this workspace yet. Deploy a project first, then run a scan here."
                      : canMutate
                        ? "No security scans run yet. Pick a project and click Run Security Scan."
                        : "No security scans run yet. An owner or developer can run the first scan."
                    : "No reports match the current filters."}
              </p>
            </div>
          ) : (
            filtered.map((r) => (
              <div
                key={r.id}
                className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {r.severity === "PASS" ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.title}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[12px] ${severityTone(
                        r.severity,
                      )}`}
                    >
                      {r.severity}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-[12px] text-[var(--text-muted)]">
                      {r.scanKind}
                    </span>
                  </div>
                  <p className="text-[var(--text-muted)] leading-relaxed">
                    <span className="text-[var(--text-secondary)] font-medium">
                      {r.projectName}
                    </span>{" "}
                    — {r.recommendation}
                  </p>
                </div>
                <span className="text-[var(--text-muted)] shrink-0">
                  {formatRelativeTime(r.createdAt)}
                </span>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
