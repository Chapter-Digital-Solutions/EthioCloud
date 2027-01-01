"use client";

import Link from "next/link";
import { Globe } from "lucide-react";
import type { CustomDomainItem } from "./types";
import { sslStatusLabel, sslStatusTone, SSL_TONE_CLASSES } from "./shared";

interface Props {
  domains: CustomDomainItem[] | null;
  loading: boolean;
}

export function DomainsSslLedger({ domains, loading }: Props) {
  const pending = (domains ?? []).filter(
    (d) => d.status !== "ACTIVE" || (d.sslStatus || "").toUpperCase() !== "SECURED",
  ).length;
  return (
    <section className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-[var(--text-muted)]" />
          <h2 className="font-display text-sm font-semibold text-[var(--text-primary)]">
            Domains &amp; SSL
          </h2>
        </div>
        <span className="flex items-center gap-3">
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {loading
              ? "loading…"
              : domains === null
                ? "unavailable"
                : `${domains.length} configured${pending > 0 ? ` · ${pending} need attention` : ""}`}
          </span>
          <Link href="/domains" className="text-xs text-[#10B981] hover:underline">
            Manage domains →
          </Link>
        </span>
      </div>

      {loading ? (
        <div className="h-12 rounded bg-[var(--bg-elevated)] animate-pulse" />
      ) : domains === null ? (
        <p className="text-xs text-amber-400 py-3">
          Domain status could not be loaded — open Manage domains to check DNS and TLS directly.
        </p>
      ) : domains.length === 0 ? (
        <p className="text-xs text-[var(--text-muted)] py-3">
          No custom domains configured. Deployed apps get an automatic Semay URL; attach your own
          domain from Manage domains when you are ready.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-y border-[var(--border-hairline)]">
          {domains.map((dom) => (
            <div
              key={dom.id}
              className="px-3.5 py-2.5 flex items-center justify-between gap-2 font-mono text-xs"
            >
              <div className="min-w-0">
                <p className="text-[var(--text-primary)] font-semibold truncate">{dom.domain}</p>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {dom.status === "ACTIVE" ? "DNS verified" : "DNS verification pending"}
                  {dom.redirectTo ? ` · redirects to ${dom.redirectTo}` : ""}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded text-xs border shrink-0 ${SSL_TONE_CLASSES[sslStatusTone(dom.sslStatus)]}`}
              >
                {sslStatusLabel(dom.sslStatus, dom.status === "ACTIVE")}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
