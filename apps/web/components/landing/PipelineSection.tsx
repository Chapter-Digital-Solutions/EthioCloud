"use client";

import { useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

gsap.registerPlugin(ScrollTrigger);

const NODES = [
  {
    num: "01",
    title: "GitHub Webhook",
    tag: "HMAC-SHA256 · REF/MAIN",
    cmd: "$ git push semay main",
    logs: [
      "[webhook] X-Hub-Signature-256 verified (2ms)",
      "[git] cloning commit 8f31c0a (abebe/shegerpay)",
      "[detect] Next.js 15 + NestJS + Dockerfile",
    ],
  },
  {
    num: "02",
    title: "Docker Build Sandbox",
    tag: "BUILDKIT · CGROUPS V2",
    cmd: "$ docker buildx build --tag semay/shegerpay:v42 .",
    logs: [
      "[buildkit] cache hit node:20-alpine (0.4s)",
      "[vault] injected 14 AES-256-GCM encrypted secrets",
      "[image] built semay/shegerpay:v42 (118 MB)",
    ],
  },
  {
    num: "03",
    title: "Zero-Downtime Caddy Swap",
    tag: "ATOMIC UPSTREAM CUTOVER",
    cmd: "$ caddy reload --adapter semay-ingress",
    logs: [
      "[health] GET http://127.0.0.1:41092/api/v1 -> 200 OK",
      "[caddy] draining connections from v41 (0 dropped)",
      "[caddy] atomic upstream swap -> v42 live",
    ],
  },
  {
    num: "04",
    title: "Auto-SSL",
    tag: "ACME · TLS 1.3 · HTTP/3",
    cmd: "$ acme issue --domain api.shegerpay.et",
    logs: [
      "[acme] HTTP-01 challenge verified in 380ms",
      "[tls] ECDSA P-256 wildcard certificate active",
      "[live] https://api.shegerpay.et -> OPERATIONAL",
    ],
  },
];

export function PipelineSection() {
  const outerRef = useRef<HTMLElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    const outer = outerRef.current;
    const stage = stageRef.current;
    const track = trackRef.current;
    if (!outer || !stage || !track) return;

    const ctx = gsap.context(() => {
      // Prezi Z-axis zoom in from deep background space (0.4 -> 1)
      gsap.fromTo(
        stage,
        { scale: 0.48, opacity: 0 },
        {
          scale: 1,
          opacity: 1,
          ease: "power2.out",
          scrollTrigger: {
            trigger: outer,
            start: "top 95%",
            end: "top 25%",
            scrub: 1.2,
          },
        }
      );

      // Pan laterally across nodes & step active log terminal
      ScrollTrigger.create({
        trigger: outer,
        start: "top top",
        end: "bottom bottom",
        scrub: 1.2,
        onUpdate: (self) => {
          const p = self.progress;
          const idx = Math.min(3, Math.max(0, Math.floor(p * 3.99)));
          setActiveIdx(idx);
          gsap.to(track, {
            xPercent: -p * 18,
            duration: 0.3,
            ease: "power2.out",
            overwrite: "auto",
          });
        },
      });
    }, outerRef);

    return () => ctx.revert();
  }, []);

  const current = NODES[activeIdx];

  return (
    <section id="pipeline" ref={outerRef} className="relative h-[200vh]">
      <div className="sticky top-0 h-screen pt-16 overflow-hidden flex items-center px-4 sm:px-6 lg:px-8">
        <div ref={stageRef} className="max-w-7xl mx-auto w-full space-y-10">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <ScrambleLabel
                text="STAGE 02 · Z-AXIS BUILD PIPELINE"
                className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
              />
              <h2
                className="text-[var(--text-primary)] leading-[0.98]"
                style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
              >
                <KineticHeadline
                  words={["From", "Git", "push", "to", "live", "container."]}
                  italicWord="live"
                />
              </h2>
            </div>

            <ScrambleLabel
              text={current.tag}
              triggerKey={current.num}
              className="text-xs text-[var(--text-muted)]"
            />
          </div>

          {/* Spatial Panning Node Rail + Curved Energy Beam */}
          <div ref={trackRef} className="relative">
            <svg
              viewBox="0 0 1000 60"
              className="hidden md:block w-full h-12 pointer-events-none"
              fill="none"
            >
              <path
                d="M 40 30 Q 260 5, 500 30 T 960 30"
                stroke="var(--border-hairline)"
                strokeWidth="1.5"
              />
              <path
                d="M 40 30 Q 260 5, 500 30 T 960 30"
                stroke="#10B981"
                strokeWidth="2"
                strokeDasharray="1000"
                strokeDashoffset={1000 - ((activeIdx + 1) / 4) * 1000}
                style={{ transition: "stroke-dashoffset 0.5s ease" }}
              />
            </svg>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              {NODES.map((node, idx) => {
                const isActive = idx === activeIdx;
                return (
                  <button
                    key={node.num}
                    type="button"
                    onClick={() => setActiveIdx(idx)}
                    className={`text-left p-4 rounded-md transition-all cursor-pointer semay-glass-overlay ${
                      isActive
                        ? "border-[#10B981]/60 scale-[1.02]"
                        : "opacity-60 hover:opacity-95"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[11px] mb-2">
                      <span className={isActive ? "text-[#10B981] font-bold" : "text-[var(--text-muted)]"}>
                        NODE {node.num}
                      </span>
                      {isActive && <span className="w-2 h-2 rounded-full bg-[#10B981] animate-pulse" />}
                    </div>
                    <p className="font-display font-semibold text-sm sm:text-base text-[var(--text-primary)]">
                      {node.title}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Floating Glass Live Terminal */}
          <div className="semay-glass-overlay rounded-md p-5 sm:p-7 font-mono text-xs space-y-3">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-hairline)] text-[var(--text-muted)]">
              <span>{current.cmd}</span>
              <span className="text-[#10B981]">STAGE {current.num} / 04</span>
            </div>
            <div className="space-y-2">
              {current.logs.map((line) => (
                <div key={line} className="text-[var(--text-primary)]">
                  <span className="text-[#10B981] mr-2">&gt;</span>
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
