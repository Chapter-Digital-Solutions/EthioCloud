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
    repo: "example/fullstack-app",
    commit: "8f31c0a",
    logs: [
      "[git]    webhook signature verified · cloned example/fullstack-app@8f31c0a",
      "[build]  Next.js frontend + NestJS API compiled",
      "[vault]  injected encrypted secrets + NEXT_PUBLIC_API_URL",
      "[docker] container semay-api:v42 booted & healthy on :41092",
      "[caddy]  upstream updated -> https://your-app.example",
    ],
    endpoints: [
      {
        path: "GET /api/health",
        status: "200 OK (illustrative response)",
        payload: `{ "status": "ok", "service": "semay-api" }`,
      },
      {
        path: "POST /api/payments/chapa",
        status: "201 CREATED (illustrative response)",
        payload: `{ "tx_ref": "SMY-8821-ET", "amount": 450, "currency": "ETB", "rail": "Chapa" }`,
      },
      {
        path: "GET /api/db/query",
        status: "200 OK (illustrative response)",
        payload: `{ "engine": "PostgreSQL 16", "pool": "12/50", "tls": true }`,
      },
    ],
  },
  "fastapi-pg": {
    label: "Python FastAPI + Postgres",
    repo: "example/analytics-api",
    commit: "3d94e12",
    logs: [
      "[git]    webhook signature verified · cloned example/analytics-api@3d94e12",
      "[build]  uv pip install + uvicorn worker compiled",
      "[pg]     provisioned PostgreSQL 16 + injected DATABASE_URL",
      "[docker] container fastapi-worker:v19 booted & healthy on :42010",
      "[caddy]  TLS certificate issued -> https://your-app.example",
    ],
    endpoints: [
      {
        path: "GET /api/health",
        status: "200 OK (illustrative response)",
        payload: `{ "service": "fastapi-worker", "python": "3.12" }`,
      },
      {
        path: "GET /api/metrics",
        status: "200 OK (illustrative response)",
        payload: `{ "db": "connected", "note": "example payload shape" }`,
      },
      {
        path: "GET /api/s3/presign",
        status: "200 OK (illustrative response)",
        payload: `{ "bucket": "ethio-exports", "provider": "MinIO S3", "ttl": 60 }`,
      },
    ],
  },
};

export function DeploySimulatorSection() {
  const [preset, setPreset] = useState<PresetId>("nextjs-node");
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [step, setStep] = useState(0);
  const [endpointIdx, setEndpointIdx] = useState(0);

  useEffect(() => {
    if (phase !== "running") return;
    if (step >= PRESETS[preset].logs.length) {
      setPhase("done");
      return;
    }
    const timer = setTimeout(() => setStep((s) => s + 1), 600);
    return () => clearTimeout(timer);
  }, [phase, step, preset]);

  const activePreset = PRESETS[preset];
  const progressPct =
    phase === "idle" ? 0 : phase === "done" ? 100 : Math.round((step / activePreset.logs.length) * 100);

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
              text="SECTION 02 · DEPLOY ILLUSTRATION (NOT A LIVE DEPLOY)"
              className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.4vw, 3.8rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["See", "how", "a", "deploy", "flows."]}
                italicWord="deploy"
              />
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex gap-3 font-mono text-xs border-b border-[var(--border-hairline)] pb-1">
              {(Object.keys(PRESETS) as PresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={preset === id}
                  onClick={() => handlePresetChange(id)}
                  className={`cursor-pointer transition-colors min-h-10 px-1 semay-focusable ${
                    preset === id
                      ? "semay-accent-text font-semibold border-b-2 border-[#10B981]"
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
                disabled={phase === "running"}
                aria-live="polite"
                className="h-11 px-5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {phase === "done" ? <RotateCcw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {phase === "running"
                    ? "Walking through steps..."
                    : phase === "done"
                      ? "Replay walkthrough"
                      : "Walk through a push deploy"}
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
                    phase !== "idle" ? "semay-accent-text animate-pulse" : "text-[var(--text-muted)]"
                  }`}
                />
                {activePreset.repo}@{activePreset.commit}
              </span>
              <span className="semay-accent-text font-semibold">{progressPct}%</span>
            </div>

            <div
              className="h-[2px] w-full bg-[var(--border-hairline)] overflow-hidden"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Illustrated deploy progress"
            >
              <div
                className="h-full bg-[#10B981] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>

            <div className="space-y-2.5 min-h-[160px] pt-2">
              {phase === "idle" ? (
                <div className="text-[var(--text-muted)] py-8">
                  This is an interactive illustration with example log lines — nothing is deployed and no container is started. Click <span className="text-[var(--text-primary)] font-semibold">&quot;Walk through a push deploy&quot;</span> to see the steps a real deploy takes after you push a connected repo.
                </div>
              ) : (
                activePreset.logs.slice(0, step).map((line) => (
                  <div key={line} className="text-[var(--text-primary)]">
                    <span className="semay-accent-text mr-2">&gt;</span>
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="col-span-12 lg:col-span-5 lg:border-l border-[var(--border-hairline)] lg:pl-10 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
              <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                <Globe className="w-3.5 h-3.5 semay-accent-text" />
                https://your-app.example
              </span>
              {phase === "done" ? (
                <span className="inline-flex items-center gap-1 semay-accent-text">
                  <CheckCircle2 className="w-3 h-3" />
                  ILLUSTRATION COMPLETE
                </span>
              ) : (
                <span className="text-[var(--text-muted)]">NOT STARTED</span>
              )}
            </div>

            {phase !== "done" ? (
              <p className="text-[var(--text-muted)] py-8">
                {phase === "idle"
                  ? "Example API responses appear here after the illustrated steps. They are not live responses."
                  : "Walking through the build and TLS steps..."}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  {activePreset.endpoints.map((ep, i) => (
                    <button
                      key={ep.path}
                      type="button"
                      aria-pressed={endpointIdx === i}
                      onClick={() => setEndpointIdx(i)}
                      className={`min-h-10 px-1 text-[12px] cursor-pointer transition-colors semay-focusable ${
                        endpointIdx === i
                          ? "semay-accent-text border-b border-[#10B981]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {ep.path}
                    </button>
                  ))}
                </div>

                <div className="space-y-2 pt-2">
                  <div className="semay-accent-text text-[12px]">
                    {activePreset.endpoints[endpointIdx].status}
                  </div>
                  <pre className="text-[12px] text-[var(--text-primary)] whitespace-pre-wrap break-words">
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
