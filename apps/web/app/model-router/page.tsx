"use client";

import { useCallback, useEffect, useState } from "react";
import { Cpu, RefreshCw, Zap } from "lucide-react";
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

interface ProviderState {
  id: string;
  label: string;
  configured: boolean;
  model: string;
  keyEnv: string;
}

interface Reply {
  text: string;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  tokensUsed: number;
  latencyMs: number;
  costUsd: number;
}

export default function ModelRouterPage() {
  const { canMutate } = useOrgRole();
  const [logs, setLogs] = useState<RouterLog[]>([]);
  const [providers, setProviders] = useState<ProviderState[]>([]);
  const [routing, setRouting] = useState<{
    primary: string | null;
    fallback: string | null;
  }>({ primary: null, fallback: null });
  const [prompt, setPrompt] = useState(
    "Write one short sentence about why the sky is blue.",
  );
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState<"primary" | "failover" | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await api.get("/platform/model-router");
      setLogs(res.data?.logs || []);
      setProviders(res.data?.providers || []);
      setRouting(res.data?.routing || { primary: null, fallback: null });
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load model router logs."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (mode: "primary" | "failover") => {
    if (!prompt.trim()) {
      setError("Type a prompt first.");
      return;
    }
    setBusy(mode);
    setError("");
    try {
      const res = await api.post("/platform/model-router/test", {
        prompt: prompt.trim(),
        forceFailPrimary: mode === "failover",
      });
      setReply(res.data?.reply || null);
      await load();
    } catch (err: unknown) {
      setReply(null);
      setError(
        getApiErrorMessage(err, "The AI request failed. Check the error and try again."),
      );
      await load();
    } finally {
      setBusy(null);
    }
  };

  const labelOf = (id: string | null) =>
    providers.find((p) => p.id === id)?.label || id || "none";

  const noneReady = !loading && providers.every((p) => !p.configured);

  return (
    <ConsoleShell breadcrumb="Model Router">
      <PageContainer>
        <PageHeader
          title="Model Router"
          description="One endpoint for AI models. It calls the main model first and switches to the backup model when the main one fails. Every call is saved with real tokens, time and cost."
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md semay-btn-secondary text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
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

        <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {providers.map((p) => {
            const role =
              routing.primary === p.id
                ? "Main"
                : routing.fallback === p.id
                  ? "Backup"
                  : null;
            return (
              <div
                key={p.id}
                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {p.label}
                  </p>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                      p.configured
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-amber-500/15 text-amber-400"
                    }`}
                  >
                    {p.configured ? "Ready" : "No key"}
                  </span>
                </div>
                <p className="text-[11px] font-mono text-[var(--text-muted)]">
                  {p.id} · {p.model}
                </p>
                <div className="flex items-center gap-2 text-[10px] text-[var(--text-muted)]">
                  {role && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 font-semibold">
                      {role}
                    </span>
                  )}
                  {!p.configured && (
                    <span>Add {p.keyEnv} to apps/api/.env</span>
                  )}
                </div>
              </div>
            );
          })}
        </section>

        {noneReady && (
          <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
            No AI provider key is set. Add <code>GEMINI_API_KEY</code>,{" "}
            <code>ANTHROPIC_API_KEY</code> or <code>OPENAI_API_KEY</code> to{" "}
            <code>apps/api/.env</code>, then restart the API. You can also set{" "}
            <code>MODEL_ROUTER_PRIMARY</code> and{" "}
            <code>MODEL_ROUTER_FALLBACK</code> to pick the main and backup
            providers.
          </div>
        )}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Send a prompt
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Route: {labelOf(routing.primary)} → {labelOf(routing.fallback)}
            </p>
          </div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="Ask the AI something..."
            className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] resize-y"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null || !routing.primary}
              onClick={() => void send("primary")}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{busy === "primary" ? "Waiting for the AI..." : "Send Request"}</span>
            </button>
            <button
              type="button"
              disabled={busy !== null || !routing.fallback}
              onClick={() => void send("failover")}
              className="h-9 px-3.5 rounded-md semay-btn-secondary text-xs font-medium disabled:opacity-50"
              title="Marks the main model as failed, so the router must use the backup model."
            >
              {busy === "failover" ? "Testing failover..." : "Test Failover"}
            </button>
            <span className="text-[11px] text-[var(--text-muted)]">
              Failover test needs two ready providers.
            </span>
          </div>
        </section>

        {reply && (
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">
                Answer from {reply.provider}
              </span>
              <span className="font-mono text-[var(--text-muted)]">
                ({reply.model})
              </span>
              {reply.fallbackUsed && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-semibold">
                  Fallback
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
              {reply.text}
            </p>
            <p className="font-mono text-[11px] text-[var(--text-muted)]">
              {reply.tokensUsed} tok · {reply.latencyMs}ms · ${reply.costUsd}
            </p>
          </section>
        )}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Request history
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Last {logs.length} saved calls
            </span>
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              Loading...
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Cpu className="w-6 h-6 mx-auto mb-2" />
              No Model Router requests logged yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                >
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {l.provider}
                    </span>
                    <span className="text-[var(--text-muted)]">
                      ({l.model})
                    </span>
                    {l.fallbackUsed && (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px]">
                        Fallback
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-[10px]">
                      {l.status}
                    </span>
                  </div>
                  <div className="font-mono text-[var(--text-muted)]">
                    {l.tokensUsed} tok · {l.latencyMs}ms · ${l.costUsd} ·{" "}
                    {formatRelativeTime(l.createdAt)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
