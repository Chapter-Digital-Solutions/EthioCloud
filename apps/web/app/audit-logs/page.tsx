"use client";

import { useCallback, useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface AuditLogEvent {
  id: string;
  category: string;
  action: string;
  title: string;
  subtitle: string;
  actorEmail: string | null;
  createdAt: string;
}

const CATEGORIES = [
  { id: "all", label: "All" },
  { id: "auth", label: "Auth" },
  { id: "team", label: "Teams" },
  { id: "api_key", label: "API Keys" },
  { id: "billing", label: "Billing" },
  { id: "admin", label: "Admin" },
  { id: "deploy", label: "Deploy" },
  { id: "database", label: "Database" },
  { id: "storage", label: "Storage" },
  { id: "domain", label: "Domain" },
] as const;

export default function AuditLogsPage() {
  const [events, setEvents] = useState<AuditLogEvent[]>([]);
  const [category, setCategory] = useState<string>("all");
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
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadLogs(category);
  }, [category, loadLogs]);

  return (
    <ConsoleShell breadcrumb="Audit Logs">
      <PageContainer>
        <PageHeader
          title="Audit Logs"
          description="Persistent audit trail across authentication, teams, API keys, billing, admin, and infrastructure."
        />

        <div className="flex items-center gap-1 overflow-x-auto border-b border-[var(--border-hairline)]">
          {CATEGORIES.map((c) => {
            const active = category === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategory(c.id)}
                className={`px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "border-[#0EA5E9] text-[var(--text-primary)]"
                    : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Audit trail
              </h2>
            </div>
            <span className="text-xs text-[var(--text-muted)]">
              {events.length} {events.length === 1 ? "event" : "events"}
            </span>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading audit trail...</div>
          ) : events.length === 0 ? (
            <EmptyState
              icon={<FileText className="w-5 h-5" />}
              title="No audit events yet"
              description="Workspace actions across auth, teams, billing, and deployments will appear here."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {events.map((ev) => (
                <div key={ev.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-[var(--text-primary)] truncate">
                        {ev.title}
                      </p>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {ev.action}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                      {ev.subtitle}
                      {ev.actorEmail ? ` · by ${ev.actorEmail}` : ""}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase border border-[#0EA5E9]/30 bg-[#0EA5E9]/10 text-[#0EA5E9]">
                      {ev.category}
                    </span>
                    <p
                      className="text-[11px] text-[var(--text-muted)] mt-1"
                      title={formatFullDate(ev.createdAt)}
                    >
                      {formatRelativeTime(ev.createdAt)}
                    </p>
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
