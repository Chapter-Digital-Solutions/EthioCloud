"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Bot,
  Wrench,
  FileText,
  RefreshCw,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  AlertCircle,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

interface FailedDeploy {
  id: string;
  failureReason?: string | null;
  branch?: string | null;
  commitMessage?: string | null;
  createdAt: string;
  project: { id: string; name: string; framework: string };
}

interface Diagnosis {
  deploymentId: string;
  projectName: string;
  rootCause: string;
  suggestedFix: string;
}

export default function SemayCopilotPage() {
  const { canMutate } = useOrgRole();
  const [failed, setFailed] = useState<FailedDeploy[]>([]);
  const [diagnosis, setDiagnosis] = useState<Diagnosis | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [logsId, setLogsId] = useState<string | null>(null);
  const [logs, setLogs] = useState("");
  const [logsLoading, setLogsLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/copilot");
      setFailed(res.data?.failedDeployments || []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load failed deployments."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInvestigate = async (deploymentId: string) => {
    setBusyId(deploymentId);
    setError("");
    try {
      const res = await api.post("/platform/copilot/diagnose", { deploymentId });
      setDiagnosis(res.data);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to diagnose deployment."));
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleLogs = async (deploymentId: string) => {
    if (logsId === deploymentId) {
      setLogsId(null);
      return;
    }
    setLogsId(deploymentId);
    setLogs("");
    setLogsLoading(true);
    setError("");
    try {
      const res = await api.get(`/deployments/${deploymentId}/logs`);
      const text = res.data?.logs || "No build logs recorded for this deployment.";
      const lines = String(text).split("\n");
      setLogs(lines.slice(-60).join("\n"));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load deployment logs."));
    } finally {
      setLogsLoading(false);
    }
  };

  const handleCopyFix = async () => {
    if (!diagnosis) return;
    try {
      await navigator.clipboard.writeText(diagnosis.suggestedFix);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  return (
    <ConsoleShell breadcrumb="Semay Copilot">
      <PageContainer>
        <PageHeader
          title="Semay Copilot"
          description="Find failed deployments, read their build logs, and get a rule-based diagnosis from the real log text."
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {diagnosis && (
          <section className="rounded-md border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-[#0EA5E9]" />
                <span>Diagnosis for {diagnosis.projectName}</span>
              </p>
              <button
                type="button"
                onClick={handleCopyFix}
                className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border-hairline)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copied ? "Copied fix" : "Copy fix"}</span>
              </button>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                Root cause
              </p>
              <p className="mt-0.5 text-[var(--text-secondary)] leading-relaxed">
                {diagnosis.rootCause}
              </p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                Suggested fix
              </p>
              <p className="mt-0.5 text-emerald-400 leading-relaxed">
                {diagnosis.suggestedFix}
              </p>
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Deployment {diagnosis.deploymentId}
            </p>
          </section>
        )}

        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>
            {loading
              ? "Loading failed deployments..."
              : `${failed.length} failed deployment(s) found`}
          </span>
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <p className="p-10 text-center text-xs text-[var(--text-muted)]">
              Loading...
            </p>
          ) : failed.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Bot className="w-6 h-6 mx-auto mb-2" />
              <p>No failed deployments found in your workspace.</p>
            </div>
          ) : (
            failed.map((d) => (
              <div key={d.id} className="px-5 py-4 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {d.project?.name}{" "}
                      <span className="font-mono text-[10px] font-normal text-[var(--text-muted)]">
                        {d.project?.framework}
                      </span>
                    </p>
                    <p className="text-rose-400 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>
                        {d.failureReason || "Deployment failed"}
                        {d.branch ? ` · ${d.branch}` : ""} ·{" "}
                        {formatRelativeTime(d.createdAt)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleLogs(d.id)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{logsId === d.id ? "Hide logs" : "View logs"}</span>
                      {logsId === d.id ? (
                        <ChevronUp className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => void handleInvestigate(d.id)}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
                    >
                      <Wrench
                        className={`w-3.5 h-3.5 ${
                          busyId === d.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>
                        {busyId === d.id ? "Analyzing..." : "Investigate & Suggest Fix"}
                      </span>
                    </button>
                  </div>
                </div>

                {logsId === d.id && (
                  <pre className="rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 max-h-72 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
                    {logsLoading
                      ? "Loading build logs..."
                      : logs || "No build logs recorded for this deployment."}
                  </pre>
                )}
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
