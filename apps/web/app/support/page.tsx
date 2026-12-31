"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import { LifeBuoy, RefreshCw, Send, CheckCircle2, Mail } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";
import { useLanguage } from "../../lib/i18n";
import { SUPPORT_EMAIL, supportMailto } from "../../lib/site";

interface Ticket {
  id: string;
  subject: string;
  description: string;
  deploymentId?: string | null;
  priority: string;
  status: string;
  resolutionNote?: string | null;
  messages?: Array<{ author: "you" | "support"; body: string; at: string | null }>;
  createdAt: string;
  updatedAt?: string;
}

interface DeploymentOption {
  id: string;
  status: string;
  branch?: string | null;
  createdAt: string;
  project?: { name?: string };
}

function priorityTone(priority: string) {
  const value = priority.toUpperCase();
  if (value === "URGENT") return "border-rose-500/40 bg-rose-500/10 text-rose-400";
  if (value === "HIGH") return "border-amber-500/40 bg-amber-500/10 text-amber-400";
  if (value === "LOW") return "border-sky-500/40 bg-sky-500/10 text-sky-400";
  return "border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]";
}

function statusTone(status: string) {
  const value = status.toUpperCase();
  if (value === "OPEN") return "border-amber-500/40 bg-amber-500/10 text-amber-400";
  if (value === "RESOLVED" || value === "CLOSED")
    return "border-emerald-500/40 bg-emerald-500/10 text-emerald-400";
  return "border-[#10B981]/40 bg-[#10B981]/10 text-sky-400";
}

