"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, AlertCircle } from "lucide-react";
import { api } from "../../../lib/api";
import { ConsoleShell } from "../../../components/console/ConsoleShell";

type EngineType = "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB";

const ENGINES: Array<{
  id: EngineType;
  name: string;
  tag: string;
  desc: string;
}> = [
  {
    id: "POSTGRES",
    name: "PostgreSQL 16",
    tag: "Relational",
    desc: "ACID relational engine with JSONB, extensions, and MinIO snapshots.",
  },
  {
    id: "REDIS",
    name: "Redis 7",
    tag: "In-Memory",
    desc: "Sub-millisecond key-value cache, sessions, and BullMQ queues.",
  },
  {
    id: "MYSQL",
    name: "MySQL 8",
    tag: "Relational",
    desc: "High-throughput relational store for web and legacy workloads.",
  },
  {
    id: "MONGODB",
    name: "MongoDB 7",
    tag: "Document",
    desc: "Flexible JSON document store for rapid iteration.",
  },
];

export default function NewDatabase() {
  const [name, setName] = useState("");
  const [type, setType] = useState<EngineType>("POSTGRES");
  const [cpuLimit, setCpuLimit] = useState(0.5);
  const [memoryLimitMb, setMemoryLimitMb] = useState(512);
  const [ipWhitelist, setIpWhitelist] = useState("0.0.0.0/0");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Database name is required.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await api.post("/databases", {
        name: name.trim(),
        type,
        cpuLimit: Number(cpuLimit),
        memoryLimitMb: Number(memoryLimitMb),
        ipWhitelist: ipWhitelist.trim() || "0.0.0.0/0",
      });
      const id = res.data?.id ?? res.data?.data?.id;
      window.location.href = `/databases/${id}`;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string } } })?.response?.data
        ?.message;
      setError(msg || "Failed to provision database.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ConsoleShell breadcrumb="databases / new">
      <div className="max-w-3xl space-y-8">
        <section className="flex items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              DATABASE PROVISIONING
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.75rem, 3vw, 2.35rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Provision a{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                database
              </span>
              .
            </h1>
          </div>

          <Link
            href="/databases"
            className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)]"
          >
            &larr; Databases
          </Link>
        </section>

        <form
          onSubmit={handleSubmit}
          className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 space-y-6"
        >
          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Select Engine
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ENGINES.map((eng) => {
                const active = type === eng.id;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    onClick={() => setType(eng.id)}
                    className={`p-4 rounded-md border text-left transition-colors cursor-pointer space-y-1 ${
                      active
                        ? "border-[#10B981] bg-[#10B981]/10"
                        : "border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-semibold text-sm text-[var(--text-primary)]">
                        {eng.name}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {eng.tag}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                      {eng.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
              Instance Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="shegerpay-prod-db"
              required
              className="w-full h-11 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
            />
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase text-[var(--text-muted)]">
                  Compute (vCPU Limit)
                </label>
                <select
                  value={cpuLimit}
                  onChange={(e) => setCpuLimit(parseFloat(e.target.value))}
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                >
                  <option value={0.25}>0.25 vCPU (Dev / Micro)</option>
                  <option value={0.5}>0.5 vCPU (Standard)</option>
                  <option value={1.0}>1.0 vCPU (Pro)</option>
                  <option value={2.0}>2.0 vCPU (High Performance)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase text-[var(--text-muted)]">
                  RAM Allocation
                </label>
                <select
                  value={memoryLimitMb}
                  onChange={(e) => setMemoryLimitMb(parseInt(e.target.value, 10))}
                  className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
                >
                  <option value={256}>256 MB RAM</option>
                  <option value={512}>512 MB RAM (Standard)</option>
                  <option value={1024}>1024 MB (1 GB) RAM</option>
                  <option value={2048}>2048 MB (2 GB) RAM</option>
                  <option value={4096}>4096 MB (4 GB) RAM</option>
                </select>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block font-mono text-[10px] uppercase text-[var(--text-muted)]">
                Access Whitelist (CIDRs or IPs)
              </label>
              <input
                type="text"
                value={ipWhitelist}
                onChange={(e) => setIpWhitelist(e.target.value)}
                placeholder="0.0.0.0/0 (or specific IPs: 192.168.1.1, 10.0.0.0/16)"
                className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              />
              <span className="text-[10px] text-[var(--text-muted)]">Default 0.0.0.0/0 allows connection from any authorized client with credentials.</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <span>{submitting ? "Provisioning..." : "Provision Database"}</span>
            {!submitting && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </ConsoleShell>
  );
}
