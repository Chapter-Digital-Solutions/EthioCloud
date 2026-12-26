"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { motion, AnimatePresence, useSpring } from "framer-motion";
import {
  ArrowRight,
  Check,
  Terminal,
  Play,
  RotateCcw,
  GitCommit,
  Box,
  Globe,
  CheckCircle2,
  Database,
  Layers,
  HardDrive,
  Link2,
} from "lucide-react";
import type { OriginCityId } from "./Semay3DStage";
import { KineticHeadline, Magnetic, ScrambleLabel } from "./KineticPrimitives";

gsap.registerPlugin(ScrollTrigger);

const PREZI_CHAPTERS = [
  { label: "01 Hero", pct: 0 },
  { label: "02 Live Simulator", pct: 0.34 },
  { label: "03 DB & S3 Vault", pct: 0.60 },
  { label: "04 Addis Edge & ETB", pct: 0.86 },
];

const SIM_LOGS = [
  "[git]    HMAC-SHA256 verified · cloned abebe/shegerpay@8f31c0a",
  "[build]  Next.js 15 + NestJS API compiled via BuildKit (2.7s)",
  "[vault]  injected 14 AES-256-GCM secrets + NEXT_PUBLIC_API_URL",
  "[docker] container semay-api:v42 booted & healthy on :41092",
  "[caddy]  zero-downtime upstream swap -> https://demo.semay.et",
];

type VaultTab = "postgres" | "mongo" | "s3" | "autolink";

const CITIES: { id: OriginCityId; name: string; rtt: string; hop: string }[] = [
  { id: "addis", name: "Addis Ababa", rtt: "Live", hop: "Semay runs from this server today" },
  { id: "nairobi", name: "Nairobi", rtt: "Planned", hop: "Illustrative map — not a live region" },
  { id: "london", name: "London", rtt: "Planned", hop: "Illustrative map — not a live region" },
  { id: "frankfurt", name: "Frankfurt", rtt: "Planned", hop: "Illustrative map — not a live region" },
];

const ETB_PLANS = [
  { id: "free", label: "Free", etb: 0, note: "2 Services · 512MB · 1GB S3" },
  { id: "starter", label: "Starter", etb: 450, note: "10 Services · 5 DBs · 20GB S3" },
  { id: "pro", label: "Pro", etb: 1800, note: "50 Services · 20 DBs · 100GB S3" },
];

function SpringNumber({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 150, damping: 22 });
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    spring.set(value);
  }, [spring, value]);
  useEffect(() => spring.on("change", (v) => setDisplay(Math.round(v))), [spring]);
  return <span>{display.toLocaleString()}</span>;
}

