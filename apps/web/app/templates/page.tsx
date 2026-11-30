"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Layers, Terminal } from "lucide-react";
import { ConsoleShell } from "../../components/console/ConsoleShell";
import { useOrgRole } from "../../hooks/useOrgRole";

type Category = "All" | "Full-Stack" | "Backend API" | "Static" | "Python";

interface Blueprint {
  slug: string;
  defaultName: string;
  title: string;
  category: Exclude<Category, "All">;
  appType: "FULLSTACK_SSR" | "BACKEND" | "FRONTEND_STATIC" | "DOCKER";
  framework: string;
  installCommand: string;
  buildCommand: string;
  startCommand: string;
  outputDirectory: string;
  runtimeVersion: string;
  desc: string;
}

const BLUEPRINTS: Blueprint[] = [
  {
    slug: "nextjs",
    defaultName: "semay-nextjs-app",
    title: "Next.js 15 Full-Stack App",
    category: "Full-Stack",
    appType: "FULLSTACK_SSR",
    framework: "nextjs",
    installCommand: "npm install",
    buildCommand: "npm run build",
    startCommand: "npm start",
    outputDirectory: ".next",
    runtimeVersion: "node:20",
    desc: "App Router SSR with automatic Caddy TLS and non-root Node 20 runtime.",
  },
  {
    slug: "nestjs",
    defaultName: "semay-nestjs-api",
    title: "NestJS REST API + Prisma",
    category: "Backend API",
    appType: "BACKEND",
    framework: "nestjs",
    installCommand: "npm ci",
    buildCommand: "npm run build",
    startCommand: "npm run start:prod",
    outputDirectory: "dist",
    runtimeVersion: "node:20",
    desc: "Production TypeScript API with Prisma ORM and health-probed container swaps.",
  },
  {
    slug: "express",
    defaultName: "semay-express-service",
    title: "Express / Node Microservice",
    category: "Backend API",
    appType: "BACKEND",
    framework: "express",
    installCommand: "npm ci",
    buildCommand: "",
    startCommand: "npm start",
    outputDirectory: "",
    runtimeVersion: "node:20",
    desc: "Lightweight HTTP microservice isolated on a per-project Docker bridge network.",
  },
  {
    slug: "fastapi",
    defaultName: "semay-fastapi-service",
    title: "FastAPI Python Service",
    category: "Python",
    appType: "BACKEND",
    framework: "fastapi",
    installCommand: "pip install -r requirements.txt",
    buildCommand: "",
    startCommand: "uvicorn main:app --host 0.0.0.0 --port 8080",
    outputDirectory: "",
    runtimeVersion: "python:3.12",
    desc: "Slim python:3.12-slim non-root container running Uvicorn ASGI.",
  },
  {
    slug: "react",
    defaultName: "semay-vite-site",
    title: "Vite + React Static Site",
    category: "Static",
    appType: "FRONTEND_STATIC",
    framework: "react",
    installCommand: "npm ci",
    buildCommand: "npm run build",
    startCommand: "",
    outputDirectory: "dist",
    runtimeVersion: "node:20",
    desc: "Multi-stage static bundle served on hardened non-root Nginx Alpine.",
  },
  {
    slug: "docker",
    defaultName: "semay-custom-container",
    title: "Custom Dockerfile Container",
    category: "Backend API",
    appType: "DOCKER",
    framework: "docker",
    installCommand: "",
    buildCommand: "",
    startCommand: "",
    outputDirectory: "",
    runtimeVersion: "node:20",
    desc: "Bring your own Dockerfile with Semay cgroup memory, CPU, and PID isolation.",
  },
];

const CATEGORIES: Category[] = ["All", "Full-Stack", "Backend API", "Static", "Python"];

export default function TemplatesPage() {
  const { canMutate } = useOrgRole();
  const [category, setCategory] = useState<Category>("All");

  const visible =
    category === "All"
      ? BLUEPRINTS
      : BLUEPRINTS.filter((b) => b.category === category);

  const buildHref = (b: Blueprint) => {
    const qs = new URLSearchParams({
      template: b.slug,
      name: b.defaultName,
      framework: b.framework,
      appType: b.appType,
      installCommand: b.installCommand,
      buildCommand: b.buildCommand,
      startCommand: b.startCommand,
      outputDirectory: b.outputDirectory,
      runtimeVersion: b.runtimeVersion,
    });
    return `/new?${qs.toString()}`;
  };

  return (
    <ConsoleShell breadcrumb="Templates">
      <div className="space-y-8">
        <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-[var(--border-hairline)]">
          <div className="space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[#10B981]">
              STARTER BLUEPRINTS
            </p>
            <h1
              className="font-display font-bold tracking-tight text-[var(--text-primary)]"
              style={{ fontSize: "clamp(1.85rem, 3.2vw, 2.5rem)", letterSpacing: "-0.03em" }}
            >
              Deploy from a{" "}
              <span className="font-serif italic font-normal text-[#10B981]">
                template
              </span>
              .
            </h1>
            <p className="text-sm text-[var(--text-muted)]">
              Pre-configured, non-root hardened blueprints ready for Addis Ababa edge nodes.
            </p>
          </div>

          <div className="inline-flex flex-wrap rounded-md border border-[var(--border-hairline)] p-0.5 bg-[var(--bg-surface)]">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`px-3 py-1.5 rounded-sm font-mono text-xs transition-colors cursor-pointer ${
                  category === cat
                    ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 border border-[var(--border-hairline)] rounded-md bg-[var(--bg-surface)] divide-y md:divide-y-0 md:grid-flow-row">
          {visible.map((b, idx) => (
            <div
              key={b.slug}
              className={`p-6 flex flex-col justify-between gap-5 border-[var(--border-hairline)] ${
                idx % 2 === 0 ? "md:border-r" : ""
              } ${idx < visible.length - 2 ? "md:border-b" : ""}`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#10B981]" />
                    <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
                      {b.title}
                    </h2>
                  </div>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded border border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]">
                    {b.appType}
                  </span>
                </div>

                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  {b.desc}
                </p>

                <div className="rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2 font-mono text-[11px] text-[var(--text-muted)] flex items-center gap-2 overflow-x-auto">
                  <Terminal className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  <span className="truncate">
                    {[b.installCommand, b.buildCommand, b.startCommand || b.outputDirectory]
                      .filter(Boolean)
                      .join(" • ") || "Dockerfile"}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--border-hairline)]">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                  {b.runtimeVersion}
                </span>
                {canMutate ? (
                  <Link
                    href={buildHref(b)}
                    className="h-9 px-3.5 rounded-md semay-btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <span>Deploy Template</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                ) : (
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    Read-only viewer
                  </span>
                )}
              </div>
            </div>
          ))}
        </section>
      </div>
    </ConsoleShell>
  );
}
