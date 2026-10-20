"use client";

import { useEffect, useState } from "react";
import axios from "axios";
import Link from "next/link";
import { Database, Plus, ArrowLeft, ExternalLink, Server, CheckCircle2, Clock } from "lucide-react";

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
  const [databases, setDatabases] = useState<DatabaseInstance[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchDatabases = async () => {
      const token = localStorage.getItem("token");
      if (!token) {
        window.location.href = "/login";
        return;
      }
      try {
        const res = await axios.get(`${API_URL}/databases`, {
          headers: { Authorization: `Bearer ${token}` },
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
        return <span className="bg-blue-500/15 text-blue-400 border border-blue-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🐘 PostgreSQL</span>;
      case "REDIS":
        return <span className="bg-red-500/15 text-red-400 border border-red-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">⚡ Redis</span>;
      case "MYSQL":
        return <span className="bg-amber-500/15 text-amber-400 border border-amber-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🐬 MySQL</span>;
      case "MONGODB":
        return <span className="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2 py-0.5 rounded-md">🍃 MongoDB</span>;
      default:
        return <span className="bg-slate-800 text-slate-300 text-[10px] font-bold px-2 py-0.5 rounded-md">{type}</span>;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col justify-center items-center bg-[#070c18] text-white">
        <div className="w-10 h-10 rounded-full border-2 border-blue-500/20 border-t-blue-500 animate-spin" />
        <p className="mt-4 text-xs font-semibold text-slate-400 tracking-wider">
          Loading databases...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#070c18] text-slate-100 font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-7xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 pb-6 border-b border-slate-800/80">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-400 hover:text-white transition"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2.5">
                <Database className="w-6 h-6 text-purple-400" />
                Managed Cloud Databases
              </h1>
              <p className="text-xs text-slate-400 mt-1">
                Provision, connect, and attach isolated database instances to your EthioCloud applications.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="px-4 py-2 rounded-xl border border-slate-800 bg-slate-900/60 hover:bg-slate-800/60 text-slate-300 font-semibold text-xs transition"
            >
              Dashboard
            </Link>
            <Link
              href="/databases/new"
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs shadow-lg shadow-blue-600/30 transition"
            >
              <Plus className="w-4 h-4" />
              <span>Create Database</span>
            </Link>
          </div>
        </div>

        {/* Database Cards Grid */}
        {databases.length > 0 ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {databases.map((db) => (
              <Link
                key={db.id}
                href={`/databases/${db.id}`}
                className="bg-[#0b1325] border border-slate-800/80 hover:border-blue-500/40 rounded-2xl p-5 shadow-xl transition-all flex flex-col justify-between group"
              >
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <h3 className="font-bold text-white text-base group-hover:text-blue-400 transition truncate mr-2">
                      {db.name}
                    </h3>
                    {getEngineBadge(db.type)}
                  </div>

                  <div className="space-y-2 text-xs text-slate-400 bg-slate-900/60 p-3 rounded-xl border border-slate-800/80">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Host</span>
                      <span className="font-mono text-slate-300 font-semibold truncate max-w-[150px]">{db.host}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Port</span>
                      <span className="font-mono text-slate-300 font-semibold">{db.port}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Database</span>
                      <span className="font-mono text-slate-300 font-semibold truncate max-w-[150px]">{db.dbName}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-3.5 border-t border-slate-800/80 flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${db.status === "ACTIVE" ? "bg-emerald-400 animate-pulse" : "bg-amber-400"}`} />
                    <span className="font-bold text-slate-300 uppercase text-[11px]">{db.status}</span>
                  </div>
                  <span className="text-blue-400 font-semibold text-xs group-hover:translate-x-0.5 transition-transform flex items-center gap-1">
                    Manage Console →
                  </span>
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="bg-[#0b1325] border border-slate-800/80 rounded-3xl p-16 text-center text-slate-400 shadow-xl max-w-lg mx-auto flex flex-col justify-center items-center">
            <div className="w-14 h-14 rounded-2xl bg-purple-500/10 border border-purple-500/20 text-purple-400 flex items-center justify-center mb-4">
              <Database className="w-7 h-7" />
            </div>
            <h3 className="font-bold text-white text-lg mb-1">No Databases Provisioned</h3>
            <p className="text-xs text-slate-400 max-w-xs mb-6">
              Create a high-performance PostgreSQL, Redis, MongoDB, or MySQL instance for your application.
            </p>
            <Link
              href="/databases/new"
              className="bg-blue-600 hover:bg-blue-500 text-white font-bold px-5 py-2.5 rounded-xl text-xs transition shadow-lg shadow-blue-600/30"
            >
              Provision First Database
            </Link>
          </div>
        )}

      </div>
    </div>
  );
}
