"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import { Sliders, Plus, Trash2, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { api, getApiErrorMessage } from "../../lib/api";
import Link from "next/link";
import { useOrgRole } from "../../hooks/useOrgRole";
import { copyTextWithFallback, COPY_FAILED_MESSAGE } from "../../components/console/clipboard";

interface ToggleItem {
  id: string;
  projectId: string;
  key: string;
  description?: string | null;
  enabled: boolean;
  rolloutPercent: number;
  targetEmails?: string[] | null;
}

function parseTargets(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 200);
}

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

function ToggleRow({
  toggle,
  projectName,
  canMutate,
  busy,
  onToggle,
  onRollout,
  onDelete,
  onSaveDetails,
}: {
  toggle: ToggleItem;
  projectName: string;
  canMutate: boolean;
  busy: boolean;
  onToggle: (t: ToggleItem) => void;
  onRollout: (t: ToggleItem, percent: number) => void;
  onDelete: (t: ToggleItem) => void;
  onSaveDetails: (t: ToggleItem, description: string, targets: string[]) => void;
}) {
  const [rollout, setRollout] = useState(toggle.rolloutPercent);
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState(toggle.description || "");
  const [targets, setTargets] = useState((toggle.targetEmails || []).join(", "));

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
          {toggle.targetEmails && toggle.targetEmails.length > 0
            ? ` · Always on for ${toggle.targetEmails.length} named user(s)`
            : ""}
          {!toggle.enabled ? " · OFF wins over everything — the feature is off for all users" : ""}
        </p>
        {toggle.description && (
          <p className="text-[var(--text-muted)]">{toggle.description}</p>
        )}
        {canMutate && (
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            aria-expanded={editing}
            className="mt-1 min-h-8 text-xs text-[#10B981] underline cursor-pointer"
          >
            {editing ? "Close targeting" : "Description & targeting"}
          </button>
        )}
        {editing && canMutate && (
          <div className="mt-2 space-y-2">
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What does this switch turn on or off?"
              aria-label={`Description for ${toggle.key}`}
              className="w-full min-h-9 px-2.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <textarea
              value={targets}
              onChange={(e) => setTargets(e.target.value)}
              placeholder="Always-on identifiers, comma separated (emails or user ids your app sends as identifier)"
              aria-label={`Targeted identifiers for ${toggle.key}`}
              rows={2}
              className="w-full px-2.5 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onSaveDetails(toggle, description, parseTargets(targets));
                setEditing(false);
              }}
              className="min-h-9 px-3 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              Save targeting
            </button>
          </div>
        )}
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
          disabled={!canMutate || busy}
          className="w-28 disabled:opacity-40"
        />
        <button
          type="button"
          role="switch"
          aria-checked={toggle.enabled}
          aria-label={`${toggle.key} ${toggle.enabled ? "on" : "off"}`}
          disabled={!canMutate || busy}
          onClick={() => onToggle(toggle)}
          className={`min-h-10 px-4 rounded-full disabled:opacity-50 cursor-pointer text-xs font-semibold border ${
            toggle.enabled
              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
              : "border-[var(--border-hairline)] text-[var(--text-muted)]"
          }`}
        >
          {toggle.enabled ? "ON" : "OFF"}
        </button>
        {canMutate && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onDelete(toggle)}
          aria-label={`Delete ${toggle.key}`}
          className="p-2.5 min-w-10 min-h-10 inline-flex items-center justify-center text-red-400 hover:bg-red-500/10 rounded cursor-pointer disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
        )}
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
  const [rolloutPercent, setRolloutPercent] = useState(10);
  const [createEnabled, setCreateEnabled] = useState(false);
  const [createDescription, setCreateDescription] = useState("");
  const [createTargets, setCreateTargets] = useState("");
  const [previewId, setPreviewId] = useState("");
  const [preview, setPreview] = useState<Record<string, boolean> | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("ALL");
  const [projectFilter, setProjectFilter] = useState("ALL");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setError("");
      const res = await api.get("/platform/toggles");
      const list = res.data?.projects || [];
      setProjects(list);
      setToggles(res.data?.toggles || []);
      if (list.length > 0) setProjectId((p) => p || list[0].id);
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not load your feature switches. Try again."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setOrigin(window.location.origin);
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectId) { setError("Create a project first, then add a switch to it."); return; }
    if (!key.trim()) { setError("Give the switch a name, for example new-checkout-ui."); return; }
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(key.trim())) { setError("Toggle keys may only contain letters, numbers, dots, dashes and underscores."); return; }
    setCreating(true);
    setError("");
    try {
      await api.post("/platform/toggles", {
        projectId,
        key: key.trim(),
        description: createDescription.trim() || undefined,
        enabled: createEnabled,
        rolloutPercent,
        targetEmails: parseTargets(createTargets),
      });
      setKey("");
      setCreateDescription("");
      setCreateTargets("");
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to create feature toggle."));
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (t: ToggleItem) => {
    setBusyId(t.id);
    setError("");
    try {
      await api.patch(`/platform/toggles/${t.id}`, { enabled: !t.enabled });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update feature toggle."));
    } finally {
      setBusyId(null);
    }
  };

  const handleRollout = async (t: ToggleItem, percent: number) => {
    setBusyId(t.id);
    setError("");
    try {
      await api.patch(`/platform/toggles/${t.id}`, {
        rolloutPercent: percent,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to update rollout percent."));
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveDetails = async (
    t: ToggleItem,
    description: string,
    targets: string[],
  ) => {
    setBusyId(t.id);
    setError("");
    try {
      await api.patch(`/platform/toggles/${t.id}`, {
        description,
        targetEmails: targets,
      });
      await load();
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to save toggle targeting."));
    } finally {
      setBusyId(null);
    }
  };

  const handlePreview = async () => {
    if (!projectId) return;
    setPreviewBusy(true);
    setError("");
    try {
      const res = await api.get("/platform/toggles/evaluate", {
        params: { projectId, email: previewId.trim() || undefined },
      });
      setPreview(res.data?.flags || {});
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Failed to preview toggle evaluation."));
    } finally {
      setPreviewBusy(false);
    }
  };

  const handleDelete = async (t: ToggleItem) => {
    if (!window.confirm(`Delete switch "${t.key}"? Apps reading it will no longer find this name.`)) return;
    setBusyId(t.id);
    setError("");
    try {
      await api.delete(`/platform/toggles/${t.id}`);
      setToggles((prev) => prev.filter((x) => x.id !== t.id));
    } catch (err: unknown) {
      setError(getApiErrorMessage(err, "Could not delete that switch. Try again."));
    } finally {
      setBusyId(null);
    }
  };

  const selectedProject = projects.find((p) => p.id === projectId);
  const exampleKey =
    toggles.find((t) => t.projectId === projectId)?.key || "new-checkout-ui";
  const apiOrigin = /^https?:\/\//.test(API_BASE) ? API_BASE : `${origin}${API_BASE}`;
  const evaluateUrl = `${apiOrigin}/public/toggles/${projectId || ":projectId"}`;
  const snippet = `// Poll with an in-memory cache; keep last known values if Semay is
// unreachable so a flags outage never takes your app down.
let flags = { "${exampleKey}": false }; // safe defaults
async function refreshFlags(userId) {
  try {
    const res = await fetch(
      "${evaluateUrl}?identifier=" + encodeURIComponent(userId),
    );
    if (res.ok) flags = (await res.json()).toggles;
  } catch { /* keep last known flags */ }
  return flags;
}
await refreshFlags(currentUser.id);          // stable id per user
setInterval(() => refreshFlags(currentUser.id), 30_000);
if (flags["${exampleKey}"]) { /* new code is ON for this user */ }`;

  const handleCopy = async () => {
    if (await copyTextWithFallback(snippet)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } else {
      setError(COPY_FAILED_MESSAGE);
    }
  };

  const projectNameById = new Map(projects.map((p) => [p.id, p.name]));
  const visibleToggles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return toggles.filter(
      (t) =>
        (projectFilter === "ALL" || t.projectId === projectFilter) &&
        (stateFilter === "ALL" ||
          (stateFilter === "ON" ? t.enabled : !t.enabled)) &&
        (!q ||
          `${t.key} ${t.description || ""} ${projectNameById.get(t.projectId) || ""}`
            .toLowerCase()
            .includes(q)),
    );
    // projectNameById is derived from projects each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [toggles, search, stateFilter, projectFilter, projects]);

  return (
    <ConsoleShell breadcrumb="Feature switches">
      <PageContainer>
        <PageHeader
          title="Feature switches"
          description="Turn parts of your app on or off — for everyone, or only some users — without deploying again. First step: create a switch below, then let your app read it from the link shown on this page."
        />

        {error && (
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}
        {!loading && projects.length === 0 && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-muted)]">No projects yet — toggles belong to a project.</p>
            {canMutate && <Link href="/new" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold">New project</Link>}
          </div>
        )}

        {canMutate && (
          <form
            onSubmit={handleCreate}
            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 flex flex-wrap items-center gap-2.5"
          >
            <select
              aria-label="Project for this switch"
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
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
              aria-label="Switch name"
              className="flex-1 min-w-[180px] min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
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
            <input
              type="text"
              value={createDescription}
              onChange={(e) => setCreateDescription(e.target.value)}
              placeholder="Description (optional)"
              aria-label="Switch description"
              className="flex-1 min-w-[160px] min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={createTargets}
              onChange={(e) => setCreateTargets(e.target.value)}
              placeholder="Always on for these users (optional, emails separated by commas)"
              aria-label="Users who always get this feature"
              className="flex-1 min-w-[200px] min-h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
            />
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={createEnabled}
                onChange={(e) => setCreateEnabled(e.target.checked)}
              />
              <span>Start ON (default: create OFF, ship to {rolloutPercent}% when ready)</span>
            </label>
            <button
              type="submit"
              disabled={creating || projects.length === 0}
              className="inline-flex items-center gap-1.5 min-h-10 px-3.5 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{creating ? "Adding…" : "Add switch"}</span>
            </button>
          </form>
        )}

        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only viewer: toggles and rollout are visible, changing them needs an Owner or Developer.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search switches by name or project…"
            aria-label="Search switches"
            className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
          />
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label="Filter by project"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            aria-label="Filter by state"
            className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
          >
            <option value="ALL">On and off</option>
            <option value="ON">On</option>
            <option value="OFF">Off</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
          >
            Refresh
          </button>
        </div>

        <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <div className="p-6 space-y-3" aria-label="Loading feature toggles">
              <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
              <div className="h-10 rounded bg-[var(--bg-elevated)] animate-pulse" />
            </div>
          ) : visibleToggles.length === 0 ? (
            <div className="p-10 text-center text-xs text-[var(--text-muted)]">
              <Sliders className="w-6 h-6 mx-auto mb-2" />
              {error && toggles.length === 0
                ? "Switches could not be loaded — they may still exist. Use Retry above."
                : toggles.length > 0
                  ? "No switches match your search. Try different words."
                  : projects.length === 0
                    ? "No switches yet. Create a project first, then add your first switch above."
                    : canMutate
                      ? "No switches yet. Add your first switch above."
                      : "No switches yet. An Owner or Developer can add one."}
            </div>
          ) : (
            visibleToggles.map((t) => (
              <ToggleRow
                key={t.id}
                toggle={t}
                projectName={projectNameById.get(t.projectId) || "Unknown project"}
                canMutate={canMutate}
                busy={busyId === t.id}
                onToggle={handleToggle}
                onRollout={handleRollout}
                onDelete={handleDelete}
                onSaveDetails={handleSaveDetails}
              />
            ))
          )}
        </div>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Use these switches in your app
              {selectedProject ? ` — ${selectedProject.name}` : ""}
            </h2>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
          </div>
          <pre className="rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 font-mono text-xs text-[var(--text-secondary)] overflow-x-auto">
            {snippet}
          </pre>
          <div className="space-y-2 text-xs text-[var(--text-muted)] leading-relaxed">
            <p>
              Send a <strong>stable identifier</strong> per user (your user id
              is best). OFF is a kill switch: it returns false for everyone,
              including targeted identifiers. ON returns true at 100% rollout,
              for targeted identifiers, or when a stable hash of the
              identifier falls inside the rollout percent — so raising 10% →
              50% only adds users, never flips someone off. With no
              identifier, anything below 100% returns false, so anonymous
              traffic cannot be percentage-rolled-out.
            </p>
            <p>
              Changes reach apps within about 5 seconds (response cache) plus
              your poll interval — poll every 30s as in the snippet, not on
              every request. This endpoint is public by design: anyone who
              knows the project id can read flag states and probe an
              identifier, and the identifier travels in the URL. Never put
              secrets or unreleased product names in toggle keys, and prefer
              opaque user ids over emails as identifiers.
            </p>
          </div>
          <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
            <p className="text-xs font-semibold text-[var(--text-primary)]">
              Preview as an identifier
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={previewId}
                onChange={(e) => setPreviewId(e.target.value)}
                placeholder="user-123 or email"
                aria-label="Identifier to preview"
                className="min-h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              />
              <button
                type="button"
                disabled={previewBusy || !projectId}
                onClick={() => void handlePreview()}
                className="min-h-9 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] disabled:opacity-50 cursor-pointer"
              >
                {previewBusy ? "Evaluating…" : "Evaluate"}
              </button>
              {preview && (
                <span className="font-mono text-xs text-[var(--text-secondary)]">
                  {Object.entries(preview).length === 0
                    ? "No toggles on this project."
                    : Object.entries(preview)
                        .map(([k, v]) => `${k}=${v ? "on" : "off"}`)
                        .join("  ")}
                </span>
              )}
            </div>
          </div>
        </section>
      </PageContainer>
    </ConsoleShell>
  );
}
