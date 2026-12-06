"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Play, XCircle } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";

interface CheckRun {
  id: string;
  projectName: string;
  branch: string;
  checkType: string;
  status: string;
  durationMs: number;
  summary: string;
  createdAt: string;
}

export default function QualityChecksPage() {
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [runs, setRuns] = useState<CheckRun[]>([]);
  const [projectId, setProjectId] = useState("");
  const [checkType, setCheckType] = useState("TYPECHECK");
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    const res = await api.get("/platform/checks");
    const list = res.data?.projects || [];
    setProjects(list);
    setRuns(res.data?.runs || []);
    if (list.length > 0) setProjectId((p) => p || list[0].id);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleRun = async () => {
    if (!projectId) return;
    setRunning(true);
    try {
      await api.post("/platform/checks/run", { projectId, checkType });
      await load();
    } finally {
      setRunning(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Quality Checks">
      <PageContainer>
        <PageHeader
          title="Quality Checks"
          description="Automated TypeScript, lint, and unit test verification runs across your projects."
          action={
            <div className="flex flex-wrap items-center gap-2">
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
              <select
                value={checkType}
                onChange={(e) => setCheckType(e.target.value)}
                className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
              >
                <option value="TYPECHECK">TypeScript Check</option>
                <option value="LINT">ESLint Audit</option>
                <option value="UNIT_TESTS">Unit Test Suite</option>
              </select>
              <button
                type="button"
                disabled={running || !projectId}
                onClick={handleRun}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{running ? "Running..." : "Run Check"}</span>
              </button>
            </div>
          }
        />

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {runs.length === 0 ? (
            <p className="p-8 text-center text-xs text-[var(--text-muted)]">
              No quality check runs yet. Run a check above.
            </p>
          ) : (
            runs.map((r) => (
              <div
                key={r.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    {r.status === "PASSED" ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400" />
                    )}
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.projectName}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-secondary)]">
                      {r.checkType}
                    </span>
                    <span className="text-[var(--text-muted)]">{r.branch}</span>
                  </div>
                  <p className="text-[var(--text-muted)]">{r.summary}</p>
                </div>
                <div className="flex items-center gap-3 text-[var(--text-muted)] shrink-0 font-mono">
                  <span>{r.durationMs}ms</span>
                  <span>{formatRelativeTime(r.createdAt)}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
