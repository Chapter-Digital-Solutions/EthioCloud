"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

const SECURITY_ROWS = [
  {
    num: "01",
    title: "AES-256-GCM Secret Vault",
    spec: "256-bit authenticated encryption",
    desc: "Environment variables, API keys, and database credentials are encrypted with AES-256-GCM at rest and injected strictly into container memory.",
    previewLabel: "VAULT_CIPHER · AES-256-GCM",
    previewLines: [
      "KEY_ID: smy_vault_prod_09",
      "DATABASE_URL=enc:gcm:9f4a21c8e7b0...",
      "CHAPA_SECRET_KEY=enc:gcm:41b0c2a9f1d2...",
      "STATUS: DECRYPTED IN MEMORY ONLY",
    ],
  },
  {
    num: "02",
    title: "Zero-Downtime Caddy Swap",
    spec: "< 1.2s atomic upstream cutover",
    desc: "New containers pass /api/v1 health checks on an isolated port before Caddy atomically swaps live traffic and drains old connections with zero dropped requests.",
    previewLabel: "CADDY_INGRESS · ATOMIC SWAP",
    previewLines: [
      "[health] GET 127.0.0.1:41092/api/v1 -> 200 OK",
      "[caddy]  draining v41 sockets (0 dropped)",
      "[caddy]  upstream switched -> v42 (:41092)",
      "STATUS: 100% ZERO-DOWNTIME CUTOVER",
    ],
  },
  {
    num: "03",
    title: "Wildcard SSL & Custom Domains",
    spec: "ACME TLS 1.3 · HTTP/3 QUIC",
    desc: "Attach custom apex or wildcard domains with automated Let's Encrypt certificate issuance, renewal, and HTTP/3 termination.",
    previewLabel: "ACME_TLS · *.SHEGERPAY.ET",
    previewLines: [
      "DOMAIN: api.shegerpay.et",
      "CHALLENGE: HTTP-01 verified (380ms)",
      "CIPHER: TLS 1.3 · ECDSA P-256",
      "STATUS: AUTO-RENEWAL ACTIVE",
    ],
  },
  {
    num: "04",
    title: "Automated MinIO Snapshots",
    spec: "Daily compressed WAL & S3 backups",
    desc: "Scheduled PostgreSQL and MongoDB dumps stream directly to encrypted MinIO S3 buckets with one-click point-in-time recovery.",
    previewLabel: "MINIO_BACKUP · DAILY SNAPSHOT",
    previewLines: [
      "SNAPSHOT: pg-wal-2026-11-27T04:00Z.tar.zst",
      "SIZE: 1.42 GB (zstd compressed)",
      "TARGET: bucket://semay-backups-addis",
      "STATUS: CHECKSUM VERIFIED",
    ],
  },
];

export function SecurityMatrixSection() {
  const [activeIdx, setActiveIdx] = useState(0);
  const current = SECURITY_ROWS[activeIdx];

  return (
    <section id="ch-security" className="relative py-36 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto w-full space-y-14">
        <div className="max-w-3xl space-y-3">
          <ScrambleLabel
            text="SECTION 05 · SECURITY, DOMAINS & ROLLBACKS"
            className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
          />
          <h2
            className="text-[var(--text-primary)] leading-[0.98]"
            style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
          >
            <KineticHeadline
              words={["Hardened", "for", "production", "workloads."]}
              italicWord="production"
            />
          </h2>
        </div>

        {/* Asymmetric 12-Col Editorial Index List + Live Preview (Zero Card Grid) */}
        <div className="grid grid-cols-12 gap-10 lg:gap-14 items-start">
          {/* Left 7 Cols: Interactive Index Rows */}
          <div className="col-span-12 lg:col-span-7 border-t border-[var(--border-hairline)]">
            {SECURITY_ROWS.map((row, idx) => {
              const isActive = idx === activeIdx;
              return (
                <button
                  key={row.num}
                  type="button"
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => setActiveIdx(idx)}
                  className="w-full text-left py-6 border-b border-[var(--border-hairline)] flex items-baseline justify-between gap-6 cursor-pointer group transition-colors"
                >
                  <div className="flex items-baseline gap-5">
                    <span
                      className={`font-mono text-xs transition-colors ${
                        isActive ? "text-[#10B981] font-bold" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {row.num} /
                    </span>
                    <span
                      className={`font-display text-xl sm:text-2xl font-bold transition-colors ${
                        isActive
                          ? "text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {row.title}
                    </span>
                  </div>

                  <span className="hidden sm:inline font-mono text-xs text-[var(--text-muted)] shrink-0">
                    {row.spec}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Right 5 Cols: Open Live Preview */}
          <div className="col-span-12 lg:col-span-5 lg:border-l border-[var(--border-hairline)] lg:pl-10">
            <AnimatePresence mode="wait">
              <motion.div
                key={current.num}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                className="space-y-6"
              >
                <div className="font-mono text-xs text-[#10B981]">{current.previewLabel}</div>
                <p className="text-base text-[var(--text-muted)] leading-relaxed">{current.desc}</p>
                <div className="pt-4 border-t border-[var(--border-hairline)] font-mono text-xs space-y-2.5">
                  {current.previewLines.map((line) => (
                    <div key={line} className="text-[var(--text-primary)]">
                      <span className="text-[#10B981] mr-2">&gt;</span>
                      {line}
                    </div>
                  ))}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
