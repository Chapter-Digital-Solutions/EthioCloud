"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useScroll, useSpring, useTransform } from "framer-motion";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

export function HorizontalTourSection() {
  const containerRef = useRef<HTMLElement | null>(null);
  const [activeLayer, setActiveLayer] = useState<number>(-1);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end end"],
  });

  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 150,
    damping: 24,
    mass: 0.55,
    restDelta: 0.001,
  });

  // Sync active 3D background slab with the currently visible architecture stage
  useEffect(() => {
    const unsub = scrollYProgress.on("change", (p) => {
      let next = -1;
      if (p > 0.01 && p < 0.25) next = 0; // Top 3D Layer: Frontend
      else if (p >= 0.25 && p < 0.51) next = 1; // Middle 3D Layer: Backend
      else if (p >= 0.51 && p < 0.77) next = 2; // Bottom 3D Layer: Database
      else next = -1; // Overview / Outside: All 3 layers connected

      setActiveLayer((prev) => {
        if (prev !== next) {
          window.dispatchEvent(new CustomEvent("semay:active-layer", { detail: { layer: next } }));
        }
        return next;
      });
    });
    return () => {
      unsub();
      window.dispatchEvent(new CustomEvent("semay:active-layer", { detail: { layer: -1 } }));
    };
  }, [scrollYProgress]);

  // Node 1: Top Layer — Website & App Interface (0% -> 26%)
  const n1Scale = useTransform(smoothProgress, [0, 0.14, 0.26], [1, 1, 0.98]);
  const n1Opacity = useTransform(smoothProgress, [0, 0.14, 0.26], [1, 1, 0]);
  const n1Y = useTransform(smoothProgress, [0, 0.14, 0.26], [0, 0, -28]);

  // Node 2: Middle Layer — Backend Server (22% -> 52%)
  const n2Scale = useTransform(smoothProgress, [0.22, 0.32, 0.43, 0.52], [0.98, 1, 1, 0.98]);
  const n2Opacity = useTransform(smoothProgress, [0.22, 0.32, 0.43, 0.52], [0, 1, 1, 0]);
  const n2Y = useTransform(smoothProgress, [0.22, 0.32, 0.43, 0.52], [32, 0, 0, -28]);

  // Node 3: Bottom Layer — Database & File Vault (48% -> 78%)
  const n3Scale = useTransform(smoothProgress, [0.48, 0.58, 0.69, 0.78], [0.98, 1, 1, 0.98]);
  const n3Opacity = useTransform(smoothProgress, [0.48, 0.58, 0.69, 0.78], [0, 1, 1, 0]);
  const n3Y = useTransform(smoothProgress, [0.48, 0.58, 0.69, 0.78], [32, 0, 0, -28]);

  // 74% -> 100%: Connected 3-Layer Overview
  const overviewScale = useTransform(smoothProgress, [0.74, 0.86, 1], [0.98, 1, 1]);
  const overviewOpacity = useTransform(smoothProgress, [0.74, 0.86, 1], [0, 1, 1]);
  const overviewY = useTransform(smoothProgress, [0.74, 0.86, 1], [32, 0, 0]);

  return (
    <section id="ch-tour" ref={containerRef} className="relative h-[190vh] sm:h-[210vh]">
      <div className="sticky top-0 h-screen w-full overflow-hidden flex flex-col justify-center px-4 sm:px-6 lg:px-8 pt-16">
        <div className="max-w-7xl mx-auto w-full relative h-[80vh] flex flex-col justify-between">
          {/* Header + Live 3D Layer Sync Indicator */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 z-30">
            <div className="space-y-2">
              <ScrambleLabel
                text="SECTION 03 · HOW THE 3 CLOUD LAYERS WORK TOGETHER"
                className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
              />
              <h2
                className="text-[var(--text-primary)] leading-[0.98]"
                style={{ fontSize: "clamp(1.85rem, 4.2vw, 3.5rem)", letterSpacing: "-0.04em" }}
              >
                <KineticHeadline
                  words={["Three", "layers,", "one", "system."]}
                  italicWord="one"
                />
              </h2>
            </div>

            {/* Visual 3-Plane Sync Legend */}
            <div className="inline-flex items-center gap-2 font-mono text-[12px] text-[var(--text-muted)]">
              <span className={activeLayer === 0 ? "semay-accent-text font-semibold" : ""}>Top: Web</span>
              <span>/</span>
              <span className={activeLayer === 1 ? "semay-accent-text font-semibold" : ""}>Mid: Server</span>
              <span>/</span>
              <span className={activeLayer === 2 ? "semay-accent-text font-semibold" : ""}>Base: Data</span>
            </div>
          </div>

          {/* 3D Z-Axis Stage */}
          <div className="relative flex-1 flex items-center justify-center">
            {/* Layer 01 (Top 3D Plane): Website & App Interface */}
            <motion.div
              style={{ scale: n1Scale, opacity: n1Opacity, y: n1Y }}
              className="pointer-events-none absolute inset-x-0 max-w-4xl mx-auto grid grid-cols-12 gap-4 sm:gap-8 items-end border-b border-[var(--border-hairline)] pb-6 sm:pb-10 bg-[var(--bg-canvas)]/55 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none p-4 sm:p-0 rounded-md"
            >
              <div className="col-span-12 md:col-span-4">
                <span className="font-display font-bold text-4xl sm:text-7xl semay-accent-text tracking-tighter">
                  01
                </span>
                <p className="font-mono text-[12px] sm:text-xs text-[var(--text-muted)] mt-1 sm:mt-2">
                  TOP 3D LAYER · WHAT USERS SEE
                </p>
              </div>
              <div className="col-span-12 md:col-span-8 space-y-2.5 sm:space-y-3">
                <h3 className="font-display text-2xl sm:text-4xl font-bold text-[var(--text-primary)]">
                  Your website &amp; app interface.
                </h3>
                <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
                  Whenever you push an update, Semay builds your website and serves it through Caddy with automatic HTTPS. Semay runs on a single server today — there is no global edge network, and we will say so plainly until there is.
                </p>
                <div className="font-mono text-[12px] sm:text-xs semay-accent-text pt-1">
                  Next.js · Caddy · Automatic HTTPS
                </div>
              </div>
            </motion.div>

            {/* Layer 02 (Middle 3D Plane): Backend Server */}
            <motion.div
              style={{ scale: n2Scale, opacity: n2Opacity, y: n2Y }}
              className="pointer-events-none absolute inset-x-0 max-w-4xl mx-auto grid grid-cols-12 gap-4 sm:gap-8 items-end border-b border-[var(--border-hairline)] pb-6 sm:pb-10 bg-[var(--bg-canvas)]/55 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none p-4 sm:p-0 rounded-md"
            >
              <div className="col-span-12 md:col-span-4">
                <span className="font-display font-bold text-4xl sm:text-7xl semay-accent-text tracking-tighter">
                  02
                </span>
                <p className="font-mono text-[12px] sm:text-xs text-[var(--text-muted)] mt-1 sm:mt-2">
                  MIDDLE 3D LAYER · THE ENGINE
                </p>
              </div>
              <div className="col-span-12 md:col-span-8 space-y-2.5 sm:space-y-3">
                <h3 className="font-display text-2xl sm:text-4xl font-bold text-[var(--text-primary)]">
                  Your backend server, in an isolated container.
                </h3>
                <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
                  Your app&apos;s logic, APIs, and payments run in isolated containers. When you publish changes, Semay verifies the new version is healthy before switching users over.
                </p>
                <div className="font-mono text-[12px] sm:text-xs semay-accent-text pt-1">
                  Docker Runtime · Health-checked deploys · WebSockets
                </div>
              </div>
            </motion.div>

            {/* Layer 03 (Bottom 3D Plane): Database & File Vault */}
            <motion.div
              style={{ scale: n3Scale, opacity: n3Opacity, y: n3Y }}
              className="pointer-events-none absolute inset-x-0 max-w-4xl mx-auto grid grid-cols-12 gap-4 sm:gap-8 items-end border-b border-[var(--border-hairline)] pb-6 sm:pb-10 bg-[var(--bg-canvas)]/55 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none p-4 sm:p-0 rounded-md"
            >
              <div className="col-span-12 md:col-span-4">
                <span className="font-display font-bold text-4xl sm:text-7xl semay-accent-text tracking-tighter">
                  03
                </span>
                <p className="font-mono text-[12px] sm:text-xs text-[var(--text-muted)] mt-1 sm:mt-2">
                  BOTTOM 3D LAYER · THE MEMORY
                </p>
              </div>
              <div className="col-span-12 md:col-span-8 space-y-2.5 sm:space-y-3">
                <h3 className="font-display text-2xl sm:text-4xl font-bold text-[var(--text-primary)]">
                  Your database &amp; file vault.
                </h3>
                <p className="text-sm sm:text-base text-[var(--text-muted)] leading-relaxed">
                  Customer accounts, orders, and uploaded files live next to your server, with backup and restore available from the console. Keep your own off-host copies too — no single server is a backup strategy.
                </p>
                <div className="font-mono text-[12px] sm:text-xs semay-accent-text pt-1">
                  PostgreSQL 16 &amp; MongoDB 7 · MinIO S3 Storage · Backup &amp; Restore
                </div>
              </div>
            </motion.div>

            {/* 74%–100%: Connected 3-Layer Overview */}
            <motion.div
              style={{ scale: overviewScale, opacity: overviewOpacity, y: overviewY }}
              className="pointer-events-none absolute inset-x-0 max-w-5xl mx-auto space-y-6 sm:space-y-8 bg-[var(--bg-canvas)]/55 sm:bg-transparent backdrop-blur-[2px] sm:backdrop-blur-none p-4 sm:p-0 rounded-md"
            >
              <svg viewBox="0 0 960 120" className="w-full h-16 sm:h-24 pointer-events-none" fill="none">
                <path
                  d="M 80 60 C 230 10, 330 110, 480 60 C 630 10, 730 110, 880 60"
                  stroke="var(--border-hairline)"
                  strokeWidth="1.5"
                  strokeDasharray="4 6"
                />
                <path
                  d="M 80 60 C 230 10, 330 110, 480 60 C 630 10, 730 110, 880 60"
                  stroke="#10B981"
                  strokeWidth="2.5"
                />
                <circle r="5" fill="#10B981">
                  <animateMotion
                    dur="2.4s"
                    repeatCount="indefinite"
                    path="M 80 60 C 230 10, 330 110, 480 60 C 630 10, 730 110, 880 60"
                  />
                </circle>
              </svg>

              <div className="grid grid-cols-12 gap-4 sm:gap-6 font-mono text-xs border-t border-[var(--border-hairline)] pt-5 sm:pt-6">
                <div className="col-span-12 md:col-span-4 space-y-1">
                  <span className="semay-accent-text">01 · TOP LAYER</span>
                  <p className="text-[var(--text-primary)] font-sans font-semibold text-sm sm:text-base">
                    Website &amp; App UI
                  </p>
                </div>
                <div className="col-span-12 md:col-span-4 space-y-1">
                  <span className="semay-accent-text">02 · MIDDLE LAYER</span>
                  <p className="text-[var(--text-primary)] font-sans font-semibold text-sm sm:text-base">
                    Backend &amp; APIs
                  </p>
                </div>
                <div className="col-span-12 md:col-span-4 space-y-1">
                  <span className="semay-accent-text">03 · BOTTOM LAYER</span>
                  <p className="text-[var(--text-primary)] font-sans font-semibold text-sm sm:text-base">
                    Data &amp; Files
                  </p>
                </div>
              </div>
            </motion.div>
          </div>

          <div className="font-mono text-[12px] sm:text-[12px] text-[var(--text-muted)] flex justify-between border-t border-[var(--border-hairline)] pt-3 sm:pt-4">
            <span>SCROLL TO STEP THROUGH ALL 3 LAYERS</span>
            <span className="semay-accent-text">
              {activeLayer === 0
                ? "HIGHLIGHTING TOP LAYER"
                : activeLayer === 1
                  ? "HIGHLIGHTING MIDDLE LAYER"
                  : activeLayer === 2
                    ? "HIGHLIGHTING BOTTOM LAYER"
                    : "ALL 3 LAYERS CONNECTED"}
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
