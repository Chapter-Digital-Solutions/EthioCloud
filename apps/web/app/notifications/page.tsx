"use client";

import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { api } from "../../lib/api";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  createdAt: string;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    api
      .get("/projects/metrics/overview")
      .then((res) => setItems(res.data?.recentActivity || []))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Notifications">
      <div className="space-y-8 max-w-3xl">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            CLUSTER ALERTS
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
          >
            <span className="font-serif italic font-normal text-[#10B981]">
              Notifications
            </span>
            .
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Real-time deployment status, health probes, and billing notifications.
          </p>
        </section>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border-hairline)] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Activity Feed
            </h2>
          </div>

          {loading ? (
            <div className="p-6 font-mono text-xs text-[var(--text-muted)]">
              Loading notifications...
            </div>
          ) : items.length === 0 ? (
            <div className="p-8 text-center font-mono text-xs text-[var(--text-muted)]">
              All caught up. No new notifications.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {items.map((n) => (
                <div key={n.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-display text-xs font-semibold text-[var(--text-primary)]">
                      {n.title}
                    </p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {n.subtitle}
                    </p>
                  </div>
                  <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">
                    {new Date(n.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </ConsoleShell>
  );
}
