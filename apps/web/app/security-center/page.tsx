"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck, ScanLine } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";

interface AuditFinding {
  id: string;
  projectName: string;
  scanKind: string;
  severity: string;
  title: string;
  recommendation: string;
  createdAt: string;
}

export default function SecurityCenterPage() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [reports, setReports] = useState<AuditFinding[]>([]);
  const [projectId, setProjectId] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");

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
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleScan = async () => {
    if (!projectId) return;
    setScanning(true);
    setError("");
    try {
      await api.post("/platform/security/scan", { projectId });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to run security scan."));
    } finally {
      setScanning(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Security Center">
      <PageContainer>
        <PageHeader
          title="Security Audits & Dependency CVEs"
          description="Configuration security audits, HTTPS/firewall posture checks, and runtime dependency CVE scans."
          action={
            <div className="flex items-center gap-2">
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={scanning || !projectId}
                onClick={handleScan}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <ScanLine className="w-3.5 h-3.5" />
                <span>{scanning ? "Scanning..." : "Run Security Scan"}</span>
              </button>
            </div>
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {reports.length === 0 ? (
            <p className="p-10 text-center text-xs text-[var(--text-muted)]">
              No security scans run yet.
            </p>
          ) : (
            reports.map((r) => (
              <div
                key={r.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    {r.severity === "PASS" ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 text-amber-400" />
                    )}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.title}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-[10px] text-[var(--text-muted)]">
                      {r.scanKind} · {r.severity}
                    </span>
                  </div>
                  <p className="text-[var(--text-muted)]">
                    {r.projectName} — {r.recommendation}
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
