"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Globe, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import type { CustomDomainItem, DashboardProject } from "../../components/dashboard/types";
import { api } from "../../lib/api";

export default function DomainsPage() {
  const baseDomain = process.env.NEXT_PUBLIC_APP_BASE_DOMAIN;
  const [domains, setDomains] = useState<CustomDomainItem[]>([]);
  const [projects, setProjects] = useState<DashboardProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    Promise.all([
      api.get("/projects/metrics/overview").catch(() => ({ data: null })),
      api.get<DashboardProject[]>("/projects").catch(() => ({ data: [] })),
    ])
      .then(([ovRes, projRes]) => {
        if (Array.isArray(ovRes.data?.domains)) setDomains(ovRes.data.domains);
        if (Array.isArray(projRes.data)) setProjects(projRes.data);
      })
      .finally(() => setLoading(false));
  }, []);

  const copyDns = (id: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <ConsoleShell breadcrumb="Domains">
      <PageContainer>
        <PageHeader
          title="Domains"
          description="Generated project endpoints, custom domains, and Caddy HTTPS status."
        />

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
                    <span className="font-mono text-[11px] text-[#0EA5E9]">
                      {latestUrl || "Pending deployment"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Custom Domains & DNS */}
        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
              Custom domains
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
              description="Open any project and add a custom domain in its Domains tab to configure CNAME/TXT verification."
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {domains.map((dom) => {
                const dnsLabel = dom.status === "ACTIVE" ? "Verified" : "DNS pending";
                const sslLabel = dom.sslStatus === "SECURED" ? "HTTPS active" : "Issuing TLS";
                return (
                  <div
                    key={dom.id}
                    className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="font-mono font-semibold text-[var(--text-primary)] truncate">
                        {dom.domain}
                      </p>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--text-muted)]">
                        <span>CNAME &rarr; {dom.target}</span>
                        <button
                          type="button"
                          onClick={() => copyDns(dom.id, dom.target)}
                          className="inline-flex items-center gap-1 text-[#0EA5E9] hover:underline cursor-pointer"
                        >
                          {copiedId === dom.id ? (
                            <Check className="w-3 h-3 text-[#10B981]" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{copiedId === dom.id ? "Copied" : "Copy target"}</span>
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                          dom.status === "ACTIVE"
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                        }`}
                      >
                        {dnsLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                          dom.sslStatus === "SECURED"
                            ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                            : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                        }`}
                      >
                        {sslLabel}
                      </span>
                    </div>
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
