"use client";

import { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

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
      <PageContainer>
        <PageHeader
          title="Notifications"
          description="Deployment status updates, health alerts, and billing events."
        />

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#0EA5E9]" />
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Activity feed
            </h2>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading notifications...</div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title="All caught up"
              description="No new notifications in your workspace."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {items.map((n) => (
                <div key={n.id} className="px-5 py-3.5 flex items-center justify-between gap-4">
                  <div>
                    <p className="font-medium text-xs text-[var(--text-primary)]">{n.title}</p>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">{n.subtitle}</p>
                  </div>
                  <span
                    className="text-xs text-[var(--text-muted)] shrink-0"
                    title={formatFullDate(n.createdAt)}
                  >
                    {formatRelativeTime(n.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
