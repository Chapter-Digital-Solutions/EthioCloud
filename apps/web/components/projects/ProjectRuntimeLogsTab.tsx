"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";
import { RefreshCw, Terminal, Search, Radio } from "lucide-react";
import { api } from "../../lib/api";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";
const WS_URL =
  process.env.NEXT_PUBLIC_WS_URL || API_URL.replace(/\/api\/v1\/?$/, "");

interface RuntimeLogsResponse {
  containerId: string | null;
  status: string;
  lines: string[];
  fetchedAt: string;
}

export function ProjectRuntimeLogsTab({ projectId }: { projectId: string }) {
  const [lines, setLines] = useState<string[]>([]);
  const [containerId, setContainerId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [streaming, setStreaming] = useState(true);
  const [wsConnected, setWsConnected] = useState(false);
  const [search, setSearch] = useState("");
  const [level, setLevel] = useState<"all" | "error">("all");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const fetchSnapshot = useCallback(async () => {
    try {
      const res = await api.get<RuntimeLogsResponse>(
        `/projects/${projectId}/runtime-logs?tail=150`,
      );
      setContainerId(res.data?.containerId || null);
      setLines(Array.isArray(res.data?.lines) ? res.data.lines : []);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    fetchSnapshot();
  }, [fetchSnapshot]);

  // Attach live docker logs -f stream over WebSocket
  useEffect(() => {
    if (!streaming) {
      setWsConnected(false);
      return;
    }

    const socket = io(`${WS_URL}/deployments`, {
      withCredentials: true,
    });

    socket.on("connect", () => {
      setWsConnected(true);
      socket.emit("join:runtime", { projectId });
    });

    socket.on("runtime:status", (payload: { streaming: boolean; containerId?: string }) => {
      if (payload.containerId) setContainerId(payload.containerId);
      setWsConnected(Boolean(payload.streaming));
    });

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

    return () => {
      socket.emit("leave:runtime");
      socket.disconnect();
      setWsConnected(false);
    };
  }, [projectId, streaming]);

  useEffect(() => {
    if (streaming) {
      bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [lines.length, streaming]);

  const filtered = lines.filter((line) => {
    if (level === "error" && !/error|exception|fatal|500|warn/i.test(line)) {
      return false;
    }
    if (search.trim() && !line.toLowerCase().includes(search.toLowerCase())) {
      return false;
    }
    return true;
  });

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
              className="h-8 pl-8 pr-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-mono text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
            />
          </div>
          <button
            type="button"
            onClick={() => setLevel((l) => (l === "all" ? "error" : "all"))}
            className={`h-8 px-2.5 rounded border text-xs font-medium cursor-pointer ${
              level === "error"
                ? "border-rose-500/40 bg-rose-500/10 text-rose-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            Errors only
          </button>
          <button
            type="button"
            onClick={() => setStreaming((v) => !v)}
            className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
              streaming
                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            <Radio className={`w-3 h-3 ${wsConnected ? "animate-pulse" : ""}`} />
            <span>{streaming ? (wsConnected ? "Streaming" : "Connecting") : "Paused"}</span>
          </button>
          <button
            type="button"
            onClick={fetchSnapshot}
            title="Reload snapshot"
            className="semay-btn-secondary h-8 px-2.5 rounded text-xs inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="rounded-md border border-[var(--border-hairline)] bg-[#0A0C10] overflow-hidden">
        <div className="px-4 py-2 border-b border-white/10 flex items-center justify-between text-[11px] font-mono text-zinc-400">
          <span className="inline-flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-[#0EA5E9]" />
            docker logs -f --timestamps {containerId ? containerId.slice(0, 12) : ""}
          </span>
          <span>{filtered.length} lines</span>
        </div>
        <div className="p-4 max-h-[440px] overflow-y-auto font-mono text-[11px] leading-5 text-zinc-200 space-y-0.5">
          {loading ? (
            <p className="text-zinc-500">Connecting to container log stream...</p>
          ) : !containerId ? (
            <p className="text-zinc-500">
              No active container attached to this project. Deploy or start the project to stream runtime logs.
            </p>
          ) : filtered.length === 0 ? (
            <p className="text-zinc-500">No log lines match the current filter.</p>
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
