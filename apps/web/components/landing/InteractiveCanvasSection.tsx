"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Database, HardDrive, Link2, Layers } from "lucide-react";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

type VaultTab = "postgres" | "mongo" | "s3" | "autolink";

const TABS: { id: VaultTab; label: string; icon: typeof Database }[] = [
  { id: "postgres", label: "PostgreSQL 16", icon: Database },
  { id: "mongo", label: "MongoDB 7", icon: Layers },
  { id: "s3", label: "MinIO S3 Buckets", icon: HardDrive },
  { id: "autolink", label: "Auto-Linking (NEXT_PUBLIC_API_URL)", icon: Link2 },
];

export function InteractiveCanvasSection() {
  const [tab, setTab] = useState<VaultTab>("postgres");

  return (
    <section id="ch-workbench" className="relative py-36 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto w-full space-y-14">
        <div className="grid grid-cols-12 gap-8 items-end border-b border-[var(--border-hairline)] pb-10">
          <div className="col-span-12 lg:col-span-8 space-y-3">
            <ScrambleLabel
              text="SECTION 04 · DATABASE, STORAGE & AUTO-LINKING"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["Managed", "persistence,", "wired", "automatically."]}
                italicWord="wired"
              />
            </h2>
          </div>
          <div className="col-span-12 lg:col-span-4 font-mono text-xs text-[#10B981] lg:text-right">
            ENGINE: {tab.toUpperCase()} · PRIVATE MESH
          </div>
        </div>

        {/* Open Asymmetric Split (No Boxed Cards) */}
        <div className="grid grid-cols-12 gap-10 lg:gap-14 items-start font-mono text-xs">
          <div className="col-span-12 lg:col-span-4 border-t border-[var(--border-hairline)]">
            {TABS.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`w-full py-4 border-b border-[var(--border-hairline)] flex items-center justify-between cursor-pointer transition-colors ${
                    active
                      ? "text-[#10B981] font-semibold"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                  </span>
                  {active && <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />}
                </button>
              );
            })}
          </div>

          <div className="col-span-12 lg:col-span-8 lg:border-l border-[var(--border-hairline)] lg:pl-12 min-h-[200px] flex items-center">
            <AnimatePresence mode="wait">
              {tab === "postgres" && (
                <motion.div
                  key="postgres"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="w-full space-y-5"
                >
                  <div className="flex justify-between">
                    <span className="font-display text-xl font-bold text-[var(--text-primary)]">
                      PostgreSQL 16.4 · TLS 1.3 Enforced
                    </span>
                    <span className="text-[#10B981]">3.1ms INTERNAL RTT</span>
                  </div>
                  <div className="py-3 border-y border-[var(--border-hairline)] text-[var(--text-primary)] break-all">
                    postgresql://semay_app:••••••@pg-addis.internal:5432/shegerpay_prod
                  </div>
                  <div className="flex flex-wrap justify-between gap-4 text-[var(--text-muted)]">
                    <span>WAL Snapshots: Daily to MinIO S3</span>
                    <span>Connection Pool: 12 / 50 Active</span>
                  </div>
                </motion.div>
              )}

              {tab === "mongo" && (
                <motion.div
                  key="mongo"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="w-full space-y-5"
                >
                  <div className="flex justify-between">
                    <span className="font-display text-xl font-bold text-[var(--text-primary)]">
                      MongoDB 7 · WiredTiger Replica Set
                    </span>
                    <span className="text-[#10B981]">3.6ms INTERNAL RTT</span>
                  </div>
                  <div className="py-3 border-y border-[var(--border-hairline)] text-[var(--text-primary)] break-all">
                    mongodb://semay_doc:••••••@mongo-addis.internal:27017/shegerpay_events
                  </div>
                  <div className="flex flex-wrap justify-between gap-4 text-[var(--text-muted)]">
                    <span>Storage: NVMe SSD Volume</span>
                    <span>Automated mongodump Archive: Active</span>
                  </div>
                </motion.div>
              )}

              {tab === "s3" && (
                <motion.div
                  key="s3"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="w-full space-y-5"
                >
                  <div className="flex justify-between">
                    <span className="font-display text-xl font-bold text-[var(--text-primary)]">
                      MinIO S3 Object Storage · AES-256
                    </span>
                    <span className="text-[#10B981]">18.4 GB / 100 GB</span>
                  </div>
                  <div className="py-3 border-y border-[var(--border-hairline)] text-[var(--text-primary)]">
                    bucket://shegerpay-receipts · Presigned PUT/GET (60s TTL)
                  </div>
                  <div className="flex flex-wrap justify-between gap-4 text-[var(--text-muted)]">
                    <span>S3 SDK Compatible (AWS v4 Signer)</span>
                    <span>Zero Egress Fees Inside Addis Edge</span>
                  </div>
                </motion.div>
              )}

              {tab === "autolink" && (
                <motion.div
                  key="autolink"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="w-full space-y-5"
                >
                  <div className="flex justify-between">
                    <span className="font-display text-xl font-bold text-[var(--text-primary)]">
                      Backend-to-Frontend Auto-Linking
                    </span>
                    <span className="text-[#10B981]">SYNCED ON DEPLOY</span>
                  </div>
                  <div className="py-3 border-y border-[var(--border-hairline)] space-y-1.5 text-[var(--text-primary)]">
                    <div>NEXT_PUBLIC_API_URL=https://api.shegerpay.et</div>
                    <div>INTERNAL_API_HOST=http://shegerpay-api:3001</div>
                  </div>
                  <div className="text-[#10B981]">
                    ✓ Zero manual .env copy-pasting between frontend and backend services
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
