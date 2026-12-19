"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { Check, Copy, KeyRound, Plus, Trash2, AlertTriangle } from "lucide-react";
import { api } from "../../lib/api";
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

export function SettingsApiKeysTab() {
  const { canMutate } = useOrgRole();
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [name, setName] = useState("");
  const [permissionMode, setPermissionMode] = useState<"full" | "readonly">(
    "full",
  );
  const [expiresInDays, setExpiresInDays] = useState<string>("90");
  const [creating, setCreating] = useState(false);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get<ApiKeyItem[]>("/api-keys");
      setKeys(Array.isArray(res.data) ? res.data : []);
    } catch {
      setKeys([]);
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
        permissionMode === "full" ? FULL_ACCESS_SCOPES : READ_ONLY_SCOPES;
      const exp = expiresInDays === "never" ? null : Number(expiresInDays);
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
      setErr(e?.response?.data?.message || "Failed to create API key.");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    if (!confirm("Revoke this API key immediately? CI scripts using it will fail.")) {
      return;
    }
    await api.delete(`/api-keys/${id}`);
    setKeys((prev) => prev.filter((k) => k.id !== id));
  };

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

      {err && <p className="text-xs text-red-400">{err}</p>}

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
              onClick={() => {
                navigator.clipboard.writeText(revealedKey);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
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
                <option value="365">1 year</option>
                <option value="never">Never</option>
              </select>
            </div>
          </div>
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

      {/* Active Keys List */}
      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
        {loading ? (
          <p className="p-6 text-xs text-[var(--text-muted)]">
            Loading API keys...
          </p>
        ) : keys.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <KeyRound className="w-6 h-6 mx-auto text-[var(--text-muted)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">
              No active API keys
            </p>
            <p className="text-xs text-[var(--text-muted)]">
              Create a scoped token to deploy from CI/CD pipelines.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {keys.map((k) => (
              <div
                key={k.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-5 py-3.5 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {k.name}
                    </span>
                    <code className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                      {k.keyPrefix}••••
                    </code>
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
                    onClick={() => handleRevoke(k.id)}
                    className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-xs text-red-400 hover:bg-red-500/10 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Revoke</span>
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
