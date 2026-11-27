"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight, Check, Terminal } from "lucide-react";
import { Semay3DStage } from "../components/landing/Semay3DStage";
import { DeploySimulatorSection } from "../components/landing/DeploySimulatorSection";
import { HorizontalTourSection } from "../components/landing/HorizontalTourSection";
import { InteractiveCanvasSection } from "../components/landing/InteractiveCanvasSection";
import { SecurityMatrixSection } from "../components/landing/SecurityMatrixSection";
import { GlobeEdgeSection } from "../components/landing/GlobeEdgeSection";
import { EdgeAndPricingSection } from "../components/landing/EdgeAndPricingSection";
import { KineticHeadline, Magnetic, ScrambleLabel } from "../components/landing/KineticPrimitives";

gsap.registerPlugin(ScrollTrigger);

export default function Home() {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const lenis = new Lenis({
      lerp: 0.08,
      smoothWheel: true,
    });

    lenis.on("scroll", () => {
      ScrollTrigger.update();
    });

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(tick);
      lenis.destroy();
    };
  }, []);

  const handleCopy = () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText("git push semay main").catch(() => {});
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div id="semay-scroll-root" className="relative min-h-screen overflow-x-clip">
      {/* Persistent Three.js 3D 3-Layer Stack & Globe Background */}
      <Semay3DStage />

      <div className="relative z-10">
        {/* ── SECTION 1: HERO ──────────────────────────────────── */}
        <section
          id="ch-horizon"
          className="relative min-h-screen flex items-center px-4 sm:px-6 lg:px-8 py-20"
        >
          <div className="max-w-7xl mx-auto w-full space-y-8">
            <ScrambleLabel
              text="ADDIS ABABA CLOUD · DOCKER + CADDY + MINIO S3"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />

            <h1
              className="text-[var(--text-primary)] leading-[0.95] max-w-5xl"
              style={{
                fontSize: "clamp(2.8rem, 6.6vw, 6rem)",
                letterSpacing: "-0.04em",
              }}
            >
              <KineticHeadline
                words={["One", "sky", "for", "your", "entire", "stack."]}
                italicWord="entire"
                immediate
              />
            </h1>

            <p className="text-base sm:text-xl text-[var(--text-muted)] max-w-2xl leading-relaxed">
              Push Git. Semay builds your frontend, runs Docker containers, provisions PostgreSQL, and settles in ETB.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <Magnetic strength={0.28}>
                <Link
                  href="/register"
                  className="h-12 px-7 rounded-md semay-btn-primary inline-flex items-center gap-2.5 text-sm font-semibold"
                >
                  <span>Deploy</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Magnetic>

              <Magnetic strength={0.18}>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="h-12 px-4 rounded-md semay-btn-secondary inline-flex items-center gap-3 font-mono text-xs sm:text-[13px] cursor-pointer"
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
          </div>
        </section>

        {/* ── SECTION 2: INTERACTIVE LIVE DEPLOY SIMULATOR ─────── */}
        <DeploySimulatorSection />

        {/* ── SECTION 3: 320VH PREZI Z-ZOOM ARCHITECTURE CHAPTER ─ */}
        <HorizontalTourSection />

        {/* ── SECTION 4: DATABASE, STORAGE & AUTO-LINKING ──────── */}
        <InteractiveCanvasSection />

        {/* ── SECTION 5: SECURITY, DOMAINS & ROLLBACKS INDEX ───── */}
        <SecurityMatrixSection />

        {/* ── SECTION 6: LOCAL ETB BILLING & ADDIS EDGE ────────── */}
        <GlobeEdgeSection />

        {/* ── SECTION 7 & 8: PRICING LEDGER & 5-COLUMN FOOTER ──── */}
        <EdgeAndPricingSection />
      </div>
    </div>
  );
}
