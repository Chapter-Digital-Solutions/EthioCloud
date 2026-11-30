"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface ActivityEvent {
  id: string;
  type: "deploy" | "database" | "domain";
  title: string;
  subtitle: string;
  createdAt: string;
}

export default function AuditLogsPage() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    api
      .get("/projects/metrics/overview")
      .then((res) => setEvents(res.data?.recentActivity || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Audit Logs">
      <PageContainer>
        <PageHeader
          title="Audit Logs"
          description="Chronological ledger of deployments, databases, and domain events."
        />

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Recent events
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
              description="Workspace actions and deployment events will appear here."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] text-xs">
              {events.map((ev) => (
                <div key={ev.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-[var(--text-primary)]">{ev.title}</p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">{ev.subtitle}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium border border-[#0EA5E9]/30 bg-[#0EA5E9]/10 text-[#0EA5E9]">
                      {ev.type === "deploy" ? "Deploy" : ev.type === "database" ? "Database" : "Domain"}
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
