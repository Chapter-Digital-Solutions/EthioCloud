"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Bot,
  Wrench,
  FileText,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  Send,
  Trash2,
  Database,
  Wallet,
  FolderGit2,
  Rocket,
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

interface Source { label: string; href: string; detail?: string }
interface ChatAction { type: "link" | "diagnose"; label: string; href?: string; deploymentId?: string }
interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  kind?: string;
  note?: string;
  provider?: string;
  fallbackUsed?: boolean;
  sources?: Source[];
  actions?: ChatAction[];
  createdAt?: string;
}

const PROVIDER_LABELS: Record<string, string> = {
  "google-gemini": "Google Gemini",
  groq: "Groq",
  openrouter: "OpenRouter",
  "cloudflare-workers-ai": "Cloudflare Workers AI",
  "anthropic-claude": "Anthropic Claude",
  openai: "OpenAI",
};

/** Markdown-safe rendering: **bold** and `code` only, everything else is
 * plain React text — no HTML injection surface. */
function renderRich(text: string): ReactNode[] {
  return text.split("\n").map((line, li) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
    return (
      <span key={li} className="block">
        {parts.map((part, pi) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return <strong key={pi} className="text-[var(--text-primary)]">{part.slice(2, -2)}</strong>;
          }
          if (part.startsWith("`") && part.endsWith("`")) {
            return (
              <code key={pi} className="rounded bg-[var(--bg-canvas)] px-1 py-0.5 font-mono text-[11px]">
                {part.slice(1, -1)}
              </code>
            );
          }
          return <span key={pi}>{part}</span>;
        })}
        {line === "" ? "\u00a0" : null}
      </span>
    );
  });
}

