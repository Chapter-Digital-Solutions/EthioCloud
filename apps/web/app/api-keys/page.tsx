"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { KeyRound, Plus, Copy, Check, Trash2, AlertTriangle, X } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { useOrgRole } from "../../hooks/useOrgRole";
import { api } from "../../lib/api";

interface ApiKeyItem {
  id: string;
  name: string;
  keyPrefix: string;
  scopes: string[];
  lastUsedAt: string | null;
  createdAt: string;
}

const AVAILABLE_SCOPES = [
  { id: "projects:read", label: "projects:read", desc: "List & inspect projects and logs" },
  { id: "projects:deploy", label: "projects:deploy", desc: "Create, deploy, rollback & mutate projects" },
  { id: "databases:read", label: "databases:read", desc: "Read managed database metadata" },
  { id: "storage:write", label: "storage:write", desc: "Create buckets & upload objects" },
] as const;

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export default function ApiKeysPage() {
  const { orgId, canMutate } = useOrgRole();
  const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL || "/api/v1";

  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [keyName, setKeyName] = useState("");
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["projects:read"]);
  const [creating, setCreating] = useState(false);

  const [newRawKey, setNewRawKey] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedOrg, setCopiedOrg] = useState(false);

  const loadKeys = useCallback(async () => {
    setErrorMsg("");
    try {
      const res = await api.get<ApiKeyItem[]>("/api-keys");
      setKeys(Array.isArray(res.data) ? res.data : []);
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to load API keys.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadKeys();
  }, [loadKeys]);

  const toggleScope = (scope: string) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  };

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!keyName.trim() || selectedScopes.length === 0) return;
    setCreating(true);
    setErrorMsg("");
    try {
      const res = await api.post<ApiKeyItem & { rawKey: string }>("/api-keys", {
        name: keyName.trim(),
        scopes: selectedScopes,
      });
      setNewRawKey(res.data.rawKey);
      setKeyName("");
      setSelectedScopes(["projects:read"]);
      setShowCreateModal(false);
      await loadKeys();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to create API key.");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setErrorMsg("");
    try {
      await api.delete(`/api-keys/${id}`);
      await loadKeys();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data?.message;
      setErrorMsg(msg || "Failed to revoke API key.");
    }
  };

  const copyText = (text: string, which: "secret" | "org") => {
    navigator.clipboard.writeText(text);
    if (which === "secret") {
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 1800);
    } else {
      setCopiedOrg(true);
      setTimeout(() => setCopiedOrg(false), 1800);
    }
  };

  return (
    <ConsoleShell breadcrumb="API Keys">
      <PageContainer>
        <div className="space-y-6">
          <PageHeader
            title="API Keys"
            description="Scoped workspace tokens for CI/CD pipelines and programmatic deployments."
            action={
              canMutate ? (
                <button
                  type="button"
                  onClick={() => setShowCreateModal(true)}
                  className="h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create key</span>
                </button>
              ) : undefined
            }
          />

        {newRawKey && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2 text-amber-400 text-xs font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Copy your API key now — the full secret will never be displayed again.</span>
              </div>
              <button
                type="button"
                onClick={() => setNewRawKey(null)}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-xs">
              <span className="text-[var(--text-primary)] break-all">{newRawKey}</span>
              <button
                type="button"
                onClick={() => copyText(newRawKey, "secret")}
                className="h-7 px-2.5 rounded semay-btn-secondary inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSecret ? "Copied" : "Copy"}</span>
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">
            {errorMsg}
          </div>
        )}

        {/* API Keys Table */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-[#0EA5E9]" />
              <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
                Active keys
              </h2>
            </div>
            <span className="font-mono text-xs text-[var(--text-muted)]">
              {keys.length} active
            </span>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading API keys...</div>
          ) : keys.length === 0 ? (
            <div className="py-10 px-6 text-center text-xs text-[var(--text-muted)]">
              No API keys created yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[var(--border-hairline)] text-[11px] font-medium text-[var(--text-muted)]">
                  <tr>
                    <th className="px-5 py-3">Name</th>
                    <th className="px-5 py-3">Key prefix</th>
                    <th className="px-5 py-3">Scopes</th>
                    <th className="px-5 py-3">Last used</th>
                    {canMutate && <th className="px-5 py-3 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {keys.map((k) => (
                    <tr key={k.id} className="hover:bg-[var(--bg-elevated)]/40">
                      <td className="px-5 py-3 font-medium text-[var(--text-primary)]">
                        {k.name}
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-[var(--text-muted)]">
                        {k.keyPrefix}...
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex flex-wrap gap-1">
                          {k.scopes.map((sc) => (
                            <span
                              key={sc}
                              className="px-2 py-0.5 rounded font-mono text-[10px] border border-[#0EA5E9]/30 bg-[#0EA5E9]/10 text-[#0EA5E9]"
                            >
                              {sc}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-[var(--text-muted)]">
                        {formatRelativeTime(k.lastUsedAt)}
                      </td>
                      {canMutate && (
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => handleRevoke(k.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#EF4444]/30 bg-[#EF4444]/10 text-[#EF4444] text-[11px] hover:bg-[#EF4444]/20 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Revoke</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Secondary Using the API Reference */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Using the API
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 font-mono text-xs">
            <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
              <p className="text-[10px] text-[var(--text-muted)]">Base API URL</p>
              <p className="text-[var(--text-primary)] mt-0.5 break-all">{apiBaseUrl}</p>
            </div>
            <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] text-[var(--text-muted)]">Active organization ID</p>
                <p className="text-[var(--text-primary)] mt-0.5 truncate">
                  {orgId || "Personal workspace"}
                </p>
              </div>
              {orgId && (
                <button
                  type="button"
                  onClick={() => copyText(orgId, "org")}
                  className="h-7 px-2 rounded semay-btn-secondary inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copiedOrg ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedOrg ? "Copied" : "Copy"}</span>
                </button>
              )}
            </div>
          </div>
          <pre className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-[11px] text-[var(--text-muted)] overflow-x-auto">
{`curl -H "Authorization: Bearer smy_live_..." ${apiBaseUrl}/projects`}
          </pre>
        </section>
      </div>

      {/* Create API Key Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[var(--text-primary)]">
                Create API key
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateKey} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[var(--text-primary)]">
                  Key name
                </label>
                <input
                  type="text"
                  required
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="e.g. GitHub Actions CI"
                  className="w-full h-9 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#0EA5E9]"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium text-[var(--text-primary)]">
                  Scopes
                </label>
                <div className="space-y-2">
                  {AVAILABLE_SCOPES.map((sc) => (
                    <label
                      key={sc.id}
                      className="flex items-start gap-2.5 p-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedScopes.includes(sc.id)}
                        onChange={() => toggleScope(sc.id)}
                        className="mt-0.5 accent-[#0EA5E9]"
                      />
                      <div>
                        <p className="font-mono text-xs text-[var(--text-primary)]">{sc.label}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">{sc.desc}</p>
                      </div>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="h-9 px-3.5 rounded-md semay-btn-secondary text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || selectedScopes.length === 0}
                  className="h-9 px-4 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {creating ? "Creating..." : "Generate key"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      </PageContainer>
    </ConsoleShell>
  );
}
