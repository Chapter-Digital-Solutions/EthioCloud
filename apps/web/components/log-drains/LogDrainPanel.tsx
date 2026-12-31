"use client";

import { useCallback, useEffect, useState } from "react";
import { Send, Trash2, Webhook } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";

interface LogDrainState {
  configured: boolean;
  url?: string;
  enabled?: boolean;
  lastDeliveryAt?: string | null;
  lastDeliveryStatus?: string | null;
  deliveryMode?: string;
  secret?: string;
  secretNote?: string;
}

/**
 * Per-project log drain webhook: HMAC-signed deliveries of runtime log
 * lines (secret-redacted server-side before they leave Semay).
 * Honest scope: manual flush + test-send today; continuous streaming
 * needs a scheduler that is not wired yet, and the panel says so.
 */
export function LogDrainPanel({
  projectId,
  canMutate,
}: {
  projectId: string;
  canMutate: boolean;
}) {
  const [drain, setDrain] = useState<LogDrainState | null>(null);
  const [url, setUrl] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");
  const [shownSecret, setShownSecret] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<LogDrainState>(
        `/projects/${projectId}/log-drain`,
      );
      setDrain(res.data);
      setError("");
    } catch (err) {
      setError(
        getApiErrorMessage(
          err,
          "Could not load the log drain for this project.",
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (kind: string, fn: () => Promise<string>) => {
    setBusy(kind);
    setError("");
    setMsg("");
    try {
      setMsg(await fn());
    } catch (err) {
      setError(getApiErrorMessage(err, "Log drain action failed."));
    } finally {
      setBusy("");
    }
  };

  const save = () =>
    act("save", async () => {
      const res = await api.put<LogDrainState>(
        `/projects/${projectId}/log-drain`,
        {
          url: url.trim(),
          enabled: true,
        },
      );
      setDrain(res.data);
      setUrl("");
      if (res.data.secret) setShownSecret(res.data.secret);
      return res.data.secret
        ? "Log drain saved. Copy the signing secret below — it is shown once."
        : "Log drain updated.";
    });

  const test = () =>
    act("test", async () => {
      const res = await api.post(`/projects/${projectId}/log-drain/test`);
      setDrain(res.data.drain);
      return res.data.ok
        ? `Test delivery accepted by your receiver (HTTP ${res.data.status}).`
        : `Test delivery failed: ${res.data.error || `receiver returned HTTP ${res.data.status}`}.`;
    });

  const deliver = () =>
    act("deliver", async () => {
      const res = await api.post(`/projects/${projectId}/log-drain/deliver`);
      setDrain(res.data.drain);
      if (res.data.skipped) return res.data.skipped;
      return res.data.ok
        ? `Sent ${res.data.linesSent} log line(s) to your receiver (HTTP ${res.data.status}).`
        : `Delivery failed: ${res.data.error || `receiver returned HTTP ${res.data.status}`}.`;
    });

  const remove = () => {
    if (
      !window.confirm(
        "Remove this log drain? Semay will stop sending log lines to that URL.",
      )
    )
      return;
    void act("delete", async () => {
      await api.delete(`/projects/${projectId}/log-drain`);
      setDrain({ configured: false });
      setShownSecret("");
      return "Log drain removed.";
    });
  };

  return (
    <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
      <div className="flex items-center gap-2">
        <Webhook className="w-4 h-4 text-[#10B981]" />
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          Log drain webhook
        </h3>
      </div>
      <p className="text-xs text-[var(--text-muted)]">
        Send this project&apos;s runtime log lines to your own HTTPS endpoint.
        Deliveries are signed with HMAC-SHA256 over{" "}
        <code className="font-mono">
          &quot;&lt;timestamp&gt;.&lt;body&gt;&quot;
        </code>{" "}
        (<code className="font-mono">X-Semay-Signature</code> header) and log
        lines are secret-redacted before they leave Semay. Private/internal URLs
        are rejected. Continuous streaming is not wired yet — use &quot;Send
        recent logs now&quot; to flush the latest lines.
      </p>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400"
        >
          {error}
        </div>
      )}
      {msg && (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          {msg}
        </div>
      )}
      {shownSecret && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 space-y-1">
          <p className="font-semibold">
            Signing secret (shown once — store it now):
          </p>
          <code className="font-mono break-all">{shownSecret}</code>
        </div>
      )}

      {loading ? (
        <div
          className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse"
          aria-label="Loading log drain"
        />
      ) : drain?.configured ? (
        <div className="space-y-2 text-xs">
          <p className="text-[var(--text-primary)]">
            Sending to <span className="font-mono">{drain.url}</span>
            {drain.enabled ? "" : " (disabled)"}
          </p>
          <p className="text-[var(--text-muted)]">
            {drain.lastDeliveryAt
              ? `Last delivery ${new Date(drain.lastDeliveryAt).toLocaleString()}: ${drain.lastDeliveryStatus || "unknown"}`
              : "No delivery attempted yet — run a test send."}
          </p>
          {canMutate ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void test()}
                className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {busy === "test" ? "Sending…" : "Test send"}
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={() => void deliver()}
                className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {busy === "deliver" ? "Sending…" : "Send recent logs now"}
              </button>
              <button
                type="button"
                disabled={Boolean(busy)}
                onClick={remove}
                className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md border border-rose-500/35 text-rose-400 text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove
              </button>
            </div>
          ) : (
            <p className="text-[var(--text-muted)]">
              Read-only viewer: changing or testing the drain needs an Owner or
              Developer.
            </p>
          )}
        </div>
      ) : canMutate ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://logs.example.com/semay"
            aria-label="Log drain HTTPS URL"
            spellCheck={false}
            className="min-h-10 flex-1 min-w-[240px] px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
          />
          <button
            type="button"
            disabled={Boolean(busy) || !url.trim()}
            onClick={() => void save()}
            className="inline-flex items-center min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            {busy === "save" ? "Saving…" : "Save drain"}
          </button>
        </div>
      ) : (
        <p className="text-xs text-[var(--text-muted)]">
          No log drain configured. An Owner or Developer can add one.
        </p>
      )}
      {drain?.configured && canMutate && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="Replace with a new https:// URL"
            aria-label="Replacement log drain HTTPS URL"
            spellCheck={false}
            className="min-h-10 flex-1 min-w-[240px] px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
          />
          <button
            type="button"
            disabled={Boolean(busy) || !url.trim()}
            onClick={() => void save()}
            className="inline-flex items-center min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            Update URL
          </button>
        </div>
      )}
    </section>
  );
}
