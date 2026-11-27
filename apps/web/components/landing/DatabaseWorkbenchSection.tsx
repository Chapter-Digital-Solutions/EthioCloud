"use client";

import { useState } from "react";
import { Check, Copy, Database, HardDrive, Link2, RefreshCw } from "lucide-react";

type EngineKey = "postgres" | "mongo" | "minio";

const ENGINES: Record<
  EngineKey,
  {
    label: string;
    version: string;
    uri: string;
    snapshot: string;
    size: string;
    icon: typeof Database;
  }
> = {
  postgres: {
    label: "PostgreSQL 16",
    version: "PG 16.4 · TLS 1.3",
    uri: "postgresql://semay_user:sec_9x4k@pg-addis.internal:5432/shegerpay_prod?sslmode=require",
    snapshot: "wal-2026-11-27T04:00Z.tar.zst",
    size: "1.42 GB compressed",
    icon: Database,
  },
  mongo: {
    label: "MongoDB 7",
    version: "Replica Set · WiredTiger",
    uri: "mongodb://semay_app:sec_7m2p@mongo-addis.internal:27017/shegerpay_events?authSource=admin",
    snapshot: "mongodump-2026-11-27.archive.gz",
    size: "680 MB compressed",
    icon: Database,
  },
  minio: {
    label: "MinIO S3 Storage",
    version: "S3-Compatible · AES-256",
    uri: "https://s3.semay.et/shegerpay-receipts (ACCESS_KEY=SMY_8912AF)",
    snapshot: "bucket-replication-verified",
    size: "18.6 GB / 100 GB",
    icon: HardDrive,
  },
};

export function DatabaseWorkbenchSection() {
  const [engine, setEngine] = useState<EngineKey>("postgres");
  const [copied, setCopied] = useState(false);

  const active = ENGINES[engine];

  const handleCopyUri = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(active.uri).catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="border-b border-[var(--border-hairline)]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 border-x border-[var(--border-hairline)] py-20 sm:py-28">
        <div className="max-w-2xl mb-12">
          <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#F59E0B] mb-2">
            02 — Managed Data &amp; Auto-Linking
          </p>
          <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text-primary)]">
            Databases, S3, and Frontend-Backend wiring in one studio.
          </h2>
        </div>

        <div className="grid lg:grid-cols-2 gap-6">
          {/* Left: Managed DB + S3 Studio */}
          <div className="semay-surface rounded-md overflow-hidden flex flex-col justify-between">
            <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(["postgres", "mongo", "minio"] as EngineKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setEngine(key)}
                    className={`px-3 py-1 rounded-sm font-mono text-xs cursor-pointer transition-colors ${
                      engine === key
                        ? "bg-[#F59E0B] text-[#0A0A0C] font-semibold"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {ENGINES[key].label}
                  </button>
                ))}
              </div>
              <span className="font-mono text-[11px] text-[#10B981]">
                {active.version}
              </span>
            </div>

            <div className="p-6 space-y-5 font-mono text-xs">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[var(--text-muted)] uppercase text-[11px]">
                    Connection URI
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyUri}
                    className="inline-flex items-center gap-1.5 text-[11px] text-[#F59E0B] hover:underline cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? "Copied" : "Copy URI"}</span>
                  </button>
                </div>
                <div className="p-3.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] break-all">
                  {active.uri}
                </div>
              </div>

              <div className="p-4 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)] uppercase flex items-center gap-1.5">
                    <RefreshCw className="w-3 h-3 text-[#10B981] animate-spin" style={{ animationDuration: "6s" }} />
                    Automated Snapshot
                  </span>
                  <p className="text-[var(--text-primary)]">{active.snapshot}</p>
                </div>
                <span className="text-[#10B981] shrink-0">{active.size}</span>
              </div>
            </div>
          </div>

          {/* Right: Real-Time Backend-to-Frontend Auto-Linking */}
          <div className="semay-surface rounded-md overflow-hidden flex flex-col justify-between">
            <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex items-center justify-between font-mono text-xs">
              <span className="text-[var(--text-primary)] inline-flex items-center gap-2">
                <Link2 className="w-3.5 h-3.5 text-[#F59E0B]" />
                Backend-to-Frontend Auto-Linking
              </span>
              <span className="text-[#10B981]">SYNCED ON DEPLOY</span>
            </div>

            <div className="p-6 space-y-5 font-mono text-xs">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                  <span className="text-[10px] uppercase text-[var(--text-muted)]">Backend Service</span>
                  <p className="text-[var(--text-primary)] font-semibold mt-1">shegerpay-api</p>
                  <p className="text-[#10B981] mt-1">https://api.shegerpay.et</p>
                </div>
                <div className="p-3.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                  <span className="text-[10px] uppercase text-[var(--text-muted)]">Frontend Service</span>
                  <p className="text-[var(--text-primary)] font-semibold mt-1">shegerpay-web</p>
                  <p className="text-[#F59E0B] mt-1">Auto-injected Env</p>
                </div>
              </div>

              <div className="p-4 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] space-y-2">
                <div className="text-[10px] uppercase text-[var(--text-muted)]">
                  Injected Build Environment
                </div>
                <div className="text-[var(--text-primary)]">
                  <span className="text-[#F59E0B]">NEXT_PUBLIC_API_URL</span>=https://api.shegerpay.et
                </div>
                <div className="text-[var(--text-primary)]">
                  <span className="text-[#F59E0B]">INTERNAL_API_HOST</span>=http://shegerpay-api:3001
                </div>
                <div className="text-[#10B981] pt-1">
                  ✓ Zero manual CORS or .env copy-pasting between services
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
