"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, Check, CheckCheck } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";
import { useLanguage } from "../../lib/i18n";

interface NotificationItem {
  id: string;
  category: string;
  title: string;
  subtitle: string;
  readAt: string | null;
  createdAt: string;
}

export default function NotificationsPage() {
  const { t } = useLanguage();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [markingAll, setMarkingAll] = useState(false);
  const [markingId, setMarkingId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("ALL");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");

  const loadNotifications = useCallback(async (mode: "all" | "unread") => {
    setLoading(true);
    setLoadError("");
    try {
      const res = await api.get<{
        items: NotificationItem[];
        unreadCount: number;
      }>(`/notifications${mode === "unread" ? "?unread=true" : ""}`);
      setItems(Array.isArray(res.data?.items) ? res.data.items : []);
      setUnreadCount(res.data?.unreadCount ?? 0);
    } catch (err) {
      setLoadError(
        `Notifications could not be loaded — this list may be incomplete, not empty. (${getApiErrorMessage(err)})`,
      );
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
    if (markingId) return;
    setMarkingId(id);
    setLoadError("");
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
    } catch (err) {
      setLoadError(
        `That notification could not be marked read. (${getApiErrorMessage(err)})`,
      );
    } finally {
      setMarkingId(null);
    }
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
    } catch (err) {
      setLoadError(
        `Notifications could not be marked read. (${getApiErrorMessage(err)})`,
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const categories = useMemo(
    () => Array.from(new Set(items.map((n) => n.category))).sort(),
    [items],
  );
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = items.filter(
      (n) =>
        (category === "ALL" || n.category === category) &&
        (!q || `${n.title} ${n.subtitle} ${n.category}`.toLowerCase().includes(q)),
    );
    return [...rows].sort((a, b) =>
      sort === "oldest"
        ? +new Date(a.createdAt) - +new Date(b.createdAt)
        : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [items, search, category, sort]);

  return (
    <ConsoleShell breadcrumb="Notifications">
      <PageContainer>
        <PageHeader
          title={t("notif.title")}
          description={t("notif.sub")}
          action={
            unreadCount > 0 ? (
              <button
                type="button"
                disabled={markingAll}
                onClick={markAllRead}
                className="semay-btn-secondary h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5 text-[#10B981]" />
                <span>{t("notif.markAllRead")} ({unreadCount})</span>
              </button>
            ) : undefined
          }
        />

        {loadError && (<div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">{loadError} <button type="button" className="underline cursor-pointer min-h-8" onClick={() => void loadNotifications(filter)}>{t("common.retry")}</button></div>)}

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#10B981]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                {t("notif.title")}
              </h2>
            </div>
            <div className="flex items-center gap-1">
              {(["all", "unread"] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  aria-pressed={filter === tab}
                  className={`min-h-9 px-2.5 py-1 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    filter === tab
                      ? "border-[#10B981] text-[var(--text-primary)]"
                      : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tab === "all" ? t("notif.all") : `${t("notif.unread")} (${unreadCount})`}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] px-5 py-3">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("notif.search")}
              aria-label={t("notif.search")}
              className="h-9 min-w-[180px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 text-xs text-[var(--text-primary)]"
            />
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label={t("notif.allCategories")}
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="ALL">{t("notif.allCategories")}</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as typeof sort)}
              aria-label="Sort notifications"
              className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-2 text-xs text-[var(--text-primary)]"
            >
              <option value="newest">{t("common.sortNewest")}</option>
              <option value="oldest">{t("common.sortOldest")}</option>
            </select>
            <button
              type="button"
              onClick={() => void loadNotifications(filter)}
              className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
            >
              {t("common.refresh")}
            </button>
            <span className="text-[12px] text-[var(--text-muted)]">{t("notif.latestNote")}</span>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">{t("notif.loading")}</div>
          ) : items.length === 0 && loadError ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title="Couldn't load notifications"
              description="Use Retry above — your notifications are not necessarily empty."
            />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<Bell className="w-5 h-5" />}
              title={t("notif.empty")}
              description={
                items.length > 0
                  ? t("notif.noMatch")
                  : filter === "unread"
                    ? t("notif.emptyUnread")
                    : t("notif.emptySub")
              }
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {visible.map((n) => {
                const isUnread = !n.readAt;
                return (
                  <div
                    key={n.id}
                    className={`px-5 py-3.5 flex items-center justify-between gap-4 ${
                      isUnread ? "bg-[#10B981]/[0.03]" : ""
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span
                        className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                          isUnread ? "bg-[#10B981]" : "bg-transparent"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-medium text-xs text-[var(--text-primary)] truncate">
                            {n.title}
                          </p>
                          <span className="font-mono text-[12px] px-1.5 py-0.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] uppercase">
                            {n.category}
                          </span>
                        </div>
                        <p className="font-mono text-[12px] text-[var(--text-muted)] truncate mt-0.5">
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
                          disabled={markingId === n.id}
                          onClick={() => void markRead(n.id)}
                          title="Mark as read"
                          className="inline-flex min-h-9 items-center gap-1 px-2.5 rounded text-[12px] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          <span>{markingId === n.id ? t("notif.saving") : t("notif.markRead")}</span>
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
