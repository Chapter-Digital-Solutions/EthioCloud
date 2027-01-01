"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Cpu, RefreshCw, Zap } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../../lib/site";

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
  const [quota, setQuota] = useState<{
    plan: string;
    limitPerHour: number;
    usedLastHour: number;
    promptMaxChars: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [providerFilter, setProviderFilter] = useState("ALL");
  const [enabled, setEnabled] = useState(true);
  const [disclosure, setDisclosure] = useState("");
  const [logSearch, setLogSearch] = useState("");

  const load = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    try {
      const res = await api.get("/platform/model-router");
      setLogs(res.data?.logs || []);
      setProviders(res.data?.providers || []);
      setRouting(res.data?.routing || { primary: null, fallback: null });
      setQuota(res.data?.quota || null);
      setEnabled(res.data?.enabled !== false);
      setDisclosure(res.data?.disclosure || "");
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
      await load(false);
    } catch (err: unknown) {
      setReply(null);
      setError(
        getApiErrorMessage(err, "The AI request failed. Check the error and try again."),
      );
      await load(false);
    } finally {
      setBusy(null);
    }
  };

  const labelOf = (id: string | null) =>
    providers.find((p) => p.id === id)?.label || id || "none";

  const noneReady = !loading && providers.every((p) => !p.configured);
  const visibleLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter(
      (l) =>
        (providerFilter === "ALL" || l.provider === providerFilter) &&
        (!q ||
          `${l.provider} ${l.model} ${l.status}`.toLowerCase().includes(q)),
    );
  }, [logs, providerFilter, logSearch]);
  const exportLogsCsv = () => {
    const esc = (v: string | number | boolean) =>
      `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      ["created_at", "provider", "model", "fallback_used", "tokens", "latency_ms", "estimated_cost_usd", "status"].join(","),
      ...visibleLogs.map((l) =>
        [l.createdAt, l.provider, l.model, l.fallbackUsed, l.tokensUsed, l.latencyMs, l.costUsd, l.status]
          .map(esc)
          .join(","),
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "semay-model-router-history.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <ConsoleShell breadcrumb="AI model router">
      <PageContainer>
        <PageHeader
          title="AI model router"
          description="One place to call AI models from your app. Semay tries your main model first and switches to your backup if it fails. First step: send a test prompt below. Each call is saved with its size, time and estimated cost in USD (not charged in Birr)."
          action={
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-10 disabled:opacity-50 cursor-pointer px-3 rounded-md semay-btn-secondary text-xs font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          }
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}
        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">Read-only viewer: provider status and history are visible, but sending prompts needs an Owner or Developer.</p>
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
                    className={`px-2 py-0.5 rounded text-xs font-semibold ${
                      p.configured
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-amber-500/15 text-amber-400"
                    }`}
                  >
                    {p.configured ? "Ready" : "Not enabled"}
                  </span>
                </div>
                <p className="text-xs font-mono text-[var(--text-muted)]">
                  {p.id} · {p.model}
                </p>
                <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  {role && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-400 font-semibold">
                      {role}
                    </span>
                  )}
                  {!p.configured && <span>Not enabled on this Semay instance</span>}
                </div>
              </div>
            );
          })}
        </section>

        {(noneReady || !enabled) && (
          <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
            The AI model router is not turned on for this Semay server yet. If you
            need it, contact support at{" "}
            <a href={SUPPORT_MAILTO} className="underline font-semibold">
              {SUPPORT_EMAIL}
            </a>
            .
          </div>
        )}

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)]">
          <strong className="text-[var(--text-secondary)]">Privacy:</strong>{" "}
          {disclosure ||
            "Prompts you send here leave Semay and are processed by Google (Gemini), Anthropic (Claude), or OpenAI on servers outside Ethiopia. Do not paste secrets, passwords, API keys, or personal data into prompts."}
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Try it: send a prompt
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Route: {labelOf(routing.primary)} → {labelOf(routing.fallback)}
              {quota
                ? ` · ${quota.usedLastHour}/${quota.limitPerHour} calls this hour (${quota.plan} plan) · prompt max ${quota.promptMaxChars} characters`
                : ""}
            </p>
          </div>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            maxLength={quota?.promptMaxChars || 4000}
            aria-label="Test prompt"
            disabled={!canMutate}
            placeholder="Ask the AI something..."
            className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] resize-y"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy !== null || !routing.primary || !canMutate || !enabled}
              onClick={() => void send("primary")}
              className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{busy === "primary" ? "Waiting for the AI..." : "Send Request"}</span>
            </button>
            <button
              type="button"
              disabled={busy !== null || !routing.fallback || !canMutate}
              onClick={() => void send("failover")}
              className="min-h-10 px-3.5 rounded-md semay-btn-secondary text-xs font-medium disabled:opacity-50"
              title="Marks the main model as failed, so the router must use the backup model."
            >
              {busy === "failover" ? "Testing failover..." : "Test Failover"}
            </button>
            <span className="text-xs text-[var(--text-muted)]">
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
                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-xs font-semibold">
                  Fallback
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed">
              {reply.text}
            </p>
            <p className="font-mono text-xs text-[var(--text-muted)]">
              {reply.tokensUsed} tok · {reply.latencyMs}ms · est. ${reply.costUsd}
            </p>
          </section>
        )}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Past AI requests
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              {visibleLogs.length} of last {logs.length} saved calls · $ is the
              estimated provider USD cost, not an ETB charge to your workspace
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
            <input
              type="search"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search history by provider, model or status…"
              aria-label="Search request history"
              className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
            />
            <select
              value={providerFilter}
              onChange={(e) => setProviderFilter(e.target.value)}
              aria-label="Filter by provider"
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">All providers</option>
              {providers.map((pr) => (
                <option key={pr.id} value={pr.id}>{pr.label}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={exportLogsCsv}
              disabled={visibleLogs.length === 0}
              className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              Export CSV
            </button>
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-[var(--text-muted)]">
              Loading...
            </div>
          ) : visibleLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Cpu className="w-6 h-6 mx-auto mb-2" />
              {error && logs.length === 0
                ? "Past AI requests unavailable — this does not mean no calls were made. Use Retry above."
                : logs.length > 0
                  ? "No calls match the current search or filter."
                  : "No AI requests yet. Send a test prompt above to see your first result here."}
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {visibleLogs.map((l) => (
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
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-400 text-xs">
                        Fallback
                      </span>
                    )}
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 text-xs">
                      {l.status}
                    </span>
                  </div>
                  <div className="font-mono text-[var(--text-muted)]">
                    {l.tokensUsed} tok · {l.latencyMs}ms · est. ${l.costUsd} ·{" "}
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
