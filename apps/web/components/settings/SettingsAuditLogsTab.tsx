"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileText, Search } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface AuditLogEvent {
  id: string;
  category: string;
  action: string;
  title: string;
  subtitle: string;
  actorEmail: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdAt: string;
}

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "auth", label: "Sign-in & 2FA" },
  { id: "team", label: "Team & workspace" },
  { id: "api_key", label: "API keys" },
  { id: "deploy", label: "Deploys" },
  { id: "domain", label: "Domains" },
  { id: "database", label: "Databases" },
  { id: "storage", label: "Storage" },
  { id: "billing", label: "Billing" },
  { id: "project", label: "Projects" },
  { id: "security", label: "Security" },
] as const;

export function SettingsAuditLogsTab() {
  const [events, setEvents] = useState<AuditLogEvent[]>([]);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [limit, setLimit] = useState(100);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [forbidden, setForbidden] = useState(false);
  const PAGE_SIZE = 25;

  const loadLogs = useCallback(async (cat: string, lim: number) => {
    setLoading(true);
    setLoadError("");
    try {
      const res = await api.get<AuditLogEvent[]>(
        `/audit-logs?category=${encodeURIComponent(cat)}&limit=${lim}`,
      );
      setEvents(Array.isArray(res.data) ? res.data : []);
      setForbidden(false);
    } catch (err) {
      if ((err as { response?: { status?: number } })?.response?.status === 403) {
        setForbidden(true);
      }
      setLoadError(getApiErrorMessage(err, "Audit logs could not be loaded."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setPage(1);
    loadLogs(category, limit);
  }, [category, limit, loadLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = !q
      ? events
      : events.filter((e) =>
          [e.title, e.subtitle, e.action, e.actorEmail]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(q),
        );
    return [...rows].sort((a, b) =>
      sort === "oldest"
        ? +new Date(a.createdAt) - +new Date(b.createdAt)
        : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [events, search, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice(
    (safePage - 1) * PAGE_SIZE,
    safePage * PAGE_SIZE,
  );

  const exportCsv = () => {
    const esc = (v: string | null | undefined) => {
      const raw = String(v ?? "");
      // Spreadsheet formula injection: a cell starting with = + - @ (or a
      // tab/CR) would run as a formula when the CSV is opened.
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      ["created_at", "category", "action", "title", "subtitle", "actor_email", "ip_address"].join(","),
      ...filtered.map((e) =>
        [e.createdAt, e.category, e.action, e.title, e.subtitle, e.actorEmail, e.ipAddress]
          .map(esc)
          .join(","),
      ),
    ];
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "semay-audit-logs.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  if (forbidden) {
    return (
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center space-y-2">
        <FileText className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
        <p className="text-sm font-medium text-[var(--text-primary)]">
          Audit log is not for Viewers
        </p>
        <p className="text-xs text-[var(--text-muted)]">
          You are a Viewer (read-only) in this workspace, so you cannot see
          who did what. Ask an Owner or Developer if you need something checked.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
          Audit log
        </h2>
        <p className="text-xs text-[var(--text-muted)]">
          A record of important actions in this workspace — who did what, and when.
        </p>
      </div>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${
                category === c.id
                  ? "bg-[#10B981] text-white"
                  : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            aria-label="Filter audit events by actor or action"
            placeholder={`Filter latest ${limit} by actor or action...`}
            className="w-full h-8 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
          />
        </div>
      </div>

      {loadError && (
        <div role="alert" className="rounded-md border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-400 flex flex-wrap items-center gap-3">
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadLogs(category, limit)} className="underline font-medium cursor-pointer min-h-8">
            Retry
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as typeof sort);
            setPage(1);
          }}
          aria-label="Sort audit events"
          className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </select>
        <button
          type="button"
          onClick={exportCsv}
          disabled={filtered.length === 0}
          className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer disabled:opacity-50"
        >
          Download CSV of shown events
        </button>
        <button
          type="button"
          onClick={() => void loadLogs(category, limit)}
          className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
        >
          Refresh
        </button>
        {events.length >= limit && limit < 200 ? (
          <button
            type="button"
            onClick={() => setLimit(200)}
            className="inline-flex h-9 items-center rounded-md border border-[#10B981]/40 px-3 text-xs font-medium text-[#10B981] cursor-pointer"
          >
            Load more (up to 200)
          </button>
        ) : events.length >= 200 ? (
          <span className="text-[12px] text-[var(--text-muted)]">
            Showing the latest 200 — older events need a server export (not yet available).
          </span>
        ) : null}
      </div>

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Who did what
            </h2>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            {filtered.length} shown (latest {limit} loaded)
          </span>
        </div>

        {loading ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">
            Loading audit history...
          </p>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--text-muted)] space-y-2">
            <p>
              {loadError
                ? "Audit history unavailable — this does not mean nothing happened."
                : search
                  ? `No events match "${search}" in the latest ${limit} ${category === "all" ? "" : category + " "}events.`
                  : "No audit events recorded for this filter."}
            </p>
            {search && !loadError && (
              <button type="button" onClick={() => setSearch("")} className="underline cursor-pointer min-h-8">
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {pageRows.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      {ev.title}
                    </span>
                    <code className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-muted)]">
                      {ev.action}
                    </code>
                  </div>
                  <p className="text-[var(--text-muted)] truncate">
                    {ev.subtitle}
                    {ev.actorEmail ? ` · Actor: ${ev.actorEmail}` : ""}
                    {ev.ipAddress ? ` · IP: ${ev.ipAddress}` : ""}
                    {ev.userAgent ? ` · ${ev.userAgent.slice(0, 48)}` : ""}
                  </p>
                </div>
                <span
                  title={formatFullDate(ev.createdAt)}
                  className="text-[12px] text-[var(--text-muted)] shrink-0"
                >
                  {formatRelativeTime(ev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
        {filtered.length > PAGE_SIZE && (
          <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-5 py-3 text-xs text-[var(--text-muted)]">
            <span>
              Page {safePage} of {totalPages} · {filtered.length} events
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-9 rounded-md border border-[var(--border-hairline)] px-3 cursor-pointer disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-9 rounded-md border border-[var(--border-hairline)] px-3 cursor-pointer disabled:opacity-40"
              >
                Next
              </button>
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
