"use client";

import { useCallback, useEffect, useState } from "react";
import { Cpu, Zap } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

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
  const { canMutate } = useOrgRole();
  const [logs, setLogs] = useState<RouterLog[]>([]);
  const [model, setModel] = useState("gemini-2.5-flash");
  const [prompt, setPrompt] = useState(
    "Summarize Semay Cloud PaaS health status in one concise sentence.",
  );
  const [lastOutput, setLastOutput] = useState<{
    model: string;
    outputText: string;
    tokensUsed: number;
    latencyMs: number;
  } | null>(null);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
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
      const provider = model.startsWith("claude-")
        ? "anthropic-claude"
        : "google-gemini";
      const res = await api.post("/platform/model-router/test", {
        provider,
        model,
        prompt: prompt.trim() || undefined,
        simulateFallback,
      });
      if (res.data?.outputText) {
        setLastOutput({
          model: res.data.model,
          outputText: res.data.outputText,
          tokensUsed: res.data.tokensUsed,
          latencyMs: res.data.latencyMs,
        });
      }
    } catch (err: unknown) {
      setLastOutput(null);
      setError(getApiErrorMessage(err, "Model router request failed."));
    } finally {
      await load();
      setTesting(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Model Router">
      <PageContainer>
        <PageHeader
          title="Model Router"
          description="Live Gemini AI gateway endpoint with fallback routing, real token metering, and latency tracking."
          action={
            canMutate ? (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
                >
                  <option value="gemini-2.5-flash">gemini-2.5-flash</option>
                  <option value="gemini-2.5-pro">gemini-2.5-pro</option>
                  <option value="gemini-2.0-flash">gemini-2.0-flash</option>
                  <option value="claude-3-5-sonnet-latest">claude-3-5-sonnet-latest (Anthropic)</option>
                </select>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => runTest(false)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
                >
                  <Zap className="w-3.5 h-3.5" />
                  <span>{testing ? "Calling Model..." : "Send Primary Request"}</span>
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => runTest(true)}
                  className="h-9 px-3 rounded-md semay-btn-secondary text-xs font-medium disabled:opacity-50"
                >
                  Test Fallback Route
                </button>
              </div>
            ) : undefined
          }
        />

        {canMutate && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-2">
            <label className="block text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
              Test Prompt
            </label>
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Enter prompt to route to AI provider..."
              className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {lastOutput && (
          <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-1.5 text-xs">
            <div className="flex items-center justify-between font-mono text-[11px] text-emerald-400">
              <span>{lastOutput.model} response</span>
              <span>
                {lastOutput.tokensUsed} tok · {lastOutput.latencyMs}ms
              </span>
            </div>
            <p className="text-[var(--text-primary)] whitespace-pre-wrap">
              {lastOutput.outputText}
            </p>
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
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] ${
                      l.status === "200 OK"
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-rose-500/15 text-rose-400"
                    }`}
                  >
                    {l.status}
                  </span>
                  {l.fallbackUsed && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px]">
                      Fallback
                    </span>
                  )}
                </div>
                <div className="font-mono text-[var(--text-muted)]">
                  {l.tokensUsed} tok · {l.latencyMs}ms · ${l.costUsd} ·{" "}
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
