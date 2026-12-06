"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import Link from "next/link";
import {
  Globe,
  Copy,
  Check,
  Plus,
  ShieldCheck,
  ArrowRightLeft,
  Trash2,
  RefreshCw,
  X,
} from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import type { DashboardProject } from "../../components/dashboard/types";
import { api } from "../../lib/api";
import { useOrgRole } from "../../hooks/useOrgRole";

interface DomainRecord {
  id: string;
  projectId: string;
  domain: string;
  verified: boolean;
  sslStatus: string;
  verificationToken: string;
  redirectTo?: string | null;
  redirectStatusCode?: number | null;
  expectedTarget?: string;
  isLocalDomain?: boolean;
  project?: { id: string; name: string };
}

interface TlsStatusInfo {
  baseDomain: string;
  cloudflareConfigured: boolean;
  wildcardTlsEnabled: boolean;
  mode: "CLOUDFLARE_DNS" | "ACME_HTTP" | "INTERNAL_TLS";
  httpPort: number;
  httpsPort: number;
  caddyReachable: boolean;
}

function getApiError(err: unknown, fallback: string): string {
  const msg = (err as { response?: { data?: { message?: string | string[] } } })
    ?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  return msg || fallback;
}

export default function DomainsPage() {
  const baseDomain = process.env.NEXT_PUBLIC_APP_BASE_DOMAIN;
  const { canMutate } = useOrgRole();

  const [domains, setDomains] = useState<DomainRecord[]>([]);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [tlsStatus, setTlsStatus] = useState<TlsStatusInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [newDomain, setNewDomain] = useState("");
  const [adding, setAdding] = useState(false);

  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [editingRedirectId, setEditingRedirectId] = useState<string | null>(null);
  const [redirectTarget, setRedirectTarget] = useState("");
  const [redirectCode, setRedirectCode] = useState<301 | 302>(301);
  const [savingRedirect, setSavingRedirect] = useState(false);

  const [errorMsg, setErrorMsg] = useState("");
  const [actionMsg, setActionMsg] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [domRes, projRes, tlsRes] = await Promise.all([
        api.get<DomainRecord[]>("/domains").catch(() => ({ data: [] })),
        api.get<DashboardProject[]>("/projects").catch(() => ({ data: [] })),
        api.get<TlsStatusInfo>("/domains/tls-status").catch(() => ({ data: null })),
      ]);

      const domList = Array.isArray(domRes.data) ? domRes.data : [];
      const projList = Array.isArray(projRes.data) ? projRes.data : [];
      setDomains(domList);
      setProjects(projList);
      if (tlsRes.data) setTlsStatus(tlsRes.data);
      if (projList.length > 0) {
        setSelectedProjectId((prev) => prev || projList[0].id);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    loadData();
  }, [loadData]);

  const copyText = (id: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleAddDomain = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !newDomain.trim() || adding) return;
    setAdding(true);
    setErrorMsg("");
    setActionMsg("");
    try {
      const res = await api.post<DomainRecord>(
        `/domains/project/${selectedProjectId}`,
        { domain: newDomain.trim().toLowerCase() },
      );
      setNewDomain("");
      setActionMsg(`Added custom domain '${res.data.domain}'. Verify DNS to route traffic.`);
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "Failed to register custom domain."));
    } finally {
      setAdding(false);
    }
  };

  const handleVerifyDomain = async (dom: DomainRecord) => {
    setVerifyingId(dom.id);
    setErrorMsg("");
    setActionMsg("");
    try {
      await api.post(`/domains/${dom.id}/verify`);
      setActionMsg(`DNS verified and Caddy route synced for '${dom.domain}'.`);
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "DNS verification failed."));
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSyncRoute = async (dom: DomainRecord) => {
    setVerifyingId(dom.id);
    setErrorMsg("");
    setActionMsg("");
    try {
      const res = await api.post(`/domains/${dom.id}/sync`);
      if (res.data?.proxySynced) {
        setActionMsg(`Synced Caddy edge route for '${dom.domain}'.`);
      } else {
        setErrorMsg(`Caddy proxy did not confirm route sync for '${dom.domain}'.`);
      }
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "Failed to sync Caddy route."));
    } finally {
      setVerifyingId(null);
    }
  };

  const openRedirectEditor = (dom: DomainRecord) => {
    setEditingRedirectId(dom.id);
    setRedirectTarget(dom.redirectTo || "");
    setRedirectCode(dom.redirectStatusCode === 302 ? 302 : 301);
    setErrorMsg("");
  };

  const handleSaveRedirect = async (e: FormEvent, dom: DomainRecord) => {
    e.preventDefault();
    if (!redirectTarget.trim() || savingRedirect) return;
    setSavingRedirect(true);
    setErrorMsg("");
    setActionMsg("");
    try {
      const res = await api.post(`/domains/${dom.id}/redirect`, {
        targetDomain: redirectTarget.trim(),
        statusCode: redirectCode,
      });
      if (res.data?.proxySynced === false) {
        setErrorMsg(
          `Saved ${res.data.statusCode} redirect (${dom.domain} -> ${res.data.redirectTo}), but Caddy proxy sync failed. Click "Sync route" once Caddy is reachable.`,
        );
      } else {
        setActionMsg(
          `Configured ${res.data.statusCode} redirect: ${dom.domain} -> ${res.data.redirectTo}.`,
        );
      }
      setEditingRedirectId(null);
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "Failed to save redirect rule."));
    } finally {
      setSavingRedirect(false);
    }
  };

  const handleClearRedirect = async (dom: DomainRecord) => {
    setSavingRedirect(true);
    setErrorMsg("");
    setActionMsg("");
    try {
      await api.delete(`/domains/${dom.id}/redirect`);
      setActionMsg(`Cleared redirect rule on '${dom.domain}' and restored app routing.`);
      if (editingRedirectId === dom.id) setEditingRedirectId(null);
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "Failed to clear redirect rule."));
    } finally {
      setSavingRedirect(false);
    }
  };

  const handleRemoveDomain = async (dom: DomainRecord) => {
    if (!confirm(`Remove custom domain '${dom.domain}'?`)) return;
    setRemovingId(dom.id);
    setErrorMsg("");
    setActionMsg("");
    try {
      await api.delete(`/domains/${dom.id}`);
      setActionMsg(`Removed custom domain '${dom.domain}'.`);
      await loadData();
    } catch (err) {
      setErrorMsg(getApiError(err, "Failed to remove domain."));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <ConsoleShell breadcrumb="Domains">
      <PageContainer>
        <PageHeader
          title="Domains & Edge Routing"
          description="Manage custom domains, DNS verification, Caddy TLS certificates, and 301/302 HTTP redirects."
        />

        {/* Edge TLS Mode Banner */}
        {tlsStatus && (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2.5">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  tlsStatus.mode === "INTERNAL_TLS"
                    ? "text-[#F59E0B]"
                    : "text-[#10B981]"
                }`}
              />
              <div>
                <span className="font-semibold text-[var(--text-primary)]">
                  {tlsStatus.mode === "CLOUDFLARE_DNS"
                    ? `Cloudflare Wildcard ACME Active (*.${tlsStatus.baseDomain})`
                    : tlsStatus.mode === "ACME_HTTP"
                      ? `Public Let's Encrypt ACME Active (${tlsStatus.baseDomain})`
                      : "Local Edge Mode (.localhost / Caddy Internal CA)"}
                </span>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {tlsStatus.mode === "INTERNAL_TLS"
                    ? `HTTP on :${tlsStatus.httpPort}, Caddy internal TLS on :${tlsStatus.httpsPort}. Set BASE_DOMAIN and CLOUDFLARE_API_TOKEN for public Let's Encrypt certificates.`
                    : `Serving automated TLS on :${tlsStatus.httpsPort} with zero-downtime Caddy routing.`}
                </p>
              </div>
            </div>
            <span
              className={`font-mono text-[11px] px-2 py-0.5 rounded border w-fit ${
                tlsStatus.caddyReachable
                  ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-400"
              }`}
            >
              {tlsStatus.caddyReachable ? "Caddy Edge Online" : "Caddy Offline"}
            </span>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {errorMsg}
          </div>
        )}

        {actionMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
            {actionMsg}
          </div>
        )}

        {/* Add Custom Domain Form */}
        {canMutate && projects.length > 0 && (
          <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <form
              onSubmit={handleAddDomain}
              className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center"
            >
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                aria-label="Target project"
                className="h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={newDomain}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="api.shegerpay.et or app.localhost"
                className="flex-1 h-10 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              />
              <button
                type="submit"
                disabled={adding || !newDomain.trim()}
                className="h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{adding ? "Adding..." : "Add Domain"}</span>
              </button>
            </form>
          </section>
        )}

        {/* Generated Project URLs */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Project endpoints
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              {projects.length} projects
            </span>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading endpoints...</div>
          ) : projects.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="No project endpoints yet"
              description="Deploy a project first to receive an HTTP/HTTPS endpoint."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {projects.map((p) => {
                const latestUrl =
                  p.deployments?.[0]?.url ||
                  (baseDomain ? `https://${p.name.toLowerCase()}.${baseDomain}` : null);
                return (
                  <div
                    key={p.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <Link
                      href={`/projects/${p.id}`}
                      className="font-display font-semibold text-[var(--text-primary)] hover:text-[#0EA5E9]"
                    >
                      {p.name}
                    </Link>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] text-[#0EA5E9]">
                        {latestUrl || "Pending deployment"}
                      </span>
                      {latestUrl && (
                        <button
                          type="button"
                          onClick={() => copyText(`proj-${p.id}`, latestUrl)}
                          className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          title="Copy endpoint URL"
                        >
                          {copiedId === `proj-${p.id}` ? (
                            <Check className="w-3.5 h-3.5 text-[#10B981]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Custom Domains, DNS, TLS & Redirects */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Custom domains &amp; redirects
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              {domains.length} configured
            </span>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading custom domains...</div>
          ) : domains.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="No custom domains attached"
              description="Add a domain above or inside any project's Domains tab to configure CNAME/TXT verification and HTTP redirects."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {domains.map((dom) => {
                const target =
                  dom.expectedTarget ||
                  (dom.project?.name ? `${dom.project.name.toLowerCase()}.localhost` : "edge.semay.et");
                const sslLabel =
                  dom.sslStatus === "SECURED"
                    ? "Public TLS 1.3"
                    : dom.sslStatus === "LOCAL_INTERNAL"
                      ? "Local Internal TLS"
                      : "Pending TLS";
                const isEditingRedirect = editingRedirectId === dom.id;

                return (
                  <div key={dom.id} className="px-5 py-4 space-y-3 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[var(--text-primary)] truncate">
                            {dom.domain}
                          </span>
                          {dom.project && (
                            <Link
                              href={`/projects/${dom.project.id}`}
                              className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono text-[10px] text-[var(--text-muted)] hover:text-[#0EA5E9]"
                            >
                              {dom.project.name}
                            </Link>
                          )}
                          {dom.redirectTo && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 font-mono text-[10px] text-[#0EA5E9]">
                              <ArrowRightLeft className="w-3 h-3" />
                              {dom.redirectStatusCode || 301} &rarr; {dom.redirectTo}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                          <span>CNAME &rarr; {target}</span>
                          <button
                            type="button"
                            onClick={() => copyText(`cname-${dom.id}`, target)}
                            className="inline-flex items-center gap-1 text-[#0EA5E9] hover:underline cursor-pointer"
                          >
                            {copiedId === `cname-${dom.id}` ? (
                              <Check className="w-3 h-3 text-[#10B981]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedId === `cname-${dom.id}` ? "Copied" : "Copy target"}</span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                            dom.verified
                              ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                              : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                          }`}
                        >
                          {dom.verified ? "Verified" : "DNS pending"}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                            dom.sslStatus === "SECURED"
                              ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                              : dom.sslStatus === "LOCAL_INTERNAL"
                                ? "border-[#0EA5E9]/35 bg-[#0EA5E9]/10 text-[#0EA5E9]"
                                : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                          }`}
                        >
                          {sslLabel}
                        </span>
                      </div>
                    </div>

                    {!dom.verified && (
                      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] text-[var(--text-muted)] space-y-1.5">
                        {dom.isLocalDomain ? (
                          <p>
                            Local domain detected (<span className="text-[var(--text-primary)]">{dom.domain}</span>). Click Verify DNS to bind it directly in Caddy.
                          </p>
                        ) : (
                          <>
                            <p>Add either a CNAME to <span className="text-[var(--text-primary)]">{target}</span> or a TXT verification record:</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-primary)]">
                              <span className="break-all">
                                _semay.{dom.domain} &rarr; {dom.verificationToken}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText(`txt-${dom.id}`, dom.verificationToken)}
                                className="inline-flex items-center gap-1 text-[#0EA5E9] hover:underline cursor-pointer shrink-0"
                              >
                                {copiedId === `txt-${dom.id}` ? (
                                  <Check className="w-3 h-3 text-[#10B981]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>Copy TXT</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}

                    {/* Redirect Editor */}
                    {isEditingRedirect && canMutate && (
                      <form
                        onSubmit={(e) => handleSaveRedirect(e, dom)}
                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 flex flex-col sm:flex-row gap-2 items-stretch sm:items-center"
                      >
                        <input
                          type="text"
                          value={redirectTarget}
                          onChange={(e) => setRedirectTarget(e.target.value)}
                          placeholder="Target domain or URL (e.g. www.shegerpay.et)"
                          className="flex-1 h-9 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                        />
                        <select
                          value={redirectCode}
                          onChange={(e) =>
                            setRedirectCode(Number(e.target.value) === 302 ? 302 : 301)
                          }
                          aria-label="Redirect status code"
                          className="h-9 px-2.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                        >
                          <option value={301}>301 Permanent</option>
                          <option value={302}>302 Temporary</option>
                        </select>
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            disabled={savingRedirect || !redirectTarget.trim()}
                            className="h-9 px-3 rounded semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {savingRedirect ? "Saving..." : "Save"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRedirectId(null)}
                            className="h-9 px-2.5 rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                            title="Cancel"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Action Row */}
                    {canMutate && (
                      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] pt-1">
                        {!dom.verified ? (
                          <button
                            type="button"
                            disabled={verifyingId === dom.id}
                            onClick={() => handleVerifyDomain(dom)}
                            className="inline-flex items-center gap-1 text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${verifyingId === dom.id ? "animate-spin" : ""}`}
                            />
                            <span>{verifyingId === dom.id ? "Verifying..." : "Verify DNS"}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={verifyingId === dom.id}
                            onClick={() => handleSyncRoute(dom)}
                            className="inline-flex items-center gap-1 text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${verifyingId === dom.id ? "animate-spin" : ""}`}
                            />
                            <span>{verifyingId === dom.id ? "Syncing..." : "Sync Route"}</span>
                          </button>
                        )}
                        {dom.verified && (
                          <button
                            type="button"
                            onClick={() => openRedirectEditor(dom)}
                            className="inline-flex items-center gap-1 text-[#0EA5E9] hover:underline cursor-pointer"
                          >
                            <ArrowRightLeft className="w-3 h-3" />
                            <span>{dom.redirectTo ? "Edit Redirect" : "Configure Redirect"}</span>
                          </button>
                        )}
                        {dom.redirectTo && (
                          <button
                            type="button"
                            disabled={savingRedirect}
                            onClick={() => handleClearRedirect(dom)}
                            className="text-amber-400 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Clear Redirect
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={removingId === dom.id}
                          onClick={() => handleRemoveDomain(dom)}
                          className="inline-flex items-center gap-1 text-rose-400 hover:underline cursor-pointer ml-auto disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>{removingId === dom.id ? "Removing..." : "Remove"}</span>
                        </button>
                      </div>
                    )}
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
