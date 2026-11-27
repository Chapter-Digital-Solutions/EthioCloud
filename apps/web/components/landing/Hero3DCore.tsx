"use client";

import { useState } from "react";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { Globe, Terminal, Database, Activity, Cpu, HardDrive, ArrowUpRight } from "lucide-react";

type WorkbenchTab = "preview" | "logs" | "storage";

const BUILD_LOGS = [
  { ts: "12:41:02.114", tag: "WEBHOOK", msg: "push main -> abebe/shegerpay@8f31c0a", color: "text-[var(--text-muted)]" },
  { ts: "12:41:02.490", tag: "BUILDKIT", msg: "layer cache hit: node:20-alpine (0.4s)", color: "text-[var(--text-primary)]" },
  { ts: "12:41:06.821", tag: "DOCKER", msg: "built image semay/shegerpay-api:v42 (118MB)", color: "text-[var(--text-primary)]" },
  { ts: "12:41:07.105", tag: "VAULT", msg: "injected 12 AES-256-GCM encrypted env vars", color: "text-[#F59E0B]" },
  { ts: "12:41:07.612", tag: "AUTO-LINK", msg: "NEXT_PUBLIC_API_URL=https://api.shegerpay.et", color: "text-[#F59E0B]" },
  { ts: "12:41:08.040", tag: "CADDY", msg: "zero-downtime upstream swap -> :41092", color: "text-[#10B981]" },
  { ts: "12:41:08.219", tag: "ACME", msg: "TLS 1.3 certificate verified for *.shegerpay.et", color: "text-[#10B981]" },
];

