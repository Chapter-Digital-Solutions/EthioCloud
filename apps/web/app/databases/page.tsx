"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Database, Plus, RefreshCw, Search, AlertTriangle } from "lucide-react";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { useOrgRole } from "../../hooks/useOrgRole";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate, formatRelativeTime } from "../../lib/format";

interface DatabaseInstance {
  id: string;
  name: string;
  type: "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB";
  engineVersion?: string;
  region?: string;
  status: string;
  publicAccess?: boolean;
  host: string;
  port: number | null;
  internalHost?: string;
  internalPort?: number;
  dbName: string;
  createdAt: string;
}

export default function DatabasesList() {
  const { canMutate } = useOrgRole();
  const [databases, setDatabases] = useState<DatabaseInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [engineFilter, setEngineFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sort, setSort] = useState<"recent" | "name">("recent");

  const load = () => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
    setLoading(true);
    setLoadError("");
    api
      .get<DatabaseInstance[]>("/databases")
      .then((res) => {
        if (Array.isArray(res.data)) setDatabases(res.data);
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.removeItem("user");
          window.location.href = "/login";
          return;
        } else {
          setLoadError(
            `Databases could not be loaded — this list may be incomplete, not empty. (${getApiErrorMessage(err)})`,
          );
        }
      })
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const rows = databases.filter((db) => {
      if (engineFilter !== "ALL" && db.type !== engineFilter) return false;
      if (statusFilter !== "ALL" && (db.status || "").toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return [db.name, db.type, db.dbName, db.status].filter(Boolean).join(" ").toLowerCase().includes(q);
    });
    return [...rows].sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [databases, searchQuery, engineFilter, statusFilter, sort]);

  return (
    <PageContainer>
        <PageHeader
          title="Databases"
          description="Databases Semay runs for you — PostgreSQL, Redis, MySQL and MongoDB. First step: create one, then connect it to your project."
          action={
            canMutate ? (
              <Link
                href="/databases/new"
                className="h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create database</span>
              </Link>
            ) : undefined
          }
        />

        {loadError && (<div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444]">{loadError} <button type="button" className="underline cursor-pointer" onClick={load}>Retry</button></div>)}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search databases..."
                aria-label="Search databases"
                className="h-10 w-full sm:w-56 pl-8 pr-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
              />
            </div>
            <label className="sr-only" htmlFor="db-engine">Engine filter</label>
            <select id="db-engine" value={engineFilter} onChange={(e) => setEngineFilter(e.target.value)}
              className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
              <option value="ALL">All engines</option>
              <option value="POSTGRES">PostgreSQL</option>
              <option value="REDIS">Redis</option>
              <option value="MYSQL">MySQL</option>
              <option value="MONGODB">MongoDB</option>
            </select>
            <label className="sr-only" htmlFor="db-status">Status filter</label>
            <select id="db-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Live</option>
              <option value="PROVISIONING">Creating</option>
              <option value="SUSPENDED">Stopped</option>
              <option value="ERROR">Error</option>
            </select>
            <label className="sr-only" htmlFor="db-sort">Sort databases</label>
            <select id="db-sort" value={sort} onChange={(e) => setSort(e.target.value as "recent" | "name")}
              className="h-10 px-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] cursor-pointer">
              <option value="recent">Newest first</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-[var(--text-muted)]">
              {loading ? "loading…" : `${filtered.length} of ${databases.length}`}
            </span>
            <button type="button" onClick={load} disabled={loading}
              className="inline-flex items-center gap-1.5 min-h-10 px-3 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer disabled:opacity-50">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
        </div>

        {!canMutate && (
          <p className="text-xs text-[var(--text-muted)]">
            Read-only VIEWER access: connection credentials are hidden for your role, and creating or changing databases needs an Owner or Developer.
          </p>
        )}

        {loading ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          </div>
        ) : databases.length === 0 && loadError ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <EmptyState
              icon={<Database className="w-5 h-5" />}
              title="Couldn't load databases"
              description="Use Retry above — do not assume you have no databases."
            />
          </div>
        ) : databases.length === 0 ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <EmptyState
              icon={<Database className="w-5 h-5" />}
              title="No databases yet"
              description="Create a PostgreSQL, Redis, MySQL or MongoDB database and connect it to your projects."
              action={
                canMutate ? (
                  <Link
                    href="/databases/new"
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md semay-btn-primary text-xs font-semibold"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create database</span>
                  </Link>
                ) : undefined
              }
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <EmptyState
              icon={<Database className="w-5 h-5" />}
              title="No databases match"
              description="No database matches the current search and filters."
              action={
                <button type="button" onClick={() => { setSearchQuery(""); setEngineFilter("ALL"); setStatusFilter("ALL"); }}
                  className="inline-flex items-center min-h-10 px-4 rounded-md semay-btn-secondary text-xs font-semibold cursor-pointer">
                  Clear filters
                </button>
              }
            />
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((db) => {
              const rawStatus = (db.status || "").toUpperCase();
              const isHealthy = rawStatus === "ACTIVE" || rawStatus === "READY";
              const statusLabel = isHealthy ? "Live" : rawStatus === "PROVISIONING" ? "Provisioning" : rawStatus === "SUSPENDED" || rawStatus === "STOPPED" ? "Stopped" : rawStatus === "ERROR" ? "Error" : db.status;
              return (
                <Link
                  key={db.id}
                  href={`/databases/${db.id}`}
                  className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[#10B981]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10B981]/50 transition-colors space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                      {db.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[12px] font-medium border ${
                        isHealthy
                          ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          : rawStatus === "ERROR"
                            ? "border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]"
                            : rawStatus === "PROVISIONING"
                              ? "border-amber-500/35 bg-amber-500/10 text-amber-400"
                              : "border-zinc-500/35 bg-zinc-500/10 text-zinc-400"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-[var(--text-muted)]">
                    {db.type}
                    {db.engineVersion ? ` ${db.engineVersion}` : ""} ·{" "}
                    {db.publicAccess && db.port
                      ? `${db.host}:${db.port} (Public)`
                      : db.internalHost
                        ? `${db.internalHost}${db.internalPort ? `:${db.internalPort}` : ""} (Private)`
                        : "Private network only"}
                  </p>
                  <p
                    className="text-xs text-[var(--text-muted)]"
                    title={formatFullDate(db.createdAt)}
                  >
                    Created {formatRelativeTime(db.createdAt)}
                  </p>
                  {db.publicAccess && (
                    <p className="inline-flex items-center gap-1 text-xs text-amber-400">
                      <AlertTriangle className="w-3 h-3" /> Open to the internet — check which IP addresses are allowed.
                    </p>
                  )}
                  {rawStatus === "PROVISIONING" && (
                    <p className="text-xs text-amber-400">Container is still provisioning — not connectable yet.</p>
                  )}
                  {rawStatus === "ERROR" && (
                    <p className="text-xs text-[#EF4444]">Provisioning failed — open the database for details.</p>
                  )}
                </Link>
              );
            })}
          </div>
        )}
    </PageContainer>
  );
}