export function PreziTrack({
  onJumpProgress,
}: {
  onJumpProgress: (pct: number) => void;
}) {
  const trackRef = useRef<HTMLElement | null>(null);
  const ch0Ref = useRef<HTMLDivElement | null>(null);
  const ch1Ref = useRef<HTMLDivElement | null>(null);
  const ch2Ref = useRef<HTMLDivElement | null>(null);
  const ch3Ref = useRef<HTMLDivElement | null>(null);

  const [activeChapter, setActiveChapter] = useState(0);
  const [trackProgress, setTrackProgress] = useState(0);
  const [insideTrack, setInsideTrack] = useState(true);

  // Interactive states for all 4 chapters
  const [copied, setCopied] = useState(false);
  const [simPhase, setSimPhase] = useState<"idle" | "running" | "live">("idle");
  const [simStep, setSimStep] = useState(0);
  const [vaultTab, setVaultTab] = useState<VaultTab>("postgres");
  const [cityId, setCityId] = useState<OriginCityId>("addis");
  const [rail, setRail] = useState<"chapa" | "telebirr">("chapa");
  const [etbIdx, setEtbIdx] = useState(1);

  useEffect(() => {
    const track = trackRef.current;
    const c0 = ch0Ref.current;
    const c1 = ch1Ref.current;
    const c2 = ch2Ref.current;
    const c3 = ch3Ref.current;
    if (!track || !c0 || !c1 || !c2 || !c3) return;

    const ctx = gsap.context(() => {
      // Initial states
      gsap.set(c0, { scale: 1, xPercent: 0, opacity: 1 });
      gsap.set(c1, { scale: 0.55, xPercent: 0, opacity: 0 });
      gsap.set(c2, { scale: 0.9, xPercent: 26, opacity: 0 });
      gsap.set(c3, { scale: 1.25, xPercent: 0, opacity: 0 });

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: track,
          start: "top top",
          end: "bottom bottom",
          scrub: 1,
          onUpdate: (self) => {
            const p = self.progress;
            setTrackProgress(p);
            setInsideTrack(self.isActive);
            if (p < 0.25) setActiveChapter(0);
            else if (p < 0.5) setActiveChapter(1);
            else if (p < 0.75) setActiveChapter(2);
            else setActiveChapter(3);
          },
          onLeave: () => setInsideTrack(false),
          onEnterBack: () => setInsideTrack(true),
        },
      });

      // 0% -> 25%: Ch1 Hero Z-Zooms past camera; Ch2 Simulator zooms in from depth
      tl.to(c0, { scale: 2.1, opacity: 0, duration: 0.22, ease: "power2.in" }, 0.03)
        .to(c1, { scale: 1, opacity: 1, duration: 0.22, ease: "power2.out" }, 0.08);

      // 25% -> 50%: Ch2 pans left/zooms out; Ch3 DB Vault pans laterally in
      tl.to(c1, { scale: 1.45, xPercent: -18, opacity: 0, duration: 0.2, ease: "power2.in" }, 0.30)
        .to(c2, { scale: 1, xPercent: 0, opacity: 1, duration: 0.22, ease: "power2.out" }, 0.34);

      // 50% -> 75%: Ch3 pans away; Ch4 Addis Edge & Globe zooms out cleanly
      tl.to(c2, { scale: 0.72, xPercent: -24, opacity: 0, duration: 0.2, ease: "power2.in" }, 0.56)
        .to(c3, { scale: 1, opacity: 1, duration: 0.22, ease: "power2.out" }, 0.60);

      // 75% -> 100%: Hold Ch4 briefly before unpinning to Part B (Pricing & Footer)
      tl.to(c3, { scale: 1, opacity: 1, duration: 0.18 }, 0.82);
    }, trackRef);

    return () => ctx.revert();
  }, []);

  useEffect(() => {
    if (simPhase !== "running") return;
    if (simStep >= SIM_LOGS.length) {
      setSimPhase("live");
      return;
    }
    const t = setTimeout(() => setSimStep((s) => s + 1), 580);
    return () => clearTimeout(t);
  }, [simPhase, simStep]);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText("git push semay main").catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSelectCity = (id: OriginCityId) => {
    setCityId(id);
    window.dispatchEvent(new CustomEvent("semay:select-city", { detail: { city: id } }));
  };

  const activeCity = CITIES.find((c) => c.id === cityId) ?? CITIES[0];
  const simPct = simPhase === "idle" ? 0 : simPhase === "live" ? 100 : Math.round((simStep / SIM_LOGS.length) * 100);

  return (
    <section id="prezi-track" ref={trackRef} className="relative h-[650vh]">
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        {/* Right-Edge Prezi Chapter Minimap (Visible while inside 650vh track) */}
        {insideTrack && (
          <aside
            aria-label="Prezi Chapter Minimap"
            className="fixed right-4 lg:right-7 top-1/2 -translate-y-1/2 z-40 hidden md:flex flex-col items-end gap-2.5"
          >
            <div className="semay-glass-overlay rounded-md px-3 py-1.5 font-mono text-[10px] text-[#10B981]">
              ZOOM {Math.round(trackProgress * 100)}%
            </div>
            <nav className="semay-glass-overlay rounded-md p-2 space-y-1">
              {PREZI_CHAPTERS.map((ch, idx) => {
                const isActive = idx === activeChapter;
                return (
                  <button
                    key={ch.label}
                    type="button"
                    onClick={() => onJumpProgress(ch.pct)}
                    className={`w-full flex items-center justify-end gap-2.5 px-2.5 py-1.5 rounded-sm font-mono text-[10px] cursor-pointer transition-colors ${
                      isActive
                        ? "text-[#10B981] font-semibold bg-[var(--bg-elevated)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{ch.label}</span>
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isActive ? "bg-[#10B981] scale-125" : "bg-[var(--border-strong)]"
                      }`}
                    />
                  </button>
                );
              })}
            </nav>
          </aside>
        )}

        {/* ── 0%–25%: ASYMMETRICAL HERO ──────────────────────── */}
        <div
          ref={ch0Ref}
          className={`absolute inset-0 pt-20 pb-14 px-4 sm:px-6 lg:px-8 flex flex-col justify-between ${
            activeChapter === 0 ? "z-20 pointer-events-auto" : "z-10 pointer-events-none"
          }`}
        >
          <div className="max-w-7xl mx-auto w-full flex justify-end pt-4">
            <Magnetic strength={0.18}>
              <button
                type="button"
                onClick={handleCopy}
                className="semay-glass-overlay rounded-md px-4 py-2.5 inline-flex items-center gap-3 font-mono text-xs cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#10B981]" />
                    <span className="text-[#10B981]">Copied: git push semay main</span>
                  </>
                ) : (
                  <>
                    <Terminal className="w-3.5 h-3.5 text-[#10B981]" />
                    <span className="text-[var(--text-primary)]">$ git push semay main</span>
                  </>
                )}
              </button>
            </Magnetic>
          </div>

          <div className="max-w-7xl mx-auto w-full space-y-6">
            <ScrambleLabel
              text="01 · ADDIS ABABA CLOUD HORIZON"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />
            <h1
              className="text-[var(--text-primary)] leading-[0.95] max-w-5xl"
              style={{ fontSize: "clamp(2.8rem, 6.5vw, 5.8rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["One", "sky", "for", "your", "entire", "stack."]}
                italicWord="entire"
                immediate
              />
            </h1>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6 pt-2">
              <p className="text-base sm:text-xl text-[var(--text-muted)] max-w-xl leading-relaxed">
                Push Git. Semay builds your frontend, runs Docker containers, provisions PostgreSQL, and settles in ETB.
              </p>
              <Magnetic strength={0.28}>
                <Link
                  href="/register"
                  className="h-12 px-7 rounded-md semay-btn-primary inline-flex items-center gap-2.5 text-sm font-semibold shrink-0"
                >
                  <span>Start Deploying</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Magnetic>
            </div>
          </div>
        </div>

        {/* ── 25%–50%: PLAYABLE LIVE DEPLOY SIMULATOR ────────── */}
        <div
          ref={ch1Ref}
          className={`absolute inset-0 pt-20 pb-10 px-4 sm:px-6 lg:px-8 flex items-center ${
            activeChapter === 1 ? "z-20 pointer-events-auto" : "z-10 pointer-events-none"
          }`}
        >
          <div className="max-w-6xl mx-auto w-full space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <ScrambleLabel
                  text="02 · LIVE DEPLOY SIMULATOR"
                  className="text-xs uppercase tracking-[0.22em] text-[#10B981] block mb-2"
                />
                <h2
                  className="font-display font-bold text-[var(--text-primary)] leading-none"
                  style={{ fontSize: "clamp(2rem, 4vw, 3.2rem)", letterSpacing: "-0.04em" }}
                >
                  Simulate <span className="font-serif italic font-normal text-[#10B981]">git push</span> live.
                </h2>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSimStep(1);
                  setSimPhase("running");
                }}
                className="h-10 px-5 rounded-md semay-btn-primary inline-flex items-center gap-2 text-xs font-semibold cursor-pointer"
              >
                {simPhase === "live" ? <RotateCcw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {simPhase === "running" ? "Deploying..." : simPhase === "live" ? "Re-run" : "Simulate git push"}
                </span>
              </button>
            </div>

            <div className="grid lg:grid-cols-12 gap-5">
              <div className="lg:col-span-7 semay-glass-overlay rounded-md p-5 space-y-4 font-mono text-xs">
                <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-hairline)]">
                  <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                    <GitCommit className="w-3.5 h-3.5 text-[#10B981]" />
                    abebe/shegerpay@8f31c0a
                  </span>
                  <span className="text-[#10B981]">{simPct}%</span>
                </div>
                <div className="h-1.5 w-full bg-[var(--bg-elevated)] rounded-sm overflow-hidden">
                  <div className="h-full bg-[#10B981] transition-all duration-300" style={{ width: `${simPct}%` }} />
                </div>
                <div className="space-y-2 min-h-[130px]">
                  {simPhase === "idle" ? (
                    <p className="text-[var(--text-muted)] py-8 text-center">
                      Click &quot;Simulate git push&quot; to stream container build logs.
                    </p>
                  ) : (
                    SIM_LOGS.slice(0, simStep).map((l) => (
                      <div key={l} className="text-[var(--text-primary)]">
                        <span className="text-[#10B981] mr-2">&gt;</span>
                        {l}
                      </div>
                    ))
                  )}
                </div>
                <div className="pt-2 border-t border-[var(--border-hairline)] flex justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Box className="w-3.5 h-3.5 text-[#10B981]" />
                    {simPhase === "live" ? "Container Running (:41092)" : simPhase === "running" ? "Booting..." : "Standby"}
                  </span>
                  <span>Caddy TLS 1.3</span>
                </div>
              </div>

              <div className="lg:col-span-5 semay-glass-overlay rounded-md p-5 flex flex-col justify-between font-mono text-xs">
                <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)]">
                  <span className="inline-flex items-center gap-2 text-[var(--text-primary)]">
                    <Globe className="w-3.5 h-3.5 text-[#10B981]" />
                    https://demo.semay.et
                  </span>
                  <span className={simPhase === "live" ? "text-[#10B981]" : "text-[var(--text-muted)]"}>
                    {simPhase === "live" ? "LIVE" : "LOCKED"}
                  </span>
                </div>
                <div className="py-6">
                  {simPhase === "live" ? (
                    <div className="p-3.5 rounded-md bg-[var(--bg-elevated)] border border-[#10B981]/40 space-y-2">
                      <div className="text-[#10B981] inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" /> 200 OK · 4ms
                      </div>
                      <pre className="text-[11px] text-[var(--text-primary)] whitespace-pre-wrap">
                        {`{ "status": "ok", "service": "semay-api", "etb": true }`}
                      </pre>
                    </div>
                  ) : (
                    <p className="text-[var(--text-muted)] text-center">Waiting for container spin-up...</p>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── 50%–75%: FULL-STACK & DATABASE VAULT ───────────── */}
        <div
          ref={ch2Ref}
          className={`absolute inset-0 pt-20 pb-10 px-4 sm:px-6 lg:px-8 flex items-center ${
            activeChapter === 2 ? "z-20 pointer-events-auto" : "z-10 pointer-events-none"
          }`}
        >
          <div className="max-w-6xl mx-auto w-full space-y-6">
            <div>
              <ScrambleLabel
                text="03 · FULL-STACK & DATABASE VAULT"
                className="text-xs uppercase tracking-[0.22em] text-[#10B981] block mb-2"
              />
              <h2
                className="font-display font-bold text-[var(--text-primary)] leading-none"
                style={{ fontSize: "clamp(2rem, 4vw, 3.2rem)", letterSpacing: "-0.04em" }}
              >
                Persistence, <span className="font-serif italic font-normal text-[#10B981]">wired</span> automatically.
              </h2>
            </div>

            <div className="semay-glass-overlay rounded-md overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-hairline)] flex flex-wrap gap-1.5 font-mono text-xs">
                {(
                  [
                    { id: "postgres", label: "PostgreSQL 16", icon: Database },
                    { id: "mongo", label: "MongoDB 7", icon: Layers },
                    { id: "s3", label: "MinIO S3", icon: HardDrive },
                    { id: "autolink", label: "NEXT_PUBLIC_API_URL", icon: Link2 },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = vaultTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVaultTab(item.id)}
                      className={`px-3 py-1.5 rounded-md inline-flex items-center gap-2 cursor-pointer transition-colors ${
                        active
                          ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="p-6 sm:p-8 min-h-[180px] flex items-center font-mono text-xs">
                <AnimatePresence mode="wait">
                  {vaultTab === "postgres" && (
                    <motion.div key="pg" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="w-full space-y-3">
                      <div className="text-[#10B981]">PostgreSQL 16.4 · TLS 1.3 · 3.1ms Internal RTT</div>
                      <div className="p-3.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] break-all">
                        postgresql://semay_app:••••••@pg-addis.internal:5432/shegerpay_prod
                      </div>
                    </motion.div>
                  )}
                  {vaultTab === "mongo" && (
                    <motion.div key="mg" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="w-full space-y-3">
                      <div className="text-[#10B981]">MongoDB 7 · WiredTiger Replica Set · 3.6ms RTT</div>
                      <div className="p-3.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)] break-all">
                        mongodb://semay_doc:••••••@mongo-addis.internal:27017/events
                      </div>
                    </motion.div>
                  )}
                  {vaultTab === "s3" && (
                    <motion.div key="s3" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="w-full space-y-3">
                      <div className="text-[#10B981]">MinIO S3 · AES-256 · Presigned URLs (60s TTL)</div>
                      <div className="p-3.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)]">
                        bucket://shegerpay-receipts · 18.4 GB / 100 GB
                      </div>
                    </motion.div>
                  )}
                  {vaultTab === "autolink" && (
                    <motion.div key="al" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="w-full space-y-3">
                      <div className="text-[#10B981]">Backend-to-Frontend Auto-Linking Active</div>
                      <div className="p-3.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-hairline)] text-[var(--text-primary)]">
                        NEXT_PUBLIC_API_URL=https://api.shegerpay.et
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>

        {/* ── 75%–100%: ADDIS ABABA & GLOBAL EDGE + ETB ──────── */}
        <div
          ref={ch3Ref}
          className={`absolute inset-0 pt-20 pb-10 px-4 sm:px-6 lg:px-8 flex items-center ${
            activeChapter === 3 ? "z-20 pointer-events-auto" : "z-10 pointer-events-none"
          }`}
        >
          <div className="max-w-6xl mx-auto w-full grid lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-6 semay-glass-overlay rounded-md p-6 space-y-5">
              <ScrambleLabel
                text="04 · ADDIS ABABA & GLOBAL EDGE"
                className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                {CITIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelectCity(c.id)}
                    className={`py-2 px-2.5 rounded-md border cursor-pointer transition-colors ${
                      cityId === c.id
                        ? "border-[#10B981] bg-[#10B981]/15 text-[var(--text-primary)] font-semibold"
                        : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              <div className="pt-3 border-t border-[var(--border-hairline)] flex items-baseline justify-between font-mono">
                <span className="text-xs text-[var(--text-muted)]">{activeCity.hop}</span>
                <span className="text-3xl font-bold text-[#10B981]">{activeCity.rtt}</span>
              </div>
            </div>

            <div className="lg:col-span-6 semay-glass-overlay rounded-md p-6 space-y-5 font-mono text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-md p-1 bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setRail("chapa")}
                    className={`px-3 py-1 rounded-sm cursor-pointer ${
                      rail === "chapa" ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    Chapa
                  </button>
                  <button
                    type="button"
                    onClick={() => setRail("telebirr")}
                    className={`px-3 py-1 rounded-sm cursor-pointer ${
                      rail === "telebirr" ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    Telebirr
                  </button>
                </div>
                <div className="inline-flex gap-1.5">
                  {ETB_PLANS.map((p, i) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setEtbIdx(i)}
                      className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                        etbIdx === i ? "border-[#10B981] bg-[#10B981]/15 text-[var(--text-primary)]" : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="pt-3 border-t border-[var(--border-hairline)] flex items-baseline justify-between">
                <span className="text-[var(--text-muted)]">{ETB_PLANS[etbIdx].note}</span>
                <span className="text-3xl font-bold text-[#10B981]">
                  <SpringNumber value={ETB_PLANS[etbIdx].etb} /> ETB
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
