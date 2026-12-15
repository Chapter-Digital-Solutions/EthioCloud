"use client";

import { useCallback, useEffect, useState } from "react";
import { Cpu, Zap } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";

interface RouterLog {
  id: string;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  tokensUsed: number;
  latencyMs: number;
  costUsd: number;
  status: string;
  createdAt: string;
}

export default function ModelRouterPage() {
  const [logs, setLogs] = useState<RouterLog[]>([]);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/model-router");
      setLogs(res.data?.logs || []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load model router logs."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runTest = async (simulateFallback: boolean) => {
    setTesting(true);
    setError("");
    try {
      await api.post("/platform/model-router/test", { simulateFallback });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Model router request failed."));
    } finally {
      setTesting(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Model Router">
      <PageContainer>
        <PageHeader
          title="Model Router"
          description="Unified AI API endpoint with automatic provider fallback, token metering, and latency tracking."
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={testing}
                onClick={() => runTest(false)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>Send Primary Request</span>
              </button>
              <button
                type="button"
                disabled={testing}
                onClick={() => runTest(true)}
                className="h-9 px-3 rounded-md semay-btn-secondary text-xs font-medium"
              >
                Simulate Fallback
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
          {logs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Cpu className="w-6 h-6 mx-auto mb-2" />
              No Model Router requests logged yet.
            </div>
          ) : (
            logs.map((l) => (
              <div
                key={l.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="flex items-center gap-2 font-mono">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {l.provider}
                  </span>
                  <span className="text-[var(--text-muted)]">({l.model})</span>
                  {l.fallbackUsed && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px]">
                      Fallback
                    </span>
                  )}
                </div>
                <div className="font-mono text-[var(--text-muted)]">
                  {l.tokensUsed} tok · {l.latencyMs}ms · \${l.costUsd} ·{" "}
                  {formatRelativeTime(l.createdAt)}
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
