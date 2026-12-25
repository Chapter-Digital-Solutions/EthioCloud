"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Sliders, Plus, Trash2 } from "lucide-react";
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

export default function FeatureTogglesPage() {
  const { canMutate } = useOrgRole();
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [toggles, setToggles] = useState<ToggleItem[]>([]);
  const [projectId, setProjectId] = useState("");
  const [key, setKey] = useState("");
  const [rolloutPercent, setRolloutPercent] = useState(100);
  const [error, setError] = useState("");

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

  const handleDelete = async (id: string) => {
    setError("");
    try {
      await api.delete(`/platform/toggles/${id}`);
      setToggles((prev) => prev.filter((t) => t.id !== id));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to delete feature toggle."));
    }
  };

  return (
    <ConsoleShell breadcrumb="Feature Toggles">
      <PageContainer>
        <PageHeader
          title="Feature Toggles"
          description="Instant runtime feature flags and percentage rollouts without redeploying code."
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
              <div
                key={t.id}
                className="flex items-center justify-between gap-3 px-5 py-3.5 text-xs"
              >
                <div>
                  <code className="font-mono font-semibold text-[var(--text-primary)]">
                    {t.key}
                  </code>
                  <p className="text-[var(--text-muted)]">
                    Rollout: {t.rolloutPercent}%
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!canMutate}
                    onClick={() => handleToggle(t)}
                    className={`h-7 px-3 rounded-full text-xs font-semibold border disabled:opacity-50 ${
                      t.enabled
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                        : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                    }`}
                  >
                    {t.enabled ? "ON" : "OFF"}
                  </button>
                  {canMutate && (
                    <button
                      type="button"
                      onClick={() => handleDelete(t.id)}
                      className="p-1.5 text-red-400 hover:bg-red-500/10 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </PageContainer>
    </ConsoleShell>
  );
}