export function Hero3DCore() {
  const [tab, setTab] = useState<WorkbenchTab>("preview");
  const [selectedService, setSelectedService] = useState<"web" | "api" | "pg">("api");

  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);

  const rotateX = useSpring(useTransform(mouseY, [-0.5, 0.5], [4.5, -4.5]), {
    stiffness: 180,
    damping: 26,
  });
  const rotateY = useSpring(useTransform(mouseX, [-0.5, 0.5], [-5.5, 5.5]), {
    stiffness: 180,
    damping: 26,
  });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handlePointerLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={{ perspective: 1400 }}
      className="w-full"
    >
      <motion.div
        style={{ rotateX, rotateY, transformStyle: "preserve-3d" }}
        className="semay-surface rounded-md overflow-hidden shadow-[0_30px_80px_-28px_rgba(0,0,0,0.65)]"
      >
        {/* ── Workbench Top Chrome ── */}
        <div className="px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-elevated)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
              <span className="w-2.5 h-2.5 rounded-full bg-[var(--border-strong)]" />
            </div>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">
              workspace / <span className="text-[var(--text-primary)]">shegerpay-prod</span>
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#10B981]/10 border border-[#10B981]/30 font-mono text-[10px] text-[#10B981]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#10B981] animate-pulse" />
              ADDIS-EDGE-01
            </span>
          </div>

          {/* Interactive Workbench Tabs */}
          <div className="flex items-center gap-1 bg-[var(--bg-canvas)] p-1 rounded-md border border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setTab("preview")}
              className={`px-2.5 py-1 rounded-sm font-mono text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                tab === "preview"
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Globe className="w-3 h-3 text-[#F59E0B]" />
              <span>Live App Preview</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("logs")}
              className={`px-2.5 py-1 rounded-sm font-mono text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                tab === "logs"
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Terminal className="w-3 h-3 text-[#F59E0B]" />
              <span>WebSocket Build Logs</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("storage")}
              className={`px-2.5 py-1 rounded-sm font-mono text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                tab === "storage"
                  ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <Database className="w-3 h-3 text-[#F59E0B]" />
              <span>PostgreSQL &amp; S3</span>
            </button>
          </div>
        </div>

        {/* ── Tab 1: Live App Preview + Packet Schematic ── */}
        {tab === "preview" && (
          <div className="grid lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--border-hairline)]">
            <div className="lg:col-span-8 p-6 sm:p-8 relative">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                    Live Traffic Schematic
                  </p>
                  <p className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                    Click a node to inspect container telemetry
                  </p>
                </div>
                <span className="font-mono text-xs text-[#10B981]">14ms avg RTT</span>
              </div>

              {/* Architectural Schematic with Animated Packets */}
              <div className="relative py-6">
                <svg
                  viewBox="0 0 720 120"
                  className="hidden sm:block w-full h-24 pointer-events-none"
                  fill="none"
                >
                  <path
                    d="M 110 60 L 340 60"
                    stroke="var(--border-strong)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <path
                    d="M 380 60 L 610 60"
                    stroke="var(--border-strong)"
                    strokeWidth="1.5"
                    strokeDasharray="4 4"
                  />
                  <circle r="4" fill="#F59E0B">
                    <animateMotion dur="2s" repeatCount="indefinite" path="M 110 60 L 340 60" />
                  </circle>
                  <circle r="4" fill="#10B981">
                    <animateMotion dur="1.8s" repeatCount="indefinite" path="M 380 60 L 610 60" />
                  </circle>
                </svg>

                <div className="sm:absolute sm:inset-x-0 sm:top-1/2 sm:-translate-y-1/2 grid sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedService("web")}
                    className={`p-3.5 rounded-md text-left cursor-pointer transition-colors border ${
                      selectedService === "web"
                        ? "bg-[var(--bg-elevated)] border-[#F59E0B]"
                        : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#F59E0B]">Edge</span>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                    </div>
                    <p className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                      app.shegerpay.et
                    </p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                      Next.js 15 · TLS 1.3
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedService("api")}
                    className={`p-3.5 rounded-md text-left cursor-pointer transition-colors border ${
                      selectedService === "api"
                        ? "bg-[var(--bg-elevated)] border-[#F59E0B]"
                        : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#F59E0B]">Container</span>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                    </div>
                    <p className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                      api.shegerpay.et
                    </p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                      NestJS · Docker :3001
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedService("pg")}
                    className={`p-3.5 rounded-md text-left cursor-pointer transition-colors border ${
                      selectedService === "pg"
                        ? "bg-[var(--bg-elevated)] border-[#F59E0B]"
                        : "bg-[var(--bg-canvas)] border-[var(--border-hairline)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#F59E0B]">Vault</span>
                      <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                    </div>
                    <p className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                      pg-primary + s3
                    </p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)] mt-1">
                      PG 16 · MinIO :9000
                    </p>
                  </button>
                </div>
              </div>
            </div>

            {/* Right Telemetry Panel */}
            <div className="lg:col-span-4 p-6 bg-[var(--bg-canvas)] space-y-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                  Container Telemetry
                </span>
                <Activity className="w-3.5 h-3.5 text-[#10B981]" />
              </div>

              <div className="space-y-3 font-mono text-xs">
                <div className="p-3 rounded-md semay-surface flex items-center justify-between">
                  <span className="text-[var(--text-muted)] inline-flex items-center gap-2">
                    <Cpu className="w-3.5 h-3.5 text-[#F59E0B]" />
                    CPU Load
                  </span>
                  <span className="text-[var(--text-primary)] font-semibold">
                    {selectedService === "web" ? "9.4%" : selectedService === "api" ? "14.2%" : "6.8%"}
                  </span>
                </div>

                <div className="p-3 rounded-md semay-surface flex items-center justify-between">
                  <span className="text-[var(--text-muted)] inline-flex items-center gap-2">
                    <HardDrive className="w-3.5 h-3.5 text-[#F59E0B]" />
                    Memory
                  </span>
                  <span className="text-[var(--text-primary)] font-semibold">
                    {selectedService === "web"
                      ? "142 / 512 MB"
                      : selectedService === "api"
                        ? "218 / 1024 MB"
                        : "312 / 1024 MB"}
                  </span>
                </div>

                <div className="p-3 rounded-md semay-surface flex items-center justify-between">
                  <span className="text-[var(--text-muted)]">Endpoint</span>
                  <span className="text-[#10B981] inline-flex items-center gap-1">
                    {selectedService === "web"
                      ? "200 OK"
                      : selectedService === "api"
                        ? ":3001 UP"
                        : ":5432 TLS"}
                    <ArrowUpRight className="w-3 h-3" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ── Tab 2: WebSocket Build Logs ── */}
        {tab === "logs" && (
          <div className="p-6 bg-[var(--bg-canvas)] font-mono text-xs space-y-2.5">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)] text-[11px] text-[var(--text-muted)]">
              <span>ws://api.semay.et/deployments/dep_8f31c0a/stream</span>
              <span className="text-[#10B981]">CONNECTED · 6.1s TOTAL</span>
            </div>
            {BUILD_LOGS.map((row) => (
              <div key={row.ts} className="flex flex-wrap sm:flex-nowrap items-baseline gap-3">
                <span className="text-[var(--text-muted)] shrink-0">{row.ts}</span>
                <span className="px-1.5 py-0.5 rounded-sm bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[10px] text-[#F59E0B] shrink-0">
                  {row.tag}
                </span>
                <span className={row.color}>{row.msg}</span>
              </div>
            ))}
          </div>
        )}

        {/* ── Tab 3: PostgreSQL & S3 ── */}
        {tab === "storage" && (
          <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[var(--border-hairline)] bg-[var(--bg-canvas)]">
            <div className="p-6 space-y-3 font-mono text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] uppercase text-[11px]">PostgreSQL 16</span>
                <span className="text-[#10B981]">HEALTHY · 3.1ms</span>
              </div>
              <div className="p-3 rounded-md semay-surface text-[var(--text-primary)] break-all">
                postgres://semay_app:••••••@pg-internal:5432/shegerpay
              </div>
              <div className="flex justify-between text-[var(--text-muted)] pt-1">
                <span>Active Connections: 11 / 50</span>
                <span>Last WAL Snapshot: 12m ago</span>
              </div>
            </div>

            <div className="p-6 space-y-3 font-mono text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[var(--text-muted)] uppercase text-[11px]">MinIO S3 Storage</span>
                <span className="text-[#F59E0B]">20.4 GB / 100 GB</span>
              </div>
              <div className="p-3 rounded-md semay-surface flex items-center justify-between">
                <span className="text-[var(--text-primary)]">bucket://shegerpay-receipts</span>
                <span className="text-[#10B981]">AES-256</span>
              </div>
              <div className="flex justify-between text-[var(--text-muted)] pt-1">
                <span>Presigned PUT TTL: 60s</span>
                <span>Daily Backup: Enabled</span>
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
