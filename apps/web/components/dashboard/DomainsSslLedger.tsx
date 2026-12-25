"use client";

import { Globe } from "lucide-react";
import type { CustomDomainItem } from "./types";

interface Props {
  domains: CustomDomainItem[];
  loading: boolean;
}

export function DomainsSslLedger({ domains, loading }: Props) {
  const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN || "localhost";
  return (
    <section className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[var(--text-muted)]" />
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Domains &amp; Caddy TLS
          </h2>
        </div>
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          {domains.length} configured
        </span>
      </div>

      {loading ? (
        <div className="h-12 rounded bg-[var(--bg-elevated)] animate-pulse" />
      ) : domains.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-3">
          No custom domains configured. Apps receive an automatic <span className="font-mono">*.{baseDomain}</span> route.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
          {domains.map((dom) => (
            <div
              key={dom.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-2 font-mono text-xs"
            >
              <div className="min-w-0">
                <p className="text-[var(--text-primary)] font-semibold truncate">
                  {dom.domain}
                </p>
                <p className="text-[10px] text-[var(--text-muted)] truncate">
                  CNAME &rarr; {dom.target}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-[10px] border shrink-0 ${
                  dom.sslStatus === "SECURED"
                    ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                    : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                }`}
              >
                {dom.sslStatus === "SECURED" ? "TLS 1.3" : "Pending"}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