export default function SemayCopilotPage() {
  const { canMutate } = useOrgRole();
  const [failed, setFailed] = useState<FailedDeploy[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [logsId, setLogsId] = useState<string | null>(null);
  const [logs, setLogs] = useState("");
  const [logsLoading, setLogsLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const threadRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError("");
      const [res, hist] = await Promise.all([
        api.get("/platform/copilot"),
        api.get("/platform/copilot/history").catch(() => null),
      ]);
      setFailed(res.data?.failedDeployments || []);
      if (hist?.data?.messages) setMessages(hist.data.messages);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load failed deployments."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const el = threadRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const send = useCallback(
    async (text: string, action?: { type: "diagnose"; deploymentId: string }) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;
      setSending(true);
      setChatError("");
      setInput("");
      const optimistic: ChatMessage = {
        id: `local-${Date.now()}`,
        role: "user",
        content: trimmed,
      };
      setMessages((prev) => [...prev, optimistic]);
      try {
        const res = await api.post("/platform/copilot/chat", {
          message: trimmed,
          ...(action ? { action: "diagnose", deploymentId: action.deploymentId } : {}),
        });
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: "assistant",
            content: res.data?.text || "",
            kind: res.data?.kind,
            note: res.data?.note,
            provider: res.data?.provider,
            fallbackUsed: res.data?.fallbackUsed,
            sources: res.data?.sources || [],
            actions: res.data?.actions || [],
          },
        ]);
      } catch (err: unknown) {
        setChatError(getApiErrorMessage(err, "Copilot could not answer. Please try again."));
        setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
        setInput(trimmed);
      } finally {
        setSending(false);
        inputRef.current?.focus();
      }
    },
    [sending],
  );

  const clearHistory = async () => {
    if (!window.confirm("Delete your Copilot chat history?")) return;
    try {
      await api.delete("/platform/copilot/history");
      setMessages([]);
    } catch (err: unknown) {
      setChatError(getApiErrorMessage(err, "Could not clear history."));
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
      setLogs(String(text).split("\n").slice(-60).join("\n"));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load deployment logs."));
    } finally {
      setLogsLoading(false);
    }
  };

  const visibleFailed = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = failed.filter(
      (d) =>
        !q ||
        `${d.project?.name || ""} ${d.branch || ""} ${d.failureReason || ""}`
          .toLowerCase()
          .includes(q),
    );
    return [...rows].sort((a, b) =>
      sort === "oldest"
        ? +new Date(a.createdAt) - +new Date(b.createdAt)
        : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [failed, search, sort]);

  const suggestions = [
    { icon: Wallet, label: "How much will I pay this month?" },
    { icon: Wrench, label: "Why did my deploy fail?" },
    { icon: Database, label: "How do I connect my database?" },
    { icon: FolderGit2, label: "What projects do I have?" },
    { icon: Rocket, label: "How do I deploy frontend and backend?" },
  ];

  const kindLabel = (m: ChatMessage) => {
    const base =
      m.kind === "ai"
        ? "AI answer, grounded in your data"
        : m.kind === "heuristic"
          ? "Rule-based analysis"
          : m.kind === "diagnosis"
            ? "Deploy Doctor"
            : "From your workspace data";
    const provider =
      m.provider && PROVIDER_LABELS[m.provider]
        ? ` · ${PROVIDER_LABELS[m.provider]}${m.fallbackUsed ? " (fallback)" : ""}`
        : "";
    return `${base}${provider}`;
  };

  return (
    <ConsoleShell breadcrumb="Semay Copilot">
      <PageContainer>
        <PageHeader
          title={"Semay Copilot"}
          description={"Ask questions about your projects, deployments and Birr bill in plain words — answers come from your own data. First step: type a question below, for example why a deploy failed."}
          action={
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md disabled:opacity-50 cursor-pointer border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>{loading ? "Refreshing…" : "Refresh"}</span>
            </button>
          }
        />

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-xs text-[var(--text-muted)] leading-relaxed">
          <strong className="text-[var(--text-secondary)]">What leaves Semay:</strong>{" "}
          factual answers (billing, projects, database steps) are computed from
          your workspace data inside Semay — nothing leaves. Only open-ended
          questions and AI diagnosis send your message, a secret-redacted
          summary of your workspace (project names/status, plan, Spend Guard,
          recent deployment statuses; build-log tail for diagnosis), and recent
          chat turns to an AI provider using Semay&apos;s API key, under quota
          and a daily cap. Copilot tries free tiers first — Google Gemini,
          Groq, OpenRouter, Cloudflare Workers AI — then Anthropic Claude
          and OpenAI if the earlier providers are unavailable. So Google,
          Groq, OpenRouter (whose free models run on other companies&apos;
          servers), Cloudflare, Anthropic, or OpenAI may process that data
          on servers outside Ethiopia, under their own terms; free tiers
          can have weaker data protections (for example, Gemini&apos;s free
          tier may use content to improve Google products). Each answer is
          labelled with the provider that actually answered. Secrets and
          connection strings are never included.
          Copilot never changes anything itself — suggested actions are links
          you confirm. {"History: latest 100 messages, max 90 days, visible only to you."}
          {canMutate ? "" : " Read-only viewers can chat, but cannot run Deploy Doctor diagnosis or see build logs."}
        </div>

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}

        {/* Chat */}
        <section
          aria-label="Copilot chat"
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden"
        >
          <div className="flex flex-wrap gap-2 px-4 pt-4">
            {suggestions.map(({ icon: Icon, label }) => (
              <button
                key={label}
                type="button"
                disabled={sending}
                onClick={() => void send(label)}
                className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-full border border-[#10B981]/35 bg-[#10B981]/10 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
              >
                <Icon className="w-3.5 h-3.5 text-[#10B981]" />
                <span>{label}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => void clearHistory()}
              disabled={sending || messages.length === 0}
              className="ml-auto inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-muted)] hover:text-rose-400 disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{"Clear history"}</span>
            </button>
          </div>

          <div
            ref={threadRef}
            aria-live="polite"
            className="max-h-[480px] min-h-[220px] overflow-y-auto px-4 py-4 space-y-4"
          >
            {messages.length === 0 && !sending ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                <Bot className="w-7 h-7 mx-auto mb-2 text-[#10B981]" />
                <p className="max-w-md mx-auto leading-relaxed">{"Ask me about your bill, a failed deployment, your database, or your projects. I only use your workspace data — I never invent numbers."}</p>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[75%] rounded-lg px-4 py-3 text-[13px] leading-relaxed ${
                      m.role === "user"
                        ? "bg-[#10B981]/15 border border-[#10B981]/30 text-[var(--text-primary)]"
                        : "bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {m.role === "assistant" && (
                      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                        <Bot className="w-3.5 h-3.5 text-[#10B981]" />
                        <span>{kindLabel(m)}</span>
                      </p>
                    )}
                    <div>{renderRich(m.content)}</div>
                    {m.role === "assistant" && m.note && (
                      <p className="mt-2 text-[11px] text-[var(--text-muted)]">{m.note}</p>
                    )}
                    {m.sources && m.sources.length > 0 && (
                      <p className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                        <span>{"Sources"}:</span>
                        {m.sources.map((s) => (
                          <Link
                            key={`${s.href}-${s.label}`}
                            href={s.href}
                            className="rounded-full border border-[var(--border-hairline)] px-2 py-0.5 hover:text-[#10B981] hover:border-[#10B981]/40"
                          >
                            {s.label}
                            {s.detail ? ` · ${s.detail}` : ""}
                          </Link>
                        ))}
                      </p>
                    )}
                    {m.actions && m.actions.length > 0 && (
                      <p className="mt-2 flex flex-wrap gap-2">
                        {m.actions.map((a) =>
                          a.type === "diagnose" && a.deploymentId ? (
                            <button
                              key={a.label}
                              type="button"
                              disabled={sending || !canMutate}
                              onClick={() =>
                                void send(a.label, { type: "diagnose", deploymentId: a.deploymentId! })
                              }
                              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
                            >
                              <Wrench className="w-3.5 h-3.5" />
                              <span>{a.label}</span>
                            </button>
                          ) : a.href ? (
                            <Link
                              key={a.label}
                              href={a.href}
                              className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold"
                            >
                              {a.label}
                            </Link>
                          ) : null,
                        )}
                      </p>
                    )}
                  </div>
                </div>
              ))
            )}
            {sending && (
              <p className="flex items-center gap-2 text-xs text-[var(--text-muted)]" role="status">
                <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#10B981]" />
                <span>{"Checking your workspace…"}</span>
              </p>
            )}
          </div>

          {chatError && (
            <div role="alert" className="mx-4 mb-3 rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {chatError}
            </div>
          )}

          <form
            className="border-t border-[var(--border-hairline)] px-4 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <div className="flex items-end gap-2">
              <label htmlFor="copilot-input" className="sr-only">
                {"Ask Copilot… e.g. How much will I pay this month?"}
              </label>
              <textarea
                id="copilot-input"
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value.slice(0, 2000))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={"Ask Copilot… e.g. How much will I pay this month?"}
                className="flex-1 resize-none rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2.5 text-[13px] text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]/60"
              />
              <button
                type="submit"
                disabled={sending || !input.trim()}
                className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{"Send"}</span>
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
              {input.length}/2000 · Enter to send, Shift+Enter for a new line
            </p>
          </form>
        </section>

        {/* Deploy Doctor: failed deployments */}
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Wrench className="w-4 h-4 text-[#10B981]" />
            <span>Deploy Doctor — failed deployments</span>
          </h2>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search failed deployments by project, branch or reason…"
            aria-label="Search failed deployments"
            className="h-9 min-w-[220px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort failed deployments"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <span className="text-xs text-[var(--text-muted)]">
            {loading
              ? "Loading failed deployments..."
              : `${visibleFailed.length} of ${failed.length} failed deployment(s)`}
          </span>
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <p className="p-10 text-center text-xs text-[var(--text-muted)]">Loading...</p>
          ) : visibleFailed.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Bot className="w-6 h-6 mx-auto mb-2" />
              <p>
                {error && failed.length === 0
                  ? "Failed deployments unavailable — this does not mean none failed. Use Retry above."
                  : failed.length > 0
                    ? "No failed deployments match your search."
                    : "No failed deployments found in your workspace."}
              </p>
              <Link href="/deployments" className="inline-flex items-center min-h-10 px-4 mt-3 rounded-md semay-btn-secondary text-xs font-semibold">
                View deployments
              </Link>
            </div>
          ) : (
            visibleFailed.map((d) => (
              <div key={d.id} className="px-5 py-4 space-y-3 text-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-semibold text-[var(--text-primary)]">
                      {d.project?.name}{" "}
                      <span className="font-mono text-xs font-normal text-[var(--text-muted)]">
                        {d.project?.framework}
                      </span>
                    </p>
                    <p className="text-rose-400 flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>
                        {d.failureReason || "Deployment failed"}
                        {d.branch ? ` · ${d.branch}` : ""} · {formatRelativeTime(d.createdAt)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleToggleLogs(d.id)}
                      className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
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
                      disabled={sending || busyId === d.id || !canMutate}
                      title={canMutate ? undefined : "Read-only viewers cannot run a diagnosis"}
                      onClick={() => {
                        setBusyId(d.id);
                        void send(`Diagnose the failed deployment of ${d.project?.name}`, {
                          type: "diagnose",
                          deploymentId: d.id,
                        }).finally(() => setBusyId(null));
                      }}
                      className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <Wrench className={`w-3.5 h-3.5 ${busyId === d.id ? "animate-spin" : ""}`} />
                      <span>{busyId === d.id ? "Analyzing..." : "Diagnose in chat"}</span>
                    </button>
                  </div>
                </div>

                {logsId === d.id && (
                  <pre className="rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 max-h-72 overflow-auto font-mono text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
                    {logsLoading ? "Loading build logs..." : logs || "No build logs recorded for this deployment."}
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
