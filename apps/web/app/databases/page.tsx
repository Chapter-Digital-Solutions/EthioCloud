"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import Link from "next/link";
import { Database, Plus, ArrowLeft, ExternalLink, Server, CheckCircle2, Clock } from "lucide-react";
import { useOrgRole } from "../../hooks/useOrgRole";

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

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

export default function DatabasesList() {
  const { canMutate } = useOrgRole();
  const [databases, setDatabases] = useState<DatabaseInstance[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchDatabases = async () => {
      const user = localStorage.getItem("user");
      if (!user) {
        window.location.href = "/login";
        return;
      }
      try {
        const res = await axios.get(`${API_URL}/databases`, {
          withCredentials: true,
        });
        if (Array.isArray(res.data)) {
          setDatabases(res.data);
        }
      } catch (err) {
        console.error("Failed to fetch databases", err);
      } finally {
        setLoading(false);
      }
    };
    fetchDatabases();
  }, []);

  const getEngineBadge = (type: string) => {
    switch (type) {
      case "POSTGRES":
        return <span className="bg-[#10B981]/10 text-[#10B981] border border-[#10B981]/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🐘 PostgreSQL</span>;
      case "REDIS":
        return <span className="bg-red-500/15 text-red-400 border border-red-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">⚡ Redis</span>;
      case "MYSQL":
        return <span className="bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🐬 MySQL</span>;
      case "MONGODB":
        return <span className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🍃 MongoDB</span>;
      default:
        return <span className="bg-[var(--bg-elevated)] text-[var(--text-primary)] text-[10px] font-bold px-2 py-0.5 rounded-md">{type}</span>;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[var(--bg-canvas)] text-white">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-[var(--text-muted)] tracking-wider">
          Loading databases...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white transition"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
                <Database className="w-6 h-6 text-[#10B981]" />
                Managed Cloud Databases
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Provision, connect, and attach isolated database instances to your Semay applications.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="px-4 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs transition"
            >
              Dashboard
            </Link>
            {canMutate && (
              <Link
                href="/databases/new"
                className="flex items-center gap-2 px-4 py-2 rounded-md semay-btn-primary font-semibold text-xs shadow-lg shadow-blue-600/30 transition"
              >
                <Plus className="w-4 h-4" />
                <span>Create Database</span>
              </Link>
            )}
          </div>
        </div>

        {/* Database Cards Grid */}
        {databases.length > 0 ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {databases.map((db) => (
              <Link
                key={db.id}
                href={`/databases/${db.id}`}
                className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] hover:border-blue-500/40 rounded-md p-5  transition-all flex flex-col justify-between group"
              >
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <h3 className="font-bold text-white text-base group-hover:text-[#10B981] transition truncate mr-2">
                      {db.name}
                    </h3>
                    {getEngineBadge(db.type)}
                  </div>

                  <div className="space-y-2 text-xs text-[var(--text-muted)] bg-[var(--bg-canvas)] p-3 rounded-md border border-[var(--border-hairline)]">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Host</span>
                      <span className="font-mono text-[var(--text-primary)] font-semibold truncate max-w-[150px]">{db.host}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Port</span>
                      <span className="font-mono text-[var(--text-primary)] font-semibold">{db.port}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-muted)]">Database</span>
                      <span className="font-mono text-[var(--text-primary)] font-semibold truncate max-w-[150px]">{db.dbName}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-3.5 border-t border-[var(--border-hairline)] flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${db.status === "ACTIVE" ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                    <span className="font-bold text-[var(--text-primary)] uppercase text-[11px]">{db.status}</span>
                  </div>
                  <span className="text-[#10B981] font-semibold text-xs group-hover:translate-x-0.5 transition-transform flex items-center gap-1">
                    Manage Console →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-3xl p-16 text-center text-[var(--text-muted)]  max-w-lg mx-auto flex flex-col justify-center items-center">
            <div className="w-14 h-14 rounded-md bg-[#10B981]/10 border border-purple-500/20 text-[#10B981] flex items-center justify-center mb-4">
              <Database className="w-7 h-7" />
            </div>
            <h3 className="font-bold text-white text-lg mb-1">No Databases Provisioned</h3>
            <p className="text-xs text-[var(--text-muted)] max-w-xs mb-6">
              Create a high-performance PostgreSQL, Redis, MongoDB, or MySQL instance for your application.
            </p>
            <Link
              href="/databases/new"
              className="semay-btn-primary font-bold px-5 py-2.5 rounded-md text-xs transition shadow-lg shadow-blue-600/30"
            >
              Provision First Database
            </Link>
          </div>
        )}

      </div>
    </div>
  );
}
