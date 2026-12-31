"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { RefreshCw, Terminal, Search, Radio, Download, Eraser } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { downloadTextFile } from "../dashboard/shared";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/v1";
const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL ||
  (API_URL.startsWith("http")
    ? API_URL.replace(/\/api\/v1\/?$/, "")
    : typeof window !== "undefined"
      ? window.location.origin
      : "");

interface RuntimeLogsResponse {
  containerId: string | null;
  status: string;
  lines: string[];
  unavailable?: boolean;
  fetchedAt: string;
}

export function ProjectRuntimeLogsTab({
  projectId,
  canMutate = true,
}: {
  projectId: string;
  canMutate?: boolean;
}) {
  const [lines, setLines] = useState<string[]>([]);
  const [containerId, setContainerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<"all" | "error">("all");
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [wsError, setWsError] = useState(false);
  const [tail, setTail] = useState(150);
  const [snapshotReady, setSnapshotReady] = useState(false);
  const [snapshotUnavailable, setSnapshotUnavailable] = useState(false);
  const [streamReason, setStreamReason] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const fetchSnapshot = useCallback(async () => {
    if (!canMutate) {
      setLoading(false);
      return;
    }
    setRefreshing(true);
    try {
      const res = await api.get<RuntimeLogsResponse>(
        `/projects/${projectId}/runtime-logs?tail=${tail}`,
      );
      setContainerId(res.data?.containerId || null);
      setLines(Array.isArray(res.data?.lines) ? res.data.lines : []);
      setSnapshotUnavailable(Boolean(res.data?.unavailable));
      setError("");
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not load runtime logs."));
    } finally {
      setLoading(false);
      setRefreshing(false);
      setSnapshotReady(true);
    }
  }, [projectId, tail, canMutate]);

  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  // Attach live docker logs -f stream over WebSocket
  useEffect(() => {
    // Stream only after the snapshot lands, with tail=0, so the socket
    // does not replay (and duplicate) lines already in the snapshot.
    if (!streaming || !canMutate || !snapshotReady) {
      setWsConnected(false);
      return;
    }

    const socket = io(`${WS_URL}/deployments`, {
      withCredentials: true,
    });

    socket.on("connect", () => {
      setWsError(false);
      setStreamReason("");
      socket.emit("join:runtime", { projectId, tail: 0 });
    });

    socket.on(
      "runtime:status",
      (payload: { streaming: boolean; containerId?: string; reason?: string }) => {
        if (payload.containerId) setContainerId(payload.containerId);
        setWsConnected(Boolean(payload.streaming));
        setStreamReason(payload.streaming ? "" : payload.reason || "");
      },
    );

    socket.on("runtime:log", (payload: { projectId: string; line: string }) => {
      if (payload?.projectId !== projectId || !payload.line) return;
      setLines((prev) => {
        const next = [...prev, payload.line];
        return next.length > 500 ? next.slice(next.length - 500) : next;
      });
    });

    socket.on("disconnect", () => {
      setWsConnected(false);
    });

    socket.on("connect_error", () => {
      setWsConnected(false);
      setWsError(true);
    });

    return () => {
      socket.emit("leave:runtime");
      socket.disconnect();
      setWsConnected(false);
    };
  }, [projectId, streaming, canMutate, snapshotReady]);

  useEffect(() => {
    if (streaming && autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [lines.length, streaming, autoScroll]);

  const filtered = lines.filter((line) => {
    if (level === "error" && !/error|exception|fatal|500|warn/i.test(line)) {
      return false;
    }
    if (search.trim() && !line.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

  if (!canMutate) {
    return (
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-2">
        <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
          Runtime Logs &amp; Observability
        </h3>
        <p className="text-xs text-[var(--text-muted)]">
          Runtime logs are available to owners and developers only, because
          application output can contain secrets. Viewers can still read
          build logs in the Deployments tab.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Runtime Logs &amp; Observability
          </h3>
          <p className="text-xs text-[var(--text-muted)]">
            Live <code className="font-mono">docker logs -f</code> WebSocket stream (
            {containerId ? containerId.slice(0, 12) : "no active container"}).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter logs..."
              aria-label="Filter log lines"
              className="min-h-10 pl-8 pr-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
            />
          </div>
          <button
            type="button"
            onClick={() => setLevel((l) => (l === "all" ? "error" : "all"))}
            aria-pressed={level === "error"}
            className={`min-h-10 px-3 rounded border text-xs font-medium cursor-pointer ${
              level === "error"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            Errors only
          </button>
          <button
            type="button"
            onClick={() => {
              if (streaming) {
                setStreaming(false);
              } else {
                // Resume: reload the snapshot first so lines logged
                // while paused are not silently missing.
                setSnapshotReady(false);
                setStreaming(true);
                void fetchSnapshot();
              }
            }}
            aria-pressed={streaming}
            className={`min-h-10 px-3 rounded border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              streaming
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            <Radio className={`w-3 h-3 ${wsConnected ? "animate-pulse" : ""}`} />
            <span>
              {streaming
                ? wsConnected
                  ? "Streaming"
                  : streamReason
                    ? "Stream ended"
                    : wsError
                      ? "Stream offline"
                      : "Connecting"
                : "Paused"}
            </span>
          </button>
          <label className="sr-only" htmlFor="log-tail">Snapshot lines</label>
          <select
            id="log-tail"
            value={tail}
            onChange={(e) => setTail(Number(e.target.value))}
            className="min-h-10 px-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--text-primary)] cursor-pointer"
            title="Lines in the initial snapshot"
          >
            <option value={150}>150 lines</option>
            <option value={500}>500 lines</option>
            <option value={1000}>1000 lines</option>
          </select>
          <button
            type="button"
            onClick={() => setAutoScroll((v) => !v)}
            aria-pressed={autoScroll}
            className={`min-h-10 px-3 rounded border text-xs font-medium cursor-pointer ${
              autoScroll
                ? "border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            Auto-scroll
          </button>
          <button
            type="button"
            onClick={() => downloadTextFile(`runtime-logs-${projectId.slice(0, 8)}.log`, filtered.join("\n"))}
            disabled={filtered.length === 0}
            title="Download visible log lines"
            aria-label="Download visible log lines"
            className="semay-btn-secondary min-h-10 min-w-10 px-2.5 rounded text-xs inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setLines([])}
            disabled={lines.length === 0}
            title="Clear the local view (does not delete container logs)"
            aria-label="Clear local log view"
            className="semay-btn-secondary min-h-10 min-w-10 px-2.5 rounded text-xs inline-flex items-center justify-center cursor-pointer disabled:opacity-50"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void fetchSnapshot()}
            disabled={refreshing}
            title="Reload snapshot"
            aria-label="Reload log snapshot"
            className="semay-btn-secondary min-h-10 min-w-10 px-2.5 rounded text-xs inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
          <span>{error}</span>
          <button type="button" onClick={() => void fetchSnapshot()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
        </div>
      )}
      {streaming && wsError && (
        <p role="alert" className="text-xs text-amber-400">
          Live stream could not connect — showing the last snapshot. Use refresh, or pause and resume streaming to reconnect.
        </p>
      )}
      {streaming && streamReason && (
        <p role="alert" className="text-xs text-amber-400">
          {streamReason}
        </p>
      )}
      {snapshotUnavailable && lines.length === 0 && !loading && (
        <p className="text-xs text-amber-400">
          A container is recorded for this project but returned no log
          lines — the app may have logged nothing yet, or the container is
          no longer reachable. Refresh, or redeploy if the app should be
          running.
        </p>
      )}

      <div className="rounded-md border border-[var(--border-hairline)] bg-[#0A0C10] overflow-hidden">
        <div className="px-4 py-2 border-b border-white/10 flex items-center justify-between text-xs font-mono text-zinc-400">
          <span className="inline-flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-[#10B981]" />
            docker logs -f --timestamps {containerId ? containerId.slice(0, 12) : ""}
          </span>
          <span>{filtered.length} lines</span>
        </div>
        <div className="p-4 max-h-[440px] overflow-y-auto font-mono text-xs leading-5 text-zinc-200 space-y-0.5">
          {loading ? (
            <p className="text-zinc-500">Connecting to container log stream...</p>
          ) : !containerId ? (
            <p className="text-zinc-500">
              No active container attached to this project. Deploy or start the project to stream runtime logs.
            </p>
          ) : filtered.length === 0 ? (
            <p className="text-zinc-500">
              {lines.length === 0
                ? "No runtime log lines yet. New output from the container will appear here while streaming."
                : "No log lines match the current filter."}
            </p>
          ) : (
            filtered.map((line, idx) => (
              <div
                key={idx}
                className={
                  /error|exception|fatal|500/i.test(line)
                    ? "text-rose-400 whitespace-pre-wrap break-all"
                    : "whitespace-pre-wrap break-all"
                }
              >
                {line}
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </div>
    </div>
  );
}
