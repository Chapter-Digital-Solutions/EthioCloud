"use client";

import { useEffect, useState } from "react";
import { KeyRound, Copy, Check } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { useOrgRole } from "../../hooks/useOrgRole";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function ApiKeysPage() {
  const { orgId, role } = useOrgRole();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
    }
  }, []);

  const copyOrgId = () => {
    if (!orgId) return;
    navigator.clipboard.writeText(orgId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <ConsoleShell breadcrumb="API Keys">
      <div className="space-y-8 max-w-3xl">
        <section className="space-y-2 pb-6 border-b border-[var(--border-hairline)]">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
            PROGRAMMATIC ACCESS
          </p>
          <h1
            className="font-display font-bold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
          >
            API{" "}
            <span className="font-serif italic font-normal text-[#10B981]">Access</span>.
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Semay authenticates browser sessions via httpOnly cookies and scopes requests by workspace ID.
          </p>
        </section>

        <section className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-5">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#10B981]" />
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Workspace Context Headers
            </h2>
          </div>

          <div className="space-y-3 font-mono text-xs">
            <div className="p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  API Base Endpoint
                </p>
                <p className="text-[var(--text-primary)] mt-0.5">{API_URL}</p>
              </div>
            </div>

            <div className="p-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  Active x-organization-id ({role})
                </p>
                <p className="text-[var(--text-primary)] mt-0.5 truncate">
                  {orgId || "Personal Workspace (default)"}
                </p>
              </div>
              {orgId && (
                <button
                  type="button"
                  onClick={copyOrgId}
                  className="h-8 px-2.5 rounded semay-btn-secondary inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-[#10B981]" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              )}
            </div>
          </div>
        </section>
      </div>
    </ConsoleShell>
  );
}
