"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, AlertCircle, Lock, Globe } from "lucide-react";
import { api } from "../../../lib/api";
import { PageContainer } from "../../../components/console/PageContainer";
import { PageHeader } from "../../../components/console/PageHeader";
import { useOrgRole } from "../../../hooks/useOrgRole";

type EngineType = "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB";

const ENGINES: Array<{
  id: EngineType;
  name: string;
  tag: string;
  versions: string[];
  defaultVersion: string;
  desc: string;
}> = [
  {
    id: "POSTGRES",
    name: "PostgreSQL",
    tag: "Relational",
    versions: ["16", "15"],
    defaultVersion: "16",
    desc: "ACID relational engine with pg_hba.conf CIDR enforcement and MinIO snapshots.",
  },
  {
    id: "REDIS",
    name: "Redis",
    tag: "In-Memory",
    versions: ["7"],
    defaultVersion: "7",
    desc: "Sub-millisecond key-value cache, sessions, and BullMQ queues.",
  },
  {
    id: "MYSQL",
    name: "MySQL",
    tag: "Relational",
    versions: ["8"],
    defaultVersion: "8",
    desc: "High-throughput relational store on an isolated Docker bridge network.",
  },
  {
    id: "MONGODB",
    name: "MongoDB",
    tag: "Document",
    versions: ["7"],
    defaultVersion: "7",
    desc: "Flexible JSON document store for rapid iteration.",
  },
];

export default function NewDatabase() {
  const { canMutate } = useOrgRole();
  const [name, setName] = useState("");
  const [type, setType] = useState<EngineType>("POSTGRES");
  const [engineVersion, setEngineVersion] = useState("16");
  const [region, setRegion] = useState("addis-ababa-1");
  const [cpuLimit, setCpuLimit] = useState(0.5);
  const [memoryLimitMb, setMemoryLimitMb] = useState(512);
  const [publicAccess, setPublicAccess] = useState(false);
  const [ipWhitelist, setIpWhitelist] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
    }
  }, []);

  const currentEngine = ENGINES.find((e) => e.id === type) || ENGINES[0];

  const handleEngineSelect = (eng: (typeof ENGINES)[number]) => {
    setType(eng.id);
    setEngineVersion(eng.defaultVersion);
  };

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
        engineVersion,
        region,
        cpuLimit: Number(cpuLimit),
        memoryLimitMb: Number(memoryLimitMb),
        publicAccess,
        ipWhitelist: publicAccess ? ipWhitelist.trim() : "",
      });
      const id = res.data?.id ?? res.data?.data?.id;
      window.location.href = `/databases/${id}`;
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { message?: string | string[] } } })
        ?.response?.data?.message;
      setError(Array.isArray(msg) ? msg.join(", ") : msg || "Failed to provision database.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer>
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Provision database"
          description="Select an engine, allocate compute & RAM, and configure private/public network isolation."
          action={
            <Link
              href="/databases"
              className="h-9 px-3.5 rounded-md semay-btn-secondary inline-flex items-center text-xs font-mono text-[var(--text-muted)]"
            >
              &larr; Databases
            </Link>
          }
        />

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

          {!canMutate && (
            <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-400">
              Read-only VIEWER role cannot provision new databases.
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
                    onClick={() => handleEngineSelect(eng)}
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1 space-y-1.5">
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Instance Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="online_shop_db"
                required
                className="w-full h-10 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Version
              </label>
              <select
                value={engineVersion}
                onChange={(e) => setEngineVersion(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              >
                {currentEngine.versions.map((v) => (
                  <option key={v} value={v}>
                    {currentEngine.name} {v}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                Region
              </label>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              >
                <option value="addis-ababa-1">Addis Ababa (et-addis-1)</option>
              </select>
            </div>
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

            {/* Network Access Policy (Private by Default) */}
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                    {publicAccess ? (
                      <Globe className="w-3.5 h-3.5 text-amber-400" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-[#10B981]" />
                    )}
                    <span>Public Network Access</span>
                  </span>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    {publicAccess
                      ? "Publishes a host port and enforces your IP/CIDR whitelist on external connections."
                      : "Disabled (recommended). Database is only reachable privately by attached Semay apps."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPublicAccess(!publicAccess)}
                  className={`h-8 px-3 rounded-md border font-mono text-[11px] cursor-pointer shrink-0 ${
                    publicAccess
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                      : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  }`}
                >
                  {publicAccess ? "Enabled (Public + Whitelist)" : "Disabled (Private Only)"}
                </button>
              </div>

              {publicAccess && (
                <div className="space-y-1 pt-2 border-t border-[var(--border-hairline)]">
                  <label className="block font-mono text-[10px] uppercase text-[var(--text-muted)]">
                    Allowed External IPs / CIDRs
                  </label>
                  <input
                    type="text"
                    value={ipWhitelist}
                    onChange={(e) => setIpWhitelist(e.target.value)}
                    placeholder="203.0.113.10, 198.51.100.0/24 (leave empty to deny all external IPs)"
                    className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                  />
                  <span className="text-[10px] text-[var(--text-muted)] block">
                    Enforced via Docker network isolation{type === "POSTGRES" ? " and PostgreSQL pg_hba.conf" : ""}. Attached Semay apps always connect privately.
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || !canMutate}
            className="w-full h-11 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <span>{submitting ? "Provisioning..." : "Create Database"}</span>
            {!submitting && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </PageContainer>
  );
}
