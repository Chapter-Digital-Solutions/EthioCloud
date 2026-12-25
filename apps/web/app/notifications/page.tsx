"use client";

import { useCallback, useEffect, useState } from "react";
import { Bell, Check, CheckCheck } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface NotificationItem {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  readAt: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);

  const loadNotifications = useCallback(async (mode: "all" | "unread") => {
    setLoading(true);
    try {
      const res = await api.get<{
        items: NotificationItem[];
        unreadCount: number;
      }>(`/notifications${mode === "unread" ? "?unread=true" : ""}`);
      setItems(Array.isArray(res.data?.items) ? res.data.items : []);
      setUnreadCount(res.data?.unreadCount ?? 0);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadNotifications(filter);
  }, [filter, loadNotifications]);

  const markRead = async (id: string) => {
    try {
      await api.patch(`/notifications/${id}/read`);
      setItems((prev) =>
        prev
          .map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n))
          .filter((n) => (filter === "unread" ? !n.readAt : true)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      sessionStorage.removeItem("semay_shell_cache");
      window.dispatchEvent(new Event("semay-notifications-change"));
    } catch {}
  };

  const markAllRead = async () => {
    setMarkingAll(true);
    try {
      await api.post("/notifications/read-all");
      setUnreadCount(0);
      if (filter === "unread") {
        setItems([]);
      } else {
        const nowIso = new Date().toISOString();
        setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || nowIso })));
      }
      sessionStorage.removeItem("semay_shell_cache");
      window.dispatchEvent(new Event("semay-notifications-change"));
    } catch {
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Notifications">
      <PageContainer>
        <PageHeader
          title="Notifications"
          description="Workspace alerts for deployments, team invites, and billing settlements."
          action={
            unreadCount > 0 ? (
              <button
                type="button"
                disabled={markingAll}
                onClick={markAllRead}
                className="semay-btn-secondary h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#0EA5E9]" />
                <span>Mark all read ({unreadCount})</span>
              </button>
            ) : undefined
          }
        />

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Notifications
              </h2>
            </div>
            <div className="flex items-center gap-1">
              {(["all", "unread"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-2.5 py-1 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    filter === tab
                      ? "border-[#0EA5E9] text-[var(--text-primary)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab === "all" ? "All" : `Unread (${unreadCount})`}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading notifications...</div>
          ) : items.length === 0 ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title="All caught up"
              description={
                filter === "unread"
                  ? "No unread notifications in your workspace."
                  : "No notifications recorded yet."
              }
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {items.map((n) => {
                const isUnread = !n.readAt;
                return (
                  <div
                    key={n.id}
                    className={`px-5 py-3.5 flex items-center justify-between gap-4 ${
                      isUnread ? "bg-[#0EA5E9]/[0.03]" : ""
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          isUnread ? "bg-[#0EA5E9]" : "bg-transparent"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-xs text-[var(--text-primary)] truncate">
                            {n.title}
                          </p>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] uppercase">
                            {n.category}
                          </span>
                        </div>
                        <p className="font-mono text-[11px] text-[var(--text-muted)] truncate mt-0.5">
                          {n.subtitle}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className="text-xs text-[var(--text-muted)]"
                        title={formatFullDate(n.createdAt)}
                      >
                        {formatRelativeTime(n.createdAt)}
                      </span>
                      {isUnread && (
                        <button
                          type="button"
                          onClick={() => markRead(n.id)}
                          title="Mark as read"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          <Check className="w-3 h-3" />
                          <span>Read</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
