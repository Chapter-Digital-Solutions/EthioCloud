"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { api } from "../../lib/api";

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
      .then((res) => {
        setEvents(res.data?.recentActivity || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Audit Logs">
      <div className="space-y-8 max-w-4xl">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            WORKSPACE TELEMETRY
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
          >
            Audit{" "}
            <span className="font-serif italic font-normal text-[#10B981]">Logs</span>.
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Chronological ledger of deployments, database provisioning, and domain verifications.
          </p>
        </section>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Recent Events
              </h2>
            </div>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              {events.length} events
            </span>
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[var(--text-muted)]">
              Loading audit trail...
            </div>
          ) : events.length === 0 ? (
            <div className="p-8 text-center font-mono text-xs text-[var(--text-muted)]">
              No workspace events recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {events.map((ev) => (
                <div
                  key={ev.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 font-mono text-xs"
                >
                  <div>
                    <p className="font-display font-semibold text-[var(--text-primary)]">
                      {ev.title}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">{ev.subtitle}</p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="px-2 py-0.5 rounded text-[10px] uppercase border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                      {ev.type}
                    </span>
                    <p className="text-[10px] text-[var(--text-muted)] mt-1">
                      {new Date(ev.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </ConsoleShell>
  );
}
