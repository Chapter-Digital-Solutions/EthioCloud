"use client";

import { useEffect, useState } from "react";
import { Bot, Wrench } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

interface FailedDeploy {
  id: string;
  failureReason?: string | null;
  createdAt: string;
  project: { id: string; name: string; framework: string };
}

export default function SemayCopilotPage() {
  const { canMutate } = useOrgRole();
  const [failed, setFailed] = useState<FailedDeploy[]>([]);
  const [diagnosis, setDiagnosis] = useState<{
    deploymentId: string;
    projectName: string;
    rootCause: string;
    suggestedFix: string;
    provider?: string;
    model?: string;
    tokensUsed?: number;
    latencyMs?: number;
    note?: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .get("/platform/copilot")
      .then((res) => setFailed(res.data?.failedDeployments || []))
      .catch((err: unknown) => {
        setError(getApiErrorMessage(err, "Failed to load failed deployments."));
      });
  }, []);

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

  return (
    <ConsoleShell breadcrumb="Semay Copilot">
      <PageContainer>
        <PageHeader
          title="Semay Copilot"
          description="Automated build-failure investigator that diagnoses root causes and proposes fixes from deployment logs."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {diagnosis && (
          <div className="rounded-md border border-[#0EA5E9]/40 bg-[#0EA5E9]/10 p-5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Bot className="w-4 h-4 text-[#0EA5E9]" />
                <span>Diagnosis for {diagnosis.projectName}</span>
              </p>
              {diagnosis.provider && (
                <span className="px-2 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-hairline)] font-mono text-[10px] text-[var(--text-muted)]">
                  {diagnosis.provider} · {diagnosis.model}
                  {diagnosis.tokensUsed ? ` · ${diagnosis.tokensUsed} tok` : ""}
                  {diagnosis.latencyMs ? ` · ${diagnosis.latencyMs}ms` : ""}
                </span>
              )}
            </div>
            {diagnosis.note && (
              <p className="text-amber-400 text-[11px]">{diagnosis.note}</p>
            )}
            <p className="text-[var(--text-secondary)]">
              <strong>Root Cause:</strong> {diagnosis.rootCause}
            </p>
            <p className="text-emerald-400">
              <strong>Suggested Fix:</strong> {diagnosis.suggestedFix}
            </p>
          </div>
        )}

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {failed.length === 0 ? (
            <p className="p-10 text-center text-xs text-[var(--text-muted)]">
              No failed deployments found in your workspace.
            </p>
          ) : (
            failed.map((d) => (
              <div
                key={d.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">
                    {d.project?.name} ({d.project?.framework})
                  </p>
                  <p className="text-red-400">
                    {d.failureReason || "Deployment failed"} ·{" "}
                    {formatRelativeTime(d.createdAt)}
                  </p>
                </div>
                {canMutate && (
                  <button
                    type="button"
                    disabled={busyId === d.id}
                    onClick={() => handleInvestigate(d.id)}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md semay-btn-primary text-xs font-semibold shrink-0"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>
                      {busyId === d.id ? "Analyzing..." : "Investigate & Suggest Fix"}
                    </span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
