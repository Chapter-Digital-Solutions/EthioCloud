"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Database, Plus, AlertCircle } from "lucide-react";
import { api } from "../../lib/api";
import { ConsoleShell } from "../../components/console/ConsoleShell";

interface DatabaseInstance {
  id: string;
  name: string;
  type: "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB";
  status: string;
  host: string;
  port: number;
  dbName: string;
  createdAt: string;
}

export default function DatabasesList() {
  const [databases, setDatabases] = useState<DatabaseInstance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const token =
      localStorage.getItem("token") || localStorage.getItem("access_token");
    if (!token) {
      window.location.href = "/login";
      return;
    }

    api
      .get("/databases")
      .then((res) => {
        if (Array.isArray(res.data)) {
          setDatabases(res.data);
        }
      })
      .catch((err) => {
        if (err?.response?.status === 401) {
          localStorage.clear();
          window.location.href = "/login";
          return;
        }
        setError("Failed to load managed databases.");
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <ConsoleShell breadcrumb="Databases">
      <div className="space-y-8">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              MANAGED DATA LAYER
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{
                fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)",
                letterSpacing: "-0.03em",
              }}
            >
              Managed{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                Databases
              </span>
              .
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Provision, snapshot, and attach isolated PostgreSQL, Redis, MySQL, and MongoDB instances.
            </p>
          </div>

          <Link
            href="/databases/new"
            className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Database</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </section>

        {error && (
          <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-400 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {loading ? (
          <div className="rounded-md border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
            {[0, 1].map((i) => (
              <div key={i} className="px-5 py-4 flex items-center justify-between">
                <div className="h-4 w-48 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
                <div className="h-4 w-24 rounded-sm bg-[var(--bg-elevated)] animate-pulse" />
              </div>
            ))}
          </div>
        ) : databases.length === 0 ? (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-8 sm:p-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-lg">
              <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#10B981]">
                ZERO INSTANCES
              </p>
              <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                No managed databases provisioned yet.
              </h2>
              <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                Launch an isolated PostgreSQL, Redis, MySQL, or MongoDB container with persistent Docker volumes and MinIO backups.
              </p>
            </div>
            <Link
              href="/databases/new"
              className="h-10 px-4 rounded-md semay-btn-primary inline-flex items-center justify-center gap-2 text-xs font-semibold shrink-0"
            >
              <span>Provision Database</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : (
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] overflow-hidden divide-y divide-[var(--border-hairline)]">
            {databases.map((db) => {
              const isActive = db.status?.toUpperCase() === "ACTIVE";
              return (
                <Link
                  key={db.id}
                  href={`/databases/${db.id}`}
                  className="group flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--bg-elevated)] transition-colors"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Database className="w-4 h-4 text-[var(--text-muted)]" />
                      <span className="font-display font-semibold text-sm text-[var(--text-primary)] group-hover:text-[#10B981] transition-colors">
                        {db.name}
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 rounded-md border border-[var(--border-hairline)] text-[var(--text-muted)]">
                        {db.type}
                      </span>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {db.host}:{db.port} · db: {db.dbName}
                    </p>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-5 shrink-0">
                    <span
                      className={`inline-flex items-center gap-2 font-mono text-xs ${
                        isActive ? "text-[#10B981]" : "text-[#F59E0B]"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isActive ? "bg-[#10B981]" : "bg-[#F59E0B] animate-pulse"
                        }`}
                      />
                      <span>{db.status}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--text-primary)]" />
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </ConsoleShell>
  );
}
