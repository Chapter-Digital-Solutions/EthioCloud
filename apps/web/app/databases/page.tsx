"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Database, Plus } from "lucide-react";
import { PageContainer } from "../../components/console/PageContainer";
import { PageHeader } from "../../components/console/PageHeader";
import { EmptyState } from "../../components/console/EmptyState";
import { useOrgRole } from "../../hooks/useOrgRole";
import { api } from "../../lib/api";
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

  useEffect(() => {
    if (!localStorage.getItem("user")) {
      window.location.href = "/login";
      return;
    }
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
        }
        setLoadError(
          err?.response?.data?.message ||
            "Failed to load workspace databases. Please try again.",
        );
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <PageContainer>
        <PageHeader
          title="Databases"
          description="Managed PostgreSQL, Redis, MySQL, and MongoDB instances for your workspace."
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

        {loadError && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
            <div className="h-32 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] animate-pulse" />
          </div>
        ) : databases.length === 0 ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            <EmptyState
              icon={<Database className="w-5 h-5" />}
              title="No databases yet"
              description="Provision an isolated PostgreSQL, Redis, MySQL, or MongoDB database and attach it to your projects."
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
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {databases.map((db) => {
              const isHealthy = db.status === "ACTIVE" || db.status === "READY";
              return (
                <Link
                  key={db.id}
                  href={`/databases/${db.id}`}
                  className="p-5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[#0EA5E9]/50 transition-colors space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-semibold text-[var(--text-primary)] truncate">
                      {db.name}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        isHealthy
                          ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                          : "border-amber-500/35 bg-amber-500/10 text-amber-400"
                      }`}
                    >
                      {isHealthy ? "Live" : db.status}
                    </span>
                  </div>
                  <p className="font-mono text-xs text-[var(--text-muted)]">
                    {db.type}
                    {db.engineVersion ? ` ${db.engineVersion}` : ""} ·{" "}
                    {db.publicAccess && db.port
                      ? `${db.host}:${db.port} (Public)`
                      : `${db.internalHost || db.host}:${db.internalPort || 5432} (Private)`}
                  </p>
                  <p
                    className="text-xs text-[var(--text-muted)]"
                    title={formatFullDate(db.createdAt)}
                  >
                    Created {formatRelativeTime(db.createdAt)}
                  </p>
                </Link>
              );
            })}
          </div>
        )}
    </PageContainer>
  );
}