export default function HelpDeskPage() {
  const { t, lang } = useLanguage();
  const am = lang === "am";
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [deployments, setDeployments] = useState<DeploymentOption[]>([]);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [deploymentId, setDeploymentId] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest" | "priority">("newest");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [actingTicket, setActingTicket] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError("");
      const [ticketRes, deployRes] = await Promise.allSettled([
        api.get<Ticket[]>("/support"),
        api.get("/deployments"),
      ]);
      if (ticketRes.status === "fulfilled") {
        setTickets(
          Array.isArray(ticketRes.value.data) ? ticketRes.value.data : [],
        );
      } else {
        setError(
          getApiErrorMessage(ticketRes.reason, "Failed to load support tickets."),
        );
      }
      if (deployRes.status === "fulfilled") {
        const list = Array.isArray(deployRes.value.data?.deployments)
          ? deployRes.value.data.deployments
          : [];
        setDeployments(list.slice(0, 30));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) {
      setError("Subject and description are required.");
      return;
    }
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      await api.post("/support", {
        subject: subject.trim(),
        description: description.trim(),
        deploymentId: deploymentId || undefined,
        priority,
      });
      setSubject("");
      setDescription("");
      setDeploymentId("");
      setPriority("NORMAL");
      setNotice(
        am
          ? "ትኬቱ ተልኳል። መልሶች እዚህ በትኬቱ ላይ ይታያሉ።"
          : "Ticket submitted. Support replies appear on the ticket below — you can reply, resolve, or reopen it there.",
      );
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to submit support ticket."));
    } finally {
      setSubmitting(false);
    }
  };

  const ticketAction = async (
    ticket: Ticket,
    action: "reply" | "resolve" | "reopen",
  ) => {
    const body = (replyDrafts[ticket.id] || "").trim();
    if (action === "reply" && !body) return;
    setActingTicket(ticket.id);
    setError("");
    setNotice("");
    try {
      await api.post(
        `/support/${encodeURIComponent(ticket.id)}/${action}`,
        action === "reply" ? { body } : {},
      );
      if (action === "reply") {
        setReplyDrafts((d) => ({ ...d, [ticket.id]: "" }));
      }
      setNotice(
        action === "reply"
          ? am
            ? "መልስዎ ተልኳል።"
            : ["RESOLVED", "CLOSED"].includes(ticket.status.toUpperCase())
              ? "Reply sent and ticket reopened."
              : "Reply sent."
          : action === "resolve"
            ? am
              ? "ትኬቱ ተፈትቷል ተብሎ ምልክት ተደርጓል።"
              : "Ticket marked resolved. Reply on it any time to reopen."
            : am
              ? "ትኬቱ እንደገና ተከፍቷል።"
              : "Ticket reopened.",
      );
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "That ticket action failed. Try again."));
    } finally {
      setActingTicket(null);
    }
  };

  const counts = useMemo(() => {
    const open = tickets.filter((t) => t.status.toUpperCase() === "OPEN").length;
    const urgent = tickets.filter((t) => t.priority.toUpperCase() === "URGENT").length;
    return { total: tickets.length, open, urgent };
  }, [tickets]);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    tickets.forEach((t) => set.add(t.status.toUpperCase()));
    return Array.from(set);
  }, [tickets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rank: Record<string, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
    const rows = tickets.filter(
      (ticket) =>
        (filterStatus === "ALL" ||
          ticket.status.toUpperCase() === filterStatus) &&
        (!q ||
          `${ticket.subject} ${ticket.description} ${ticket.resolutionNote || ""}`
            .toLowerCase()
            .includes(q)),
    );
    return [...rows].sort((a, b) =>
      sort === "priority"
        ? (rank[a.priority.toUpperCase()] ?? 2) -
            (rank[b.priority.toUpperCase()] ?? 2) ||
          +new Date(b.createdAt) - +new Date(a.createdAt)
        : sort === "oldest"
          ? +new Date(a.createdAt) - +new Date(b.createdAt)
          : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [tickets, filterStatus, search, sort]);

  return (
    <ConsoleShell breadcrumb="Help Desk">
      <PageContainer>
        <PageHeader
          title={t("support.title")}
          description={t("support.sub")}
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{t("common.refresh")}</span>
            </button>
          }
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-3">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-medium cursor-pointer min-h-8">
              {t("common.retry")}
            </button>
          </div>
        )}

        {notice && (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{notice}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
          <form
            onSubmit={handleSubmit}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3"
          >
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {t("support.newTicket")}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">{t("support.subject")}</span>
                <input
                  type="text"
                  required
                  maxLength={200}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Build fails after adding a new page"
                  className="w-full h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">{t("support.priority")}</span>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
                  <option value="LOW">{t("support.low")}</option>
                  <option value="NORMAL">{t("support.normal")}</option>
                  <option value="HIGH">{t("support.high")}</option>
                  <option value="URGENT">{t("support.urgent")}</option>
                </select>
              </label>
            </div>
            <label className="space-y-1 text-xs block">
              <span className="text-[var(--text-muted)]">
                {t("support.relatedDeployment")}
              </span>
              <select
                value={deploymentId}
                onChange={(e) => setDeploymentId(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                <option value="">{t("support.noDeployment")}</option>
                {deployments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.project?.name || "Project"} · {d.status}
                    {d.branch ? ` · ${d.branch}` : ""} ·{" "}
                    {formatRelativeTime(d.createdAt)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-xs block">
              <span className="text-[var(--text-muted)]">{t("support.describe")}</span>
              <textarea
                required
                rows={4}
                maxLength={4000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What happened? What did you expect? Add any error text you saw."
                className="w-full p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] text-[var(--text-muted)]">
                {description.length}/4000 {t("support.characters")}
              </span>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? t("support.submitting") : t("support.submit")}</span>
              </button>
            </div>
          </form>

          <aside className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              {t("support.yourTickets")}
            </h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {counts.total}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">{t("support.total")}</p>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-amber-400">
                  {counts.open}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">{t("support.open")}</p>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-rose-400">
                  {counts.urgent}
                </p>
                <p className="text-[12px] text-[var(--text-muted)]">{t("support.urgent")}</p>
              </div>
            </div>
            <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
              {t("support.storedNote")}
            </p>
            <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
              {am
                ? "የተረጋገጠ የምላሽ ጊዜ (SLA) የለም — ቅድሚያ ለቅደም ተከተል ብቻ ነው፣ አስቸኳይ ማለት ወዲያውኑ ይመለሳል ማለት አይደለም። ትኬቶች ለእርስዎ ብቻ ይታያሉ፣ ለቡድን አባላት አይደሉም። ፋይል ማያያዝ ገና የለም፦ የስህተት ጽሑፍን እዚህ ይለጥፉ፣ ወይም ፋይሎችን በኢሜይል ይላኩ።"
                : "No guaranteed response time (no SLA yet) — priority only sets triage order, and Urgent does not page anyone. Tickets are private to you, not visible to workspace members. File attachments are not supported yet: paste error text here, or email files to support."}
            </p>
            <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
              <p className="font-medium text-[var(--text-primary)]">{t("support.preferEmail")}</p>
              <a
                href={supportMailto("Semay support")}
                className="inline-flex min-h-10 items-center gap-1.5 break-all font-mono text-[12px] text-[#10B981] hover:underline"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" />
                {SUPPORT_EMAIL}
              </a>
              <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
                {t("support.emailSafety")}
              </p>
            </div>
          </aside>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("support.searchTickets")}
            aria-label={t("support.searchTickets")}
            className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as typeof sort)}
            aria-label="Sort tickets"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="newest">{t("common.sortNewest")}</option>
            <option value="oldest">{t("common.sortOldest")}</option>
            <option value="priority">{t("support.priority")}</option>
          </select>
          <button
            type="button"
            onClick={() => setFilterStatus("ALL")}
            className={`min-h-9 px-3 rounded-full border text-xs cursor-pointer ${
              filterStatus === "ALL"
                ? "border-[#10B981]/50 bg-[#10B981]/10 text-[#10B981]"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            {t("common.all")} ({tickets.length})
          </button>
          {statuses.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilterStatus(s)}
              className={`min-h-9 px-3 rounded-full border text-xs cursor-pointer ${
                filterStatus === s
                  ? "border-[#10B981]/50 bg-[#10B981]/10 text-[#10B981]"
                  : "border-[var(--border-hairline)] text-[var(--text-muted)]"
              }`}
            >
              {s} ({tickets.filter((t) => t.status.toUpperCase() === s).length})
            </button>
          ))}
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <p className="p-10 text-center text-xs text-[var(--text-muted)]">
              {t("support.loading")}
            </p>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <LifeBuoy className="w-6 h-6 mx-auto mb-2" />
              <p>
                {tickets.length === 0
                  ? t("support.noTickets")
                  : t("support.noTicketsMatch")}
              </p>
            </div>
          ) : (
            filtered.map((ticket) => (
              <div key={ticket.id} className="px-5 py-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {ticket.subject}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[12px] ${statusTone(
                        ticket.status,
                      )}`}
                    >
                      {ticket.status}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[12px] ${priorityTone(
                        ticket.priority,
                      )}`}
                    >
                      {ticket.priority}
                    </span>
                  </div>
                </div>
                <div className="space-y-2">
                  {(ticket.messages && ticket.messages.length > 0
                    ? ticket.messages
                    : [
                        { author: "you" as const, body: ticket.description, at: ticket.createdAt },
                        ...(ticket.resolutionNote
                          ? [{ author: "support" as const, body: ticket.resolutionNote, at: ticket.updatedAt || null }]
                          : []),
                      ]
                  ).map((msg, i) => (
                    <div
                      key={i}
                      className={
                        msg.author === "support"
                          ? "rounded border border-[#10B981]/30 bg-[#10B981]/5 px-3 py-2"
                          : "rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2"
                      }
                    >
                      <p className={`font-medium ${msg.author === "support" ? "text-[#10B981]" : "text-[var(--text-primary)]"}`}>
                        {msg.author === "support" ? t("support.resolution") : am ? "እርስዎ" : "You"}
                        {msg.at ? (
                          <span className="ml-2 font-mono text-[12px] font-normal text-[var(--text-muted)]">
                            {formatRelativeTime(msg.at)}
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-0.5 whitespace-pre-wrap text-[var(--text-secondary)] leading-relaxed">
                        {msg.body}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="flex flex-col gap-2 pt-1">
                  <textarea
                    rows={2}
                    maxLength={4000}
                    value={replyDrafts[ticket.id] || ""}
                    onChange={(e) =>
                      setReplyDrafts((d) => ({ ...d, [ticket.id]: e.target.value }))
                    }
                    placeholder={
                      ["RESOLVED", "CLOSED"].includes(ticket.status.toUpperCase())
                        ? am
                          ? "መልስ ይጻፉ — ትኬቱ እንደገና ይከፈታል…"
                          : "Reply — this reopens the ticket…"
                        : am
                          ? "ተጨማሪ መረጃ ይጨምሩ…"
                          : "Add more detail or reply to support…"
                    }
                    aria-label={am ? "ለዚህ ትኬት መልስ" : "Reply to this ticket"}
                    className="w-full p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={actingTicket === ticket.id || !(replyDrafts[ticket.id] || "").trim()}
                      onClick={() => void ticketAction(ticket, "reply")}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded semay-btn-primary px-3 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {am ? "መልስ ላክ" : "Send reply"}
                    </button>
                    {["RESOLVED", "CLOSED"].includes(ticket.status.toUpperCase()) ? (
                      <button
                        type="button"
                        disabled={actingTicket === ticket.id}
                        onClick={() => void ticketAction(ticket, "reopen")}
                        className="min-h-9 rounded border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
                      >
                        {am ? "እንደገና ክፈት" : "Reopen"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={actingTicket === ticket.id}
                        onClick={() => void ticketAction(ticket, "resolve")}
                        className="min-h-9 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 text-xs text-emerald-400 disabled:opacity-50 cursor-pointer"
                      >
                        {am ? "ተፈትቷል ምልክት አድርግ" : "Mark resolved"}
                      </button>
                    )}
                  </div>
                </div>
                <p className="text-[12px] text-[var(--text-muted)] font-mono">
                  {ticket.deploymentId ? `Deployment: ${ticket.deploymentId} · ` : ""}
                  {formatRelativeTime(ticket.createdAt)}
                  {ticket.updatedAt && ticket.updatedAt !== ticket.createdAt
                    ? ` · ${t("support.updated")} ${formatRelativeTime(ticket.updatedAt)} (${formatFullDate(ticket.updatedAt)})`
                    : ""}
                </p>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
