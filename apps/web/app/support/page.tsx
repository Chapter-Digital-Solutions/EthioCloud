"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import { LifeBuoy, RefreshCw, Send, CheckCircle2 } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";

interface Ticket {
  id: string;
  subject: string;
  description: string;
  deploymentId?: string | null;
  priority: string;
  status: string;
  createdAt: string;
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
  return "border-[#0EA5E9]/40 bg-[#0EA5E9]/10 text-sky-400";
}

export default function HelpDeskPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [deployments, setDeployments] = useState<DeploymentOption[]>([]);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [deploymentId, setDeploymentId] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [filterStatus, setFilterStatus] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const [ticketRes, deployRes] = await Promise.allSettled([
        api.get<Ticket[]>("/platform/support"),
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
      await api.post("/platform/support", {
        subject: subject.trim(),
        description: description.trim(),
        deploymentId: deploymentId || undefined,
        priority,
      });
      setSubject("");
      setDescription("");
      setDeploymentId("");
      setPriority("NORMAL");
      setNotice("Ticket submitted. Our team can see it in the ticket list below.");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to submit support ticket."));
    } finally {
      setSubmitting(false);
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

  const filtered = useMemo(
    () =>
      tickets.filter(
        (t) =>
          filterStatus === "ALL" || t.status.toUpperCase() === filterStatus,
      ),
    [tickets, filterStatus],
  );

  return (
    <ConsoleShell breadcrumb="Help Desk">
      <PageContainer>
        <PageHeader
          title="Help Desk"
          description="Open a support ticket. Attach a deployment for faster help, then track every ticket here."
          action={
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          }
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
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
              New ticket
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--text-muted)]">Subject</span>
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
                <span className="text-[var(--text-muted)]">Priority</span>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-full h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                >
                  <option value="LOW">Low</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                  <option value="URGENT">Urgent</option>
                </select>
              </label>
            </div>
            <label className="space-y-1 text-xs block">
              <span className="text-[var(--text-muted)]">
                Related deployment (optional)
              </span>
              <select
                value={deploymentId}
                onChange={(e) => setDeploymentId(e.target.value)}
                className="w-full h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                <option value="">No deployment</option>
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
              <span className="text-[var(--text-muted)]">Describe the issue</span>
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
              <span className="text-[11px] text-[var(--text-muted)]">
                {description.length}/4000 characters
              </span>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? "Submitting..." : "Submit Ticket"}</span>
              </button>
            </div>
          </form>

          <aside className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Your tickets
            </h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-[var(--text-primary)]">
                  {counts.total}
                </p>
                <p className="text-[10px] text-[var(--text-muted)]">Total</p>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-amber-400">
                  {counts.open}
                </p>
                <p className="text-[10px] text-[var(--text-muted)]">Open</p>
              </div>
              <div className="rounded bg-[var(--bg-canvas)] py-2">
                <p className="font-mono text-lg font-semibold text-rose-400">
                  {counts.urgent}
                </p>
                <p className="text-[10px] text-[var(--text-muted)]">Urgent</p>
              </div>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
              Tickets are stored in your workspace. A support member reads them
              from the admin side.
            </p>
          </aside>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilterStatus("ALL")}
            className={`h-7 px-3 rounded-full border text-xs ${
              filterStatus === "ALL"
                ? "border-[#0EA5E9]/50 bg-[#0EA5E9]/10 text-[#0EA5E9]"
                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
            }`}
          >
            All ({tickets.length})
          </button>
          {statuses.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilterStatus(s)}
              className={`h-7 px-3 rounded-full border text-xs ${
                filterStatus === s
                  ? "border-[#0EA5E9]/50 bg-[#0EA5E9]/10 text-[#0EA5E9]"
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
              Loading support tickets...
            </p>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <LifeBuoy className="w-6 h-6 mx-auto mb-2" />
              <p>
                {tickets.length === 0
                  ? "No support tickets opened yet."
                  : "No tickets with this status."}
              </p>
            </div>
          ) : (
            filtered.map((t) => (
              <div key={t.id} className="px-5 py-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {t.subject}
                  </span>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[10px] ${statusTone(
                        t.status,
                      )}`}
                    >
                      {t.status}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded border font-mono text-[10px] ${priorityTone(
                        t.priority,
                      )}`}
                    >
                      {t.priority}
                    </span>
                  </div>
                </div>
                <p className="text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
                  {t.description}
                </p>
                <p className="text-[11px] text-[var(--text-muted)] font-mono">
                  {t.deploymentId ? `Deployment: ${t.deploymentId} · ` : ""}
                  {formatRelativeTime(t.createdAt)}
                </p>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
