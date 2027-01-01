"use client";

import { useCallback, useEffect, useMemo, useState, FormEvent } from "react";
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
import { copyTextWithFallback, COPY_FAILED_MESSAGE } from "../../components/console/clipboard";
import {
  isValidHostname,
  isApexDomain,
  sslStatusLabel,
  sslStatusTone,
  SSL_TONE_CLASSES,
} from "../../components/dashboard/shared";
import { Search } from "lucide-react";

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
  /** Public edge IPv4 for apex A records; null when operator hasn't set EDGE_IPV4. */
  aRecordTarget?: string | null;
  isApex?: boolean;
  createdAt?: string;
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
  edgeIpv4?: string | null;
}

function getApiError(err: unknown, fallback: string): string {
  const msg = (err as { response?: { data?: { message?: string | string[] } } })
    ?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  return msg || fallback;
}

export default function DomainsPage() {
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
  const [domainSearch, setDomainSearch] = useState("");
  const [domainFilter, setDomainFilter] = useState<"all" | "verified" | "pending">("all");

  const visibleDomains = useMemo(() => {
    const q = domainSearch.trim().toLowerCase();
    return domains.filter((d) => {
      if (domainFilter === "verified" && !d.verified) return false;
      if (domainFilter === "pending" && d.verified) return false;
      if (!q) return true;
      return [d.domain, d.project?.name, d.sslStatus].filter(Boolean).join(" ").toLowerCase().includes(q);
    });
  }, [domains, domainSearch, domainFilter]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const failed: string[] = [];
      const [domRes, projRes, tlsRes] = await Promise.all([
        api.get<DomainRecord[]>("/domains").catch(() => { failed.push("domains"); return { data: [] as DomainRecord[] }; }),
        api.get<DashboardProject[]>("/projects").catch(() => { failed.push("projects"); return { data: [] as DashboardProject[] }; }),
        api.get<TlsStatusInfo>("/domains/tls-status").catch(() => { failed.push("TLS status"); return { data: null }; }),
      ]);
      if (failed.length > 0) {
        setErrorMsg(`Could not load ${failed.join(", ")} from the API — what is shown may be incomplete, not empty.`);
      }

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

  const copyText = async (id: string, value: string) => {
    if (await copyTextWithFallback(value)) {
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } else {
      setErrorMsg(COPY_FAILED_MESSAGE);
    }
  };

  const handleAddDomain = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId || !newDomain.trim() || adding) return;
    const candidate = newDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "");
    if (!isValidHostname(candidate)) {
      setErrorMsg(`"${newDomain.trim()}" is not a valid hostname. Use e.g. app.your-domain.example (no scheme, path, or port).`);
      return;
    }
    setAdding(true);
    setErrorMsg("");
    setActionMsg("");
    try {
      const res = await api.post<DomainRecord>(
        `/domains/project/${selectedProjectId}`,
        { domain: candidate },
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
      const res = await api.post(`/domains/${dom.id}/verify`);
      const ssl = (res.data?.sslStatus || "").toUpperCase();
      if (ssl === "PENDING_PROXY") {
        setErrorMsg(
          `DNS verified for '${dom.domain}', but the Caddy route did not sync (app may not be deployed yet, or Caddy is unreachable). Deploy the app, then use Connect domain.`,
        );
      } else if (ssl === "FAILED") {
        setErrorMsg(
          `DNS verified for '${dom.domain}', but TLS provisioning failed. Check the DNS records still point at Semay, then use Connect domain to retry.`,
        );
      } else if (ssl === "PROVISIONING") {
        setActionMsg(`DNS verified and route synced for '${dom.domain}'. TLS certificate is still provisioning — HTTPS may not work yet.`);
      } else if (ssl === "LOCAL_INTERNAL") {
        setActionMsg(`Local domain '${dom.domain}' bound in Caddy with internal TLS (not a public certificate).`);
      } else {
        setActionMsg(`DNS verified for '${dom.domain}'${ssl ? ` (${sslStatusLabel(ssl, true)})` : ""}.`);
      }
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
    if (!confirm(`Clear the redirect on '${dom.domain}' and restore app routing?`)) return;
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
      const res = await api.delete(`/domains/${dom.id}`);
      // Server message is truthful about whether the Caddy route was
      // confirmed deleted or is pending the pruning reconciler.
      if (res.data?.proxySynced === false) {
        setErrorMsg(res.data.message || `Removed '${dom.domain}', but the proxy route removal was not confirmed.`);
      } else {
        setActionMsg(res.data?.message || `Removed custom domain '${dom.domain}'.`);
      }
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
          title="Domains"
          description="Connect your own web address (like yourshop.et) to an app, with free SSL so it opens safely over HTTPS. First step: add your domain below and copy the DNS record Semay shows you."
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
                <p className="text-xs text-[var(--text-muted)]">
                  {tlsStatus.mode === "INTERNAL_TLS"
                    ? `HTTP on :${tlsStatus.httpPort}, Caddy internal TLS on :${tlsStatus.httpsPort}. Set BASE_DOMAIN and CLOUDFLARE_API_TOKEN for public Let's Encrypt certificates.`
                    : `Serving automated TLS on :${tlsStatus.httpsPort} via Caddy.`}
                  {tlsStatus.edgeIpv4
                    ? ` Apex domains can use an A record to ${tlsStatus.edgeIpv4}.`
                    : ""}
                </p>
              </div>
            </div>
            <span
              className={`font-mono text-xs px-2 py-0.5 rounded border w-fit ${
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
          <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2">
            <span>{errorMsg}</span>
            <button type="button" onClick={() => void loadData()} className="underline font-semibold cursor-pointer min-h-10 px-2">Retry</button>
          </div>
        )}

        {actionMsg && (
          <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
            {actionMsg}
          </div>
        )}

        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only VIEWER access: you can inspect domains and DNS status, but adding, verifying, or removing domains needs an Owner or Developer.
          </p>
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
                placeholder="api.your-app.example or app.localhost"
                aria-label="Custom domain"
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
              title="No app web addresses yet"
              description="Deploy a project first to receive an HTTP/HTTPS endpoint."
              action={canMutate ? (
                <Link href="/new" className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-primary text-xs font-semibold">New project</Link>
              ) : undefined}
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {projects.map((p) => {
                const latest = p.deployments?.[0];
                const latestUrl =
                  latest?.url && (latest.status || "").toUpperCase() === "READY"
                    ? latest.url
                    : null;
                return (
                  <div
                    key={p.id}
                    className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <Link
                      href={`/projects/${p.id}`}
                      className="font-display font-semibold text-[var(--text-primary)] hover:text-[#10B981]"
                    >
                      {p.name}
                    </Link>
                    <div className="flex items-center gap-3">
                      <span className={`font-mono text-xs ${latestUrl ? "text-[#10B981]" : "text-[var(--text-muted)]"}`}>
                        {latestUrl || "Not deployed yet — no URL assigned"}
                      </span>
                      {latestUrl && (
                        <button
                          type="button"
                          onClick={() => void copyText(`proj-${p.id}`, latestUrl)}
                          className="min-w-10 min-h-10 inline-flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          title="Copy endpoint URL"
                          aria-label="Copy endpoint URL"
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
              Your domains &amp; redirects
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              {visibleDomains.length} of {domains.length} configured
            </span>
          </div>
          <div className="px-5 py-3 border-b border-[var(--border-hairline)] flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input type="text" value={domainSearch} onChange={(e) => setDomainSearch(e.target.value)}
                placeholder="Search domains..." aria-label="Search domains"
                className="h-10 w-full sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]" />
            </div>
            {(["all", "verified", "pending"] as const).map((f) => (
              <button key={f} type="button" aria-pressed={domainFilter === f}
                onClick={() => setDomainFilter(f)}
                className={`px-2.5 min-h-9 rounded text-xs font-mono border cursor-pointer ${
                  domainFilter === f
                    ? "border-[#10B981]/50 bg-[#10B981]/15 text-[#10B981]"
                    : "border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}>
                {f === "all" ? "All" : f === "verified" ? "Verified" : "Pending"}
              </button>
            ))}
            <button type="button" onClick={() => void loadData()} disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50 ml-auto">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-[var(--text-muted)]">Loading custom domains...</div>
          ) : domains.length > 0 && visibleDomains.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="No domains match"
              description="No domain matches the current search and filter."
              action={
                <button type="button" onClick={() => { setDomainSearch(""); setDomainFilter("all"); }}
                  className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                  Clear filters
                </button>
              }
            />
          ) : domains.length === 0 ? (
            <EmptyState
              icon={<Globe className="w-5 h-5" />}
              title="No custom domains attached"
              description={projects.length === 0 ? "Deploy a project first, then attach a custom domain to it." : canMutate ? "Add a domain above or inside any project's Domains tab to configure CNAME/TXT verification and HTTP redirects." : "No custom domains have been attached by an Owner or Developer yet."}
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {visibleDomains.map((dom) => {
                const target = dom.expectedTarget || null;
                const sslFailed = (dom.sslStatus || "").toUpperCase() === "FAILED";
                const sslLabel = sslFailed
                  ? "TLS failed · sync to retry"
                  : sslStatusLabel(dom.sslStatus, dom.verified);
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
                              className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-hairline)] font-mono text-xs text-[var(--text-muted)] hover:text-[#10B981]"
                            >
                              {dom.project.name}
                            </Link>
                          )}
                          {dom.redirectTo && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#10B981]/35 bg-[#10B981]/10 font-mono text-xs text-[#10B981]">
                              <ArrowRightLeft className="w-3 h-3" />
                              {dom.redirectStatusCode || 301} &rarr; {dom.redirectTo}
                            </span>
                          )}
                        </div>
                        {target ? (
                        <div className="flex items-center gap-2 font-mono text-xs text-[var(--text-muted)]">
                          <span>CNAME &rarr; {target}</span>
                          <button
                            type="button"
                            onClick={() => void copyText(`cname-${dom.id}`, target)}
                            className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer"
                          >
                            {copiedId === `cname-${dom.id}` ? (
                              <Check className="w-3 h-3 text-[#10B981]" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>{copiedId === `cname-${dom.id}` ? "Copied" : "Copy target"}</span>
                          </button>
                        </div>
                        ) : (
                          <p className="font-mono text-xs text-amber-400">
                            The API did not return a DNS target for this domain — use the TXT record below, or retry loading.
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium border ${
                            dom.verified
                              ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                              : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                          }`}
                        >
                          {dom.verified ? "Verified" : "DNS pending"}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium border ${sslFailed ? "border-rose-500/35 bg-rose-500/10 text-rose-400" : SSL_TONE_CLASSES[sslStatusTone(dom.sslStatus)]}`}
                        >
                          {sslLabel}
                        </span>
                      </div>
                    </div>

                    {!dom.verified && (
                      <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 font-mono text-xs text-[var(--text-muted)] space-y-1.5">
                        {dom.isLocalDomain ? (
                          <p>
                            Local domain detected (<span className="text-[var(--text-primary)]">{dom.domain}</span>). Click Verify DNS to bind it directly in Caddy.
                          </p>
                        ) : (
                          <>
                            {isApexDomain(dom.domain) && (
                              dom.aRecordTarget ? (
                                <p>
                                  Apex domain: most DNS providers cannot put a CNAME on the root. Add an A record (host <span className="text-[var(--text-primary)]">@</span> → <span className="text-[var(--text-primary)]">{dom.aRecordTarget}</span>)
                                  <button
                                    type="button"
                                    onClick={() => void copyText(`a-${dom.id}`, dom.aRecordTarget as string)}
                                    className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer"
                                  >
                                    {copiedId === `a-${dom.id}` ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                                    <span>{copiedId === `a-${dom.id}` ? "Copied" : "Copy A target"}</span>
                                  </button>
                                  {" "}to route traffic and prove ownership, or use the TXT record below to verify.
                                </p>
                              ) : (
                                <p className="text-amber-400">
                                  Apex domain: most DNS providers cannot put a CNAME on the root, and Semay has not published an A-record target (EDGE_IPV4 is not configured). Use the TXT record below to verify ownership, and prefer a www subdomain for traffic until an A-record target exists.
                                </p>
                              )
                            )}
                            <p>{target ? <>Add either a CNAME record (host <span className="text-[var(--text-primary)]">{dom.domain}</span> → <span className="text-[var(--text-primary)]">{target}</span>){dom.aRecordTarget && !isApexDomain(dom.domain) ? <>, an A record (host <span className="text-[var(--text-primary)]">{dom.domain}</span> → <span className="text-[var(--text-primary)]">{dom.aRecordTarget}</span>)</> : null} or a TXT verification record:</> : "Add this TXT verification record:"}</p>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-primary)]">
                              <span className="break-all">
                                _semay.{dom.domain} &rarr; {dom.verificationToken}
                              </span>
                              <button
                                type="button"
                                onClick={() => void copyText(`txt-${dom.id}`, dom.verificationToken)}
                                className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer shrink-0"
                              >
                                {copiedId === `txt-${dom.id}` ? (
                                  <Check className="w-3 h-3 text-[#10B981]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                <span>Copy TXT</span>
                              </button>
                            </div>
                            <p>Unverified claims expire after 7 days and free the name, so verify once your DNS records are in place. Verified domains are re-checked periodically and lose routing if the DNS proof disappears.</p>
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
                          placeholder="Target domain or URL (e.g. www.your-app.example)"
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
                      <div className="flex flex-wrap items-center gap-4 font-mono text-xs pt-1">
                        {!dom.verified ? (
                          <button
                            type="button"
                            disabled={verifyingId === dom.id}
                            onClick={() => handleVerifyDomain(dom)}
                            className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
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
                            className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3 h-3 ${verifyingId === dom.id ? "animate-spin" : ""}`}
                            />
                            <span>{verifyingId === dom.id ? "Connecting..." : "Connect domain"}</span>
                          </button>
                        )}
                        {dom.verified && (
                          <button
                            type="button"
                            onClick={() => openRedirectEditor(dom)}
                            className="inline-flex items-center gap-1 min-h-10 px-1 text-[#10B981] hover:underline cursor-pointer"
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
                            className="min-h-10 px-1 text-amber-400 hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Clear Redirect
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={removingId === dom.id}
                          onClick={() => handleRemoveDomain(dom)}
                          className="inline-flex items-center gap-1 min-h-10 px-1 text-rose-400 hover:underline cursor-pointer ml-auto disabled:opacity-50"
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
