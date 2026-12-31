"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
import { Check, Copy, KeyRound, Plus, Trash2, AlertTriangle } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatRelativeTime } from "../../lib/format";
import { useOrgRole } from "../../hooks/useOrgRole";

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  expiresAt?: string | null;
  lastUsedAt?: string | null;
  createdAt: string;
}

const FULL_ACCESS_SCOPES = [
  "projects:read",
  "projects:deploy",
  "databases:read",
  "databases:write",
  "storage:read",
  "storage:write",
];
const READ_ONLY_SCOPES = ["projects:read", "databases:read", "storage:read"];
const ALL_SCOPES = [...FULL_ACCESS_SCOPES];

export function SettingsApiKeysTab() {
  const { canMutate } = useOrgRole();
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState("");
  const [permissionMode, setPermissionMode] = useState<
    "full" | "readonly" | "custom"
  >("full");
  const [customScopes, setCustomScopes] = useState<string[]>([...READ_ONLY_SCOPES]);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"newest" | "oldest" | "expiry">("newest");
  const [forbidden, setForbidden] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<string>("90");
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const [loadError, setLoadError] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const res = await api.get<ApiKeyItem[]>("/api-keys");
      setKeys(Array.isArray(res.data) ? res.data : []);
      setForbidden(false);
    } catch (e) {
      if ((e as { response?: { status?: number } })?.response?.status === 403) {
        setForbidden(true);
      }
      setLoadError(
        getApiErrorMessage(e, "API keys could not be loaded."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setErr("");
    try {
      const scopes =
        permissionMode === "full"
          ? FULL_ACCESS_SCOPES
          : permissionMode === "readonly"
            ? READ_ONLY_SCOPES
            : customScopes;
      if (scopes.length === 0) {
        setErr("Pick at least one scope for this key.");
        setCreating(false);
        return;
      }
      const exp = Number(expiresInDays);
      const res = await api.post<ApiKeyItem & { rawKey: string }>("/api-keys", {
        name: name.trim(),
        scopes,
        expiresInDays: exp,
      });
      setRevealedKey(res.data.rawKey);
      setName("");
      setShowModal(false);
      await loadKeys();
    } catch (e: any) {
      setErr(getApiErrorMessage(e, "Failed to create API key."));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string, name: string) => {
    if (revokingId) return;
    if (!confirm(`Revoke API key "${name}" immediately? CI scripts using it will fail.`)) {
      return;
    }
    setRevokingId(id);
    setErr("");
    try {
      await api.delete(`/api-keys/${id}`);
      setKeys((prev) => prev.filter((k) => k.id !== id));
    } catch (e) {
      setErr(getApiErrorMessage(e, "Failed to revoke API key."));
    } finally {
      setRevokingId(null);
    }
  };

  const visibleKeys = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = keys.filter(
      (k) =>
        !q ||
        `${k.name} ${k.keyPrefix} ${k.scopes.join(" ")}`.toLowerCase().includes(q),
    );
    return [...rows].sort((a, b) =>
      sort === "oldest"
        ? +new Date(a.createdAt) - +new Date(b.createdAt)
        : sort === "expiry"
          ? +new Date(a.expiresAt || "2999-01-01") -
            +new Date(b.expiresAt || "2999-01-01")
          : +new Date(b.createdAt) - +new Date(a.createdAt),
    );
  }, [keys, search, sort]);

  if (forbidden) {
    return (
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 text-center space-y-2">
        <KeyRound className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
        <p className="text-sm font-medium text-[var(--text-primary)]">
          API keys are owner/developer only
        </p>
        <p className="text-xs text-[var(--text-muted)]">
          Read-only viewers cannot see or create API keys in this workspace.
          Ask a workspace Owner or Developer if you need a key for CI/CD.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
            API Keys
          </h2>
          <p className="text-xs text-[var(--text-muted)]">
            Generate bearer tokens (`smy_live_...`) for CI/CD, GitHub Actions,
            and CLI automation.
          </p>
        </div>
        {canMutate && (
          <button
            type="button"
            onClick={() => setShowModal((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create API Key</span>
          </button>
        )}
      </div>

      {err && <p role="alert" className="text-xs text-red-400">{err}</p>}
      {loadError && (
        <div role="alert" className="rounded-md border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-400 flex flex-wrap items-center gap-3">
          <span>{loadError} Existing keys may still be active.</span>
          <button type="button" onClick={() => void loadKeys()} className="underline font-medium cursor-pointer min-h-8">
            Retry
          </button>
        </div>
      )}

      {/* One-Time Reveal Box */}
      {revealedKey && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
            <AlertTriangle className="w-4 h-4" />
            <span>
              Copy your API key now — it will never be shown again.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] break-all">
              {revealedKey}
            </code>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(revealedKey);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                } catch {
                  setErr("Could not copy automatically — select the key above and copy it manually before dismissing.");
                }
              }}
              className="inline-flex items-center gap-1 h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] shrink-0"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Dismiss this key? It cannot be shown again — make sure you saved it.")) {
                  setRevealedKey(null);
                  setCopied(false);
                }
              }}
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-muted)] shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Create Key Form */}
      {showModal && (
        <form
          onSubmit={handleCreate}
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Key Name
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="GitHub Actions CI"
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Permission Scope
              </label>
              <select
                value={permissionMode}
                onChange={(e) =>
                  setPermissionMode(e.target.value as "full" | "readonly")
                }
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                <option value="full">Full Access (Deploy &amp; Storage)</option>
                <option value="readonly">Read-Only (Projects &amp; DBs)</option>
                <option value="custom">Custom scopes…</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                Expiration
              </label>
              <select
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                <option value="30">30 days</option>
                <option value="90">90 days</option>
                <option value="365">1 year (maximum)</option>
              </select>
            </div>
          </div>
          {permissionMode === "custom" && (
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-[var(--text-secondary)]">
                Scopes for this key (least privilege wins)
              </legend>
              <div className="flex flex-wrap gap-2">
                {ALL_SCOPES.map((scope) => (
                  <label
                    key={scope}
                    className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-[var(--border-hairline)] px-2.5 text-xs font-mono text-[var(--text-secondary)]"
                  >
                    <input
                      type="checkbox"
                      checked={customScopes.includes(scope)}
                      onChange={(e) =>
                        setCustomScopes((prev) =>
                          e.target.checked
                            ? [...prev, scope]
                            : prev.filter((x) => x !== scope),
                        )
                      }
                      className="h-3.5 w-3.5 accent-[#10B981]"
                    />
                    {scope}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={creating}
              className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold disabled:opacity-50"
            >
              {creating ? "Generating..." : "Generate Key"}
            </button>
            <button
              type="button"
              onClick={() => setShowModal(false)}
              className="h-9 px-3 rounded-md border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search keys by name, prefix or scope…"
          aria-label="Search API keys"
          className="h-9 min-w-[200px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)]"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          aria-label="Sort API keys"
          className="h-9 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)]"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="expiry">Expiring soonest</option>
        </select>
        <button
          type="button"
          onClick={() => void loadKeys()}
          className="semay-btn-secondary inline-flex h-9 items-center rounded-md px-3 text-xs font-medium cursor-pointer"
        >
          Refresh
        </button>
      </div>

      {/* Active Keys List */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        {loading ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">
            Loading API keys...
          </p>
        ) : keys.length === 0 && loadError ? (
          <div className="p-10 text-center space-y-2">
            <KeyRound className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              Couldn&apos;t load API keys
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Use Retry above — do not assume no keys exist.
            </p>
          </div>
        ) : visibleKeys.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <KeyRound className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              {keys.length === 0 ? "No active API keys" : "No keys match your search"}
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              {keys.length === 0
                ? "Create a scoped token to deploy from CI/CD pipelines."
                : "Try a different name, prefix or scope."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {visibleKeys.map((k) => (
              <div
                key={k.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {k.name}
                    </span>
                    <code className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-secondary)]">
                      {k.keyPrefix}••••
                    </code>
                    {k.expiresAt &&
                      (new Date(k.expiresAt).getTime() < Date.now() ? (
                        <span className="rounded border border-red-500/35 bg-red-500/10 px-1.5 py-0.5 text-[12px] font-medium text-red-400">
                          Expired
                        </span>
                      ) : new Date(k.expiresAt).getTime() - Date.now() <
                        7 * 24 * 60 * 60 * 1000 ? (
                        <span className="rounded border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[12px] font-medium text-amber-400">
                          Expires soon
                        </span>
                      ) : null)}
                  </div>
                  <p className="text-[var(--text-muted)]">
                    Scopes: {k.scopes.join(", ")} · Created{" "}
                    {formatRelativeTime(k.createdAt)} ·{" "}
                    {k.lastUsedAt
                      ? `Last used ${formatRelativeTime(k.lastUsedAt)}`
                      : "Never used"}{" "}
                    ·{" "}
                    {k.expiresAt
                      ? `Expires ${new Date(k.expiresAt).toLocaleDateString()}`
                      : "No expiration"}
                  </p>
                </div>
                {canMutate && (
                  <button
                    type="button"
                    disabled={revokingId === k.id}
                    onClick={() => void handleRevoke(k.id, k.name)}
                    className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/10 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{revokingId === k.id ? "Revoking…" : "Revoke"}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
