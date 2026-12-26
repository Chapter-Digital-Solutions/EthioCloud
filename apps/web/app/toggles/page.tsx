"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Sliders, Plus, Trash2, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface ToggleItem {
  id: string;
  projectId: string;
  key: string;
  description?: string | null;
  enabled: boolean;
  rolloutPercent: number;
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

function ToggleRow({
  toggle,
  projectName,
  onToggle,
  onRollout,
  onDelete,
}: {
  toggle: ToggleItem;
  projectName: string;
  onToggle: (t: ToggleItem) => void;
  onRollout: (t: ToggleItem, percent: number) => void;
  onDelete: (id: string) => void;
}) {
  const [rollout, setRollout] = useState(toggle.rolloutPercent);

  useEffect(() => {
    setRollout(toggle.rolloutPercent);
  }, [toggle.rolloutPercent]);

  const commit = (value: number) => {
    if (value !== toggle.rolloutPercent) onRollout(toggle, value);
  };

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-3.5 text-xs">
      <div className="min-w-0">
        <code className="font-mono font-semibold text-[var(--text-primary)]">
          {toggle.key}
        </code>
        <p className="text-[var(--text-muted)]">
          {projectName} · Rollout: {rollout}%
        </p>
      </div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={0}
          max={100}
          value={rollout}
          aria-label={`Rollout percent for ${toggle.key}`}
          onChange={(e) => setRollout(Number(e.target.value))}
          onMouseUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
          onTouchEnd={(e) => commit(Number((e.target as HTMLInputElement).value))}
          onKeyUp={(e) => commit(Number((e.target as HTMLInputElement).value))}
          disabled={!toggle.enabled}
          className="w-28 disabled:opacity-40"
        />
        <button
          type="button"
          onClick={() => onToggle(toggle)}
          className={`h-7 px-3 rounded-full text-xs font-semibold border ${
            toggle.enabled
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
              : "border-[var(--border-hairline)] text-[var(--text-muted)]"
          }`}
        >
          {toggle.enabled ? "ON" : "OFF"}
        </button>
        <button
          type="button"
          onClick={() => onDelete(toggle.id)}
          aria-label={`Delete ${toggle.key}`}
          className="p-1.5 text-red-400 hover:bg-red-500/10 rounded"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export default function FeatureTogglesPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [toggles, setToggles] = useState<ToggleItem[]>([]);
  const [projectId, setProjectId] = useState("");
  const [key, setKey] = useState("");
  const [rolloutPercent, setRolloutPercent] = useState(100);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      setError("");
      const res = await api.get("/platform/toggles");
      const list = res.data?.projects || [];
      setProjects(list);
      setToggles(res.data?.toggles || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to load feature toggles."));
    }
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId || !key.trim()) return;
    setError("");
    try {
      await api.post("/platform/toggles", {
        projectId,
        key: key.trim(),
        enabled: true,
        rolloutPercent,
      });
      setKey("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to create feature toggle."));
    }
  };

  const handleToggle = async (t: ToggleItem) => {
    setError("");
    try {
      await api.patch(`/platform/toggles/${t.id}`, { enabled: !t.enabled });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update feature toggle."));
    }
  };

  const handleRollout = async (t: ToggleItem, percent: number) => {
    setError("");
    try {
      await api.patch(`/platform/toggles/${t.id}`, {
        rolloutPercent: percent,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update rollout percent."));
    }
  };

  const handleDelete = async (id: string) => {
    setError("");
    try {
      await api.delete(`/platform/toggles/${id}`);
      setToggles((prev) => prev.filter((t) => t.id !== id));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to delete feature toggle."));
    }
  };

  const selectedProject = projects.find((p) => p.id === projectId);
  const exampleKey =
    toggles.find((t) => t.projectId === projectId)?.key || "new-checkout-ui";
  const evaluateUrl = `${origin}${API_BASE}/public/toggles/${projectId || ":projectId"}?identifier=user-123`;
  const snippet = `const res = await fetch("${evaluateUrl}");
const { toggles } = await res.json();
if (toggles["${exampleKey}"]) {
  // new code is ON for this user
}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));

  return (
    <ConsoleShell breadcrumb="Feature Toggles">
      <PageContainer>
        <PageHeader
          title="Feature Toggles"
          description="Turn features on or off and roll them out to a percent of users without redeploying. Your app reads the live state from the public evaluation URL below."
        />

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {error}
          </div>
        )}

        {canMutate && (
          <form
            onSubmit={handleCreate}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center gap-2.5"
          >
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="new-checkout-ui"
              className="flex-1 min-w-[180px] h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
            />
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span>Rollout {rolloutPercent}%</span>
              <input
                type="range"
                min={0}
                max={100}
                value={rolloutPercent}
                onChange={(e) => setRolloutPercent(Number(e.target.value))}
              />
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Toggle</span>
            </button>
          </form>
        )}

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {toggles.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Sliders className="w-6 h-6 mx-auto mb-2" />
              No feature toggles configured yet.
            </div>
          ) : (
            toggles.map((t) => (
              <ToggleRow
                key={t.id}
                toggle={t}
                projectName={projectNameById.get(t.projectId) || "Unknown project"}
                onToggle={handleToggle}
                onRollout={handleRollout}
                onDelete={handleDelete}
              />
            ))
          )}
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Read toggles in your app
              {selectedProject ? ` — ${selectedProject.name}` : ""}
            </h2>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 font-mono text-[11px] text-[var(--text-secondary)] overflow-x-auto">
            {snippet}
          </pre>
          <p className="text-[11px] text-[var(--text-muted)]">
            Change <span className="font-mono">identifier</span> to your user
            id or email. A toggle that is OFF returns false. An ON toggle
            returns true when rollout is 100%, when the identifier is in the
            toggle target list, or when a stable hash of the identifier falls
            inside the rollout percent.
          </p>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
