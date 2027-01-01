"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

const SECURITY_ROWS = [
  {
    num: "01",
    title: "AES-256-GCM Secret Vault",
    spec: "256-bit authenticated encryption",
    desc: "Environment variables and secrets are encrypted at rest, masked in the console by default, and only revealed when you explicitly ask.",
    previewLabel: "VAULT_CIPHER · AES-256-GCM",
    previewLines: [
      "EXAMPLE ONLY — not a real key",
      "DATABASE_URL=enc:gcm:9f4a21c8e7b0...",
      "CHAPA_SECRET_KEY=enc:gcm:41b0c2a9f1d2...",
      "STATUS: DECRYPTED IN MEMORY ONLY",
    ],
  },
  {
    num: "02",
    title: "Health-Checked Caddy Deploys",
    spec: "Health check before traffic switches",
    desc: "New containers are health-checked before Caddy switches traffic to them, so a broken build does not replace the version that was working.",
    previewLabel: "CADDY_INGRESS · EXAMPLE LOG",
    previewLines: [
      "[health] GET 127.0.0.1:41092/api/v1 -> 200 OK",
      "[caddy]  switching upstream after health check",
      "[caddy]  upstream switched -> v42 (:41092)",
      "STATUS: EXAMPLE — TIMING VARIES BY APP",
    ],
  },
  {
    num: "03",
    title: "SSL & Custom Domains",
    spec: "ACME certificates via Caddy",
    desc: "Attach custom domains and let Caddy obtain and renew Let's Encrypt certificates for them.",
    previewLabel: "ACME_TLS · EXAMPLE DOMAIN",
    previewLines: [
      "DOMAIN: api.your-app.example",
      "CHALLENGE: HTTP-01 verified",
      "TLS: certificate issued by Let's Encrypt",
      "STATUS: AUTO-RENEWAL ACTIVE",
    ],
  },
  {
    num: "04",
    title: "Database Backups to MinIO",
    spec: "Backup & restore from the console",
    desc: "Create database backups stored in MinIO object storage and restore them from the console. Keep an off-host copy of anything you cannot lose.",
    previewLabel: "MINIO_BACKUP · EXAMPLE",
    previewLines: [
      "SNAPSHOT: your-database-backup.tar.zst",
      "SIZE: depends on your database",
      "TARGET: MinIO object storage",
      "STATUS: EXAMPLE ONLY",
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
            className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
          />
          <h2
            className="text-[var(--text-primary)] leading-[0.98]"
            style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
          >
            <KineticHeadline
              words={["Security", "you", "can", "check", "yourself."]}
              italicWord="check"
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
                  aria-pressed={isActive}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onFocus={() => setActiveIdx(idx)}
                  onClick={() => setActiveIdx(idx)}
                  className="w-full min-h-11 text-left py-6 border-b border-[var(--border-hairline)] flex items-baseline justify-between gap-6 cursor-pointer group transition-colors semay-focusable"
                >
                  <div className="flex items-baseline gap-5">
                    <span
                      className={`font-mono text-xs transition-colors ${
                        isActive ? "semay-accent-text font-bold" : "text-[var(--text-muted)]"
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

          {/* Right 5 Cols: Example preview (illustrative lines, not live output) */}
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
                <div className="font-mono text-xs semay-accent-text">{current.previewLabel}</div>
                <p className="text-base text-[var(--text-muted)] leading-relaxed">{current.desc}</p>
                <div className="pt-4 border-t border-[var(--border-hairline)] font-mono text-xs space-y-2.5">
                  {current.previewLines.map((line) => (
                    <div key={line} className="text-[var(--text-primary)]">
                      <span className="semay-accent-text mr-2">&gt;</span>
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
