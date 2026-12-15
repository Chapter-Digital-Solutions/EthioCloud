"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { LifeBuoy } from "lucide-react";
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

export default function HelpDeskPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [deploymentId, setDeploymentId] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get<Ticket[]>("/platform/support");
      setTickets(Array.isArray(res.data) ? res.data : []);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load support tickets."));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!subject.trim() || !description.trim()) return;
    setSubmitting(true);
    setError("");
    try {
      await api.post("/platform/support", {
        subject: subject.trim(),
        description: description.trim(),
        deploymentId: deploymentId.trim() || undefined,
        priority,
      });
      setSubject("");
      setDescription("");
      setDeploymentId("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to submit support ticket."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="Help Desk">
      <PageContainer>
        <PageHeader
          title="Help Desk"
          description="Submit support tickets with optional deployment diagnostics and track responses."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3 max-w-2xl"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Ticket subject"
              className="h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <div className="flex gap-2">
              <input
                type="text"
                value={deploymentId}
                onChange={(e) => setDeploymentId(e.target.value)}
                placeholder="Deployment ID (optional)"
                className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              />
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
                <option value="URGENT">Urgent</option>
              </select>
            </div>
          </div>
          <textarea
            required
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the issue..."
            className="w-full p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
          />
          <button
            type="submit"
            disabled={submitting}
            className="h-9 px-4 rounded semay-btn-primary text-xs font-semibold disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit Ticket"}
          </button>
        </form>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {tickets.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <LifeBuoy className="w-6 h-6 mx-auto mb-2" />
              No support tickets opened yet.
            </div>
          ) : (
            tickets.map((t) => (
              <div key={t.id} className="px-5 py-3.5 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {t.subject}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[var(--bg-canvas)] font-mono text-[10px] text-[#0EA5E9]">
                    {t.status} · {t.priority}
                  </span>
                </div>
                <p className="text-[var(--text-secondary)]">{t.description}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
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
