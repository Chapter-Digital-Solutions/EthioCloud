"use client";

import { useEffect, useState } from "react";
import { Play, RotateCcw, GitCommit, Globe, CheckCircle2 } from "lucide-react";
import { KineticHeadline, Magnetic, ScrambleLabel } from "./KineticPrimitives";

type PresetId = "nextjs-node" | "fastapi-pg";

const PRESETS: Record<
  PresetId,
  {
    label: string;
    repo: string;
    commit: string;
    logs: string[];
    endpoints: { path: string; status: string; payload: string }[];
  }
> = {
  "nextjs-node": {
    label: "Next.js + Node API",
    repo: "abebe/shegerpay-fullstack",
    commit: "8f31c0a",
    logs: [
      "[git]    HMAC-SHA256 verified · cloned abebe/shegerpay-fullstack@8f31c0a",
      "[build]  Next.js 15 edge bundle + NestJS API compiled (2.8s)",
      "[vault]  injected 14 AES-256-GCM secrets + NEXT_PUBLIC_API_URL",
      "[docker] container semay-api:v42 booted & healthy on :41092",
      "[caddy]  zero-downtime upstream swap -> https://demo.semay.et",
    ],
    endpoints: [
      {
        path: "GET /api/health",
        status: "200 OK · 4ms",
        payload: `{ "status": "operational", "edge": "addis-pop-01", "uptime": "99.98%" }`,
      },
      {
        path: "POST /api/payments/chapa",
        status: "201 CREATED · 18ms",
        payload: `{ "tx_ref": "SMY-8821-ET", "amount": 450, "currency": "ETB", "rail": "Chapa" }`,
      },
      {
        path: "GET /api/db/query",
        status: "200 OK · 3.1ms",
        payload: `{ "engine": "PostgreSQL 16", "pool": "12/50", "tls": true }`,
      },
    ],
  },
  "fastapi-pg": {
    label: "Python FastAPI + Postgres",
    repo: "sara/ethio-analytics-api",
    commit: "3d94e12",
    logs: [
      "[git]    HMAC-SHA256 verified · cloned sara/ethio-analytics-api@3d94e12",
      "[build]  uv pip install + uvicorn worker compiled (3.4s)",
      "[pg]     provisioned PostgreSQL 16 + injected DATABASE_URL",
      "[docker] container fastapi-worker:v19 booted & healthy on :42010",
      "[caddy]  TLS 1.3 issued -> https://demo.semay.et",
    ],
    endpoints: [
      {
        path: "GET /api/health",
        status: "200 OK · 3ms",
        payload: `{ "service": "fastapi-worker", "python": "3.12", "region": "addis-01" }`,
      },
      {
        path: "GET /api/metrics",
        status: "200 OK · 6ms",
        payload: `{ "requests_per_sec": 1420, "p99_latency_ms": 11.4, "db": "connected" }`,
      },
      {
        path: "GET /api/s3/presign",
        status: "200 OK · 5ms",
        payload: `{ "bucket": "ethio-exports", "provider": "MinIO S3", "ttl": 60 }`,
      },
    ],
  },
};

