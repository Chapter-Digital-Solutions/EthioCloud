"use client";

import { useState } from "react";
import axios from "axios";
import Link from "next/link";
import { ArrowLeft, Database, Sparkles, Check } from "lucide-react";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3001/api/v1";

type EngineType = "POSTGRES" | "REDIS" | "MYSQL" | "MONGODB";

export default function NewDatabase() {
  const [name, setName] = useState("");
  const [type, setType] = useState<EngineType>("POSTGRES");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const engines = [
    {
      id: "POSTGRES",
      name: "PostgreSQL",
      icon: "🐘",
      desc: "Enterprise-grade relational database engine with JSON & vector capabilities.",
      badge: "Recommended",
      activeBorder: "border-blue-500 bg-[#10B981]/10",
      badgeColor: "bg-blue-500/20 text-blue-300 border-[#10B981]/30",
    },
    {
      id: "REDIS",
      name: "Redis",
      icon: "⚡",
      desc: "Ultra-fast in-memory key-value data store for caching, pub/sub, and queues.",
      badge: "Cache & Store",
      activeBorder: "border-red-500 bg-red-500/10",
      badgeColor: "bg-red-500/20 text-red-300 border-red-500/30",
    },
    {
      id: "MYSQL",
      name: "MySQL",
      icon: "🐬",
      desc: "Battle-tested relational database engine with high read throughput.",
      badge: "Relational",
      activeBorder: "border-amber-500 bg-amber-500/10",
      badgeColor: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    },
    {
      id: "MONGODB",
      name: "MongoDB",
      icon: "🍃",
      desc: "Flexible document-based NoSQL database for rapid iterative development.",
      badge: "NoSQL",
      activeBorder: "border-emerald-500 bg-emerald-500/10",
      badgeColor: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Database name is required");
      return;
    }
    setSubmitting(true);
    setError("");

    const token = localStorage.getItem("token");
    try {
      const res = await axios.post(
        `${API_URL}/databases`,
        { name, type },
        { headers: { Authorization: `Bearer ${token}` } }
      );
      window.location.href = `/databases/${res.data.id}`;
    } catch (err: any) {
      setError(err.response?.data?.message || "Failed to provision database");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] font-sans py-8 px-4 sm:px-6 lg:px-8 antialiased">
      <div className="max-w-4xl mx-auto space-y-6">
        
        {/* Header */}
        <div className="flex items-center justify-between pb-6 border-b border-[var(--border-hairline)]">
          <div className="flex items-center gap-4">
            <Link
              href="/databases"
              className="p-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white transition"
              title="Back to Databases"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight flex items-center gap-2">
                <Database className="w-6 h-6 text-[#10B981]" />
                Provision Cloud Database
              </h1>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Select an engine and configure your isolated cloud database cluster.
              </p>
            </div>
          </div>
          <Link
            href="/databases"
            className="px-4 py-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold text-xs transition"
          >
            Cancel
          </Link>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/30 text-red-300 p-4 rounded-md text-xs font-semibold">
            ⚠️ {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          
          {/* Engine Selector Cards */}
          <div>
            <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-3">
              1. Select Database Engine
            </label>

            <div className="grid sm:grid-cols-2 gap-3.5">
              {engines.map((eng) => {
                const isSelected = type === eng.id;
                return (
                  <div
                    key={eng.id}
                    onClick={() => setType(eng.id as EngineType)}
                    className={`p-4 rounded-md border-2 cursor-pointer transition-all ${
                      isSelected
                        ? `${eng.activeBorder} shadow-lg shadow-blue-500/10`
                        : "bg-[var(--bg-surface)] border-[var(--border-hairline)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-canvas)]"
                    }`}
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="text-2xl">{eng.icon}</span>
                      <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${eng.badgeColor}`}>
                        {eng.badge}
                      </span>
                    </div>
                    <h3 className="font-bold text-white text-base mb-1">{eng.name}</h3>
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed">{eng.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Database Configuration Card */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-md p-6  space-y-5">
            <div>
              <label className="block text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wider mb-2">
                2. Database Instance Name
              </label>
              <input
                type="text"
                placeholder="e.g. production-postgres"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)] placeholder-slate-500 rounded-md px-4 py-3 font-semibold focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500/30 transition"
              />
              <p className="text-[11px] text-[var(--text-muted)] mt-2">
                A unique identifier for your cluster. Alphanumeric characters and hyphens only.
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full semay-btn-primary font-bold py-3.5 rounded-md text-xs transition shadow-lg shadow-blue-600/30 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? "Provisioning Database Cluster..." : "Provision Managed Database"}
            </button>
          </div>

        </form>

      </div>
    </div>
  );
}
