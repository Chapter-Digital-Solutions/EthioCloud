"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, AlertCircle, Lock, Globe } from "lucide-react";
import { api, getApiErrorMessage } from "../../../lib/api";
import { PageContainer } from "../../../components/console/PageContainer";
import { PageHeader } from "../../../components/console/PageHeader";
import { useOrgRole } from "../../../hooks/useOrgRole";
import { isValidIpOrCidr, isQuotaOrSpendError } from "../../../components/dashboard/shared";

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
  const [quotaError, setQuotaError] = useState(false);
  const [spendWarning, setSpendWarning] = useState("");

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    // Surface Birr Spend Guard risk before provisioning, not after a failure.
    api
      .get("/billing/spend-guard")
      .then((res) => {
        const g = res.data;
        if (g?.status === "exceeded") {
          setSpendWarning(
            `Birr Spend Guard cap reached (${g.spentEtb?.toLocaleString()} / ${g.monthlyCapEtb?.toLocaleString()} ETB) — provisioning a new database will be blocked until the cap is raised or the period resets.`,
          );
        } else if (g?.status === "warning") {
          setSpendWarning(
            `Birr Spend Guard warning: ${g.spentEtb?.toLocaleString()} / ${g.monthlyCapEtb?.toLocaleString()} ETB spent this period.`,
          );
        }
      })
      .catch(() => {});
  }, []);

  const currentEngine = ENGINES.find((e) => e.id === type) || ENGINES[0];

  const handleEngineSelect = (eng: (typeof ENGINES)[number]) => {
    setType(eng.id);
    setEngineVersion(eng.defaultVersion);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/.test(name.trim())) {
      setError(
        "Name must be 2–63 characters: letters, numbers, hyphens, or underscores, starting with a letter or number.",
      );
      return;
    }
    if (publicAccess && ipWhitelist.trim()) {
      const bad = ipWhitelist.split(",").map((e) => e.trim()).filter(Boolean).filter((e) => !isValidIpOrCidr(e));
      if (bad.length > 0) {
        setError(`These allowed addresses are not valid IPs: ${bad.join(", ")}. Use e.g. 203.0.113.10 or 198.51.100.0/24.`);
        return;
      }
    }
    if (publicAccess && !ipWhitelist.trim()) {
      if (
        !window.confirm(
          "Public access with an empty IP whitelist denies all external IPs (attached Semay apps still connect privately). Create it anyway?",
        )
      ) {
        return;
      }
    }
    setSubmitting(true);
    setError("");
    setQuotaError(false);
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
      window.location.href = id ? `/databases/${id}` : "/databases";
    } catch (err: unknown) {
      setQuotaError(isQuotaOrSpendError(err));
      setError(getApiErrorMessage(err, "Could not create the database. Try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PageContainer>
      <div className="max-w-3xl space-y-6">
        <PageHeader
          title="Create a database"
          description="Add a database for your app. First step: pick the type (for example PostgreSQL) and size, then choose who can connect to it."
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
          {spendWarning && (
            <div role="alert" className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-300 flex flex-wrap items-center gap-2">
              <span>{spendWarning}</span>
              <Link href="/billing" className="underline font-semibold">Review billing</Link>
            </div>
          )}
          {error && (
            <div role="alert" className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex flex-wrap items-center gap-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
              {quotaError && (
                <Link href="/billing" className="underline font-semibold">Check plan &amp; Spend Guard</Link>
              )}
            </div>
          )}

          {!canMutate && (
            <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-400">
              Read-only viewers cannot create databases.
            </div>
          )}

          <div className="space-y-2">
            <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
              Select Engine
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {ENGINES.map((eng) => {
                const active = type === eng.id;
                return (
                  <button
                    key={eng.id}
                    type="button"
                    aria-pressed={active}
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
                      <span className="font-mono text-[12px] text-[var(--text-muted)]">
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
              <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                Instance Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="online_shop_db"
                required
                minLength={2}
                maxLength={63}
                pattern="[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}"
                title="2–63 characters: letters, numbers, hyphens, or underscores"
                className="w-full h-10 px-3.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]/60 focus:outline-none focus:border-[var(--border-strong)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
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
              <label className="block font-mono text-[12px] uppercase tracking-wider text-[var(--text-muted)]">
                Region
              </label>
              <select
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)]"
              >
                <option value="addis-ababa-1">Addis Ababa (et-addis-1) — only region</option>
              </select>
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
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
                <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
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
                  <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
                    {publicAccess
                      ? type === "POSTGRES"
                        ? "Publishes a host port; PostgreSQL pg_hba.conf enforces your IP/CIDR whitelist on external connections."
                        : `Publishes a host port. ${currentEngine.name} has no engine-level CIDR filtering: an empty whitelist binds loopback-only (127.0.0.1), while 0.0.0.0/0 means password-authenticated access from anywhere.`
                      : "Disabled (recommended). Database is only reachable privately by attached Semay apps."}
                  </p>
                </div>
                <button
                  type="button"
                  aria-pressed={publicAccess}
                  onClick={() => setPublicAccess(!publicAccess)}
                  className={`h-8 px-3 rounded-md border font-mono text-[12px] cursor-pointer shrink-0 ${
                    publicAccess
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
                      : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                  }`}
                >
                  {publicAccess ? "On (public, allowed IPs only)" : "Disabled (Private Only)"}
                </button>
              </div>

              {publicAccess && (
                <div className="space-y-1 pt-2 border-t border-[var(--border-hairline)]">
                  <label className="block font-mono text-[12px] uppercase text-[var(--text-muted)]">
                    Allowed External IPs / CIDRs
                  </label>
                  <input
                    type="text"
                    value={ipWhitelist}
                    onChange={(e) => setIpWhitelist(e.target.value)}
                    placeholder="203.0.113.10, 198.51.100.0/24 (leave empty to deny all external IPs)"
                    className="w-full h-10 px-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-xs text-[var(--text-primary)]"
                  />
                  <span className="text-[12px] text-[var(--text-muted)] block">
                    {type === "POSTGRES"
                      ? "Enforced via Docker network isolation and PostgreSQL pg_hba.conf. Attached Semay apps always connect privately."
                      : "For this engine only loopback-only (empty) or 0.0.0.0/0 (open, password-authenticated) are meaningful. Attached Semay apps always connect privately."}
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
            <span>{submitting ? "Creating..." : "Create database"}</span>
            {!submitting && <ArrowRight className="w-4 h-4" />}
          </button>
        </form>
      </div>
    </PageContainer>
  );
}