export function DeploySimulatorSection() {
  const [preset, setPreset] = useState<PresetId>("nextjs-node");
  const [phase, setPhase] = useState<"idle" | "running" | "live">("idle");
  const [step, setStep] = useState(0);
  const [endpointIdx, setEndpointIdx] = useState(0);

  useEffect(() => {
    if (phase !== "running") return;
    if (step >= PRESETS[preset].logs.length) {
      setPhase("live");
      return;
    }
    const timer = setTimeout(() => setStep((s) => s + 1), 600);
    return () => clearTimeout(timer);
  }, [phase, step, preset]);

  const activePreset = PRESETS[preset];
  const progressPct =
    phase === "idle" ? 0 : phase === "live" ? 100 : Math.round((step / activePreset.logs.length) * 100);

  const handleRun = () => {
    setStep(1);
    setEndpointIdx(0);
    setPhase("running");
  };

  const handlePresetChange = (next: PresetId) => {
    setPreset(next);
    setPhase("idle");
    setStep(0);
    setEndpointIdx(0);
  };

  return (
    <section id="ch-simulator" className="relative py-36 px-4 sm:px-6 lg:px-8">
      <div className="max-w-7xl mx-auto w-full space-y-12">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-[var(--border-hairline)] pb-8">
          <div className="space-y-3">
            <ScrambleLabel
              text="SECTION 02 · LIVE DEPLOY SIMULATOR"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.4vw, 3.8rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["Simulate", "a", "real", "deploy", "in", "seconds."]}
                italicWord="real"
              />
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex gap-3 font-mono text-xs border-b border-[var(--border-hairline)] pb-1">
              {(Object.keys(PRESETS) as PresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => handlePresetChange(id)}
                  className={`cursor-pointer transition-colors pb-1 ${
                    preset === id
                      ? "text-[#10B981] font-semibold border-b-2 border-[#10B981]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {PRESETS[id].label}
                </button>
              ))}
            </div>

            <Magnetic strength={0.22}>
              <button
                type="button"
                onClick={handleRun}
                className="h-10 px-5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer"
              >
                {phase === "live" ? <RotateCcw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {phase === "running"
                    ? "Deploying..."
                    : phase === "live"
                      ? "Simulate Again"
                      : "Simulate git push"}
                </span>
              </button>
            </Magnetic>
          </div>
        </div>

        {/* Open Asymmetric Split (7 cols logs + 5 cols live preview, zero boxed cards) */}
        <div className="grid grid-cols-12 gap-10 lg:gap-14 items-start font-mono text-xs">
          <div className="col-span-12 lg:col-span-7 space-y-5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                <GitCommit
                  className={`w-3.5 h-3.5 ${
                    phase !== "idle" ? "text-[#10B981] animate-pulse" : "text-[var(--text-muted)]"
                  }`}
                />
                {activePreset.repo}@{activePreset.commit}
              </span>
              <span className="text-[#10B981] font-semibold">{progressPct}%</span>
            </div>

            <div className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden">
              <div
                className="h-full bg-[#10B981] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="space-y-2.5 min-h-[160px] pt-2">
              {phase === "idle" ? (
                <div className="text-[var(--text-muted)] py-8">
                  Click <span className="text-[var(--text-primary)] font-semibold">&quot;Simulate git push&quot;</span> to stream build logs and boot the container.
                </div>
              ) : (
                activePreset.logs.slice(0, step).map((line) => (
                  <div key={line} className="text-[var(--text-primary)]">
                    <span className="text-[#10B981] mr-2">&gt;</span>
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="col-span-12 lg:col-span-5 lg:border-l border-[var(--border-hairline)] lg:pl-10 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                <Globe className="w-3.5 h-3.5 text-[#10B981]" />
                https://demo.semay.et
              </span>
              {phase === "live" ? (
                <span className="inline-flex items-center gap-1 text-[#10B981]">
                  <CheckCircle2 className="w-3 h-3" />
                  UNLOCKED
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">STANDBY</span>
              )}
            </div>

            {phase !== "live" ? (
              <p className="text-[var(--text-muted)] py-8">
                {phase === "idle"
                  ? "Live preview unlocks automatically once the container passes health checks."
                  : "Building Docker container & issuing TLS 1.3..."}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  {activePreset.endpoints.map((ep, i) => (
                    <button
                      key={ep.path}
                      type="button"
                      onClick={() => setEndpointIdx(i)}
                      className={`pb-1 text-[11px] cursor-pointer transition-colors ${
                        endpointIdx === i
                          ? "text-[#10B981] border-b border-[#10B981]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {ep.path}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 pt-2">
                  <div className="text-[#10B981] text-[11px]">
                    {activePreset.endpoints[endpointIdx].status}
                  </div>
                  <pre className="text-[11px] text-[var(--text-primary)] whitespace-pre-wrap break-words">
                    {activePreset.endpoints[endpointIdx].payload}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
