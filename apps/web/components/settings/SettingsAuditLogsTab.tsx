"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { FileText, Search } from "lucide-react";
import { api } from "../../lib/api";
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
  { id: "auth", label: "Auth & 2FA" },
  { id: "team", label: "Team & Workspace" },
  { id: "api_key", label: "API Keys" },
  { id: "deploy", label: "Deploy & Env" },
  { id: "domain", label: "Domains" },
  { id: "database", label: "Databases" },
  { id: "storage", label: "Storage" },
  { id: "billing", label: "Billing" },
] as const;

export function SettingsAuditLogsTab() {
  const [events, setEvents] = useState<AuditLogEvent[]>([]);
  const [category, setCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);

  const loadLogs = useCallback(async (cat: string) => {
    setLoading(true);
    try {
      const res = await api.get<AuditLogEvent[]>(
        `/audit-logs?category=${encodeURIComponent(cat)}&limit=100`,
      );
      setEvents(Array.isArray(res.data) ? res.data : []);
    } catch {
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadLogs(category);
  }, [category, loadLogs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return events;
    return events.filter((e) =>
      [e.title, e.subtitle, e.action, e.actorEmail]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [events, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition ${
                category === c.id
                  ? "bg-[#0EA5E9] text-white"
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
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by actor or action..."
            className="w-full h-8 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)]"
          />
        </div>
      </div>

      <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#0EA5E9]" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Activity History
            </h2>
          </div>
          <span className="text-xs text-[var(--text-muted)]">
            {filtered.length} events
          </span>
        </div>

        {loading ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">
            Loading audit history...
          </p>
        ) : filtered.length === 0 ? (
          <p className="p-10 text-center text-xs text-[var(--text-muted)]">
            No audit events recorded for this filter.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {filtered.map((ev) => (
              <div
                key={ev.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      {ev.title}
                    </span>
                    <code className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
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
                  className="text-[11px] text-[var(--text-muted)] shrink-0"
                >
                  {formatRelativeTime(ev.createdAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
