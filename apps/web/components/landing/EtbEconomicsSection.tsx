"use client";

import { useEffect, useState } from "react";
import { useSpring } from "framer-motion";
import { Check, X } from "lucide-react";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

function SpringNumber({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 150, damping: 22 });
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    spring.set(value);
  }, [spring, value]);

  useEffect(() => {
    return spring.on("change", (latest) => setDisplay(Math.round(latest)));
  }, [spring]);

  return <span>{display.toLocaleString()}</span>;
}

const PLANS = [
  {
    id: "free",
    label: "Free",
    etb: 0,
    compute: 0,
    data: 0,
    note: "2 Services · 512MB RAM · 1GB S3",
  },
  {
    id: "starter",
    label: "Starter",
    etb: 450,
    compute: 270,
    data: 180,
    note: "5 Services · Managed PG/Mongo · 20GB S3",
  },
  {
    id: "pro",
    label: "Pro",
    etb: 1800,
    compute: 1100,
    data: 700,
    note: "Unlimited Services · Daily Backups · 100GB S3",
  },
];

export function EtbEconomicsSection() {
  const [rail, setRail] = useState<"chapa" | "telebirr">("chapa");
  const [planIdx, setPlanIdx] = useState(1);

  const active = PLANS[planIdx];

  return (
    <section id="ch-etb" className="relative h-[150vh]">
      <div className="sticky top-0 h-screen pt-16 overflow-hidden flex items-center px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto w-full space-y-10">
          <div className="max-w-3xl space-y-3">
            <ScrambleLabel
              text="CHAPTER 05 · LOCAL ETB ECONOMICS"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.6vw, 3.8rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["One", "ETB", "workspace.", "Zero", "USD", "friction."]}
                italicWord="Zero"
              />
            </h2>
          </div>

          <div className="grid lg:grid-cols-12 gap-8 items-start">
            {/* Left: Editorial Stack Comparison */}
            <div className="lg:col-span-6 grid sm:grid-cols-2 gap-6 font-sans text-sm">
              <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
                <span className="font-mono text-[11px] uppercase text-[var(--text-muted)]">
                  Fragmented Foreign Stack
                </span>
                <ul className="space-y-2.5 text-[var(--text-muted)]">
                  <li className="flex items-center gap-2">
                    <X className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>Vercel + Render + RDS ($60+/mo)</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <X className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>USD credit card rejections</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <X className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    <span>180ms+ overseas DB latency</span>
                  </li>
                </ul>
              </div>

              <div className="space-y-3 border-t border-[#10B981]/50 pt-4">
                <span className="font-mono text-[11px] uppercase text-[#10B981]">
                  Semay Unified Workspace
                </span>
                <ul className="space-y-2.5 text-[var(--text-primary)]">
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                    <span>Frontend + Docker + PG + S3 in 1 place</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                    <span>Instant Chapa &amp; Telebirr settlement</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                    <span>Sub-4ms Addis Ababa Edge peering</span>
                  </li>
                </ul>
              </div>
            </div>

            {/* Right: Chapa & Telebirr Plan Toggle + Spring Breakdown */}
            <div className="lg:col-span-6 semay-glass-overlay rounded-md p-6 sm:p-8 space-y-5 font-mono text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-md p-1 bg-[var(--bg-elevated)] border border-[var(--border-hairline)]">
                  <button
                    type="button"
                    onClick={() => setRail("chapa")}
                    className={`px-3 py-1 rounded-sm cursor-pointer transition-colors ${
                      rail === "chapa"
                        ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    Chapa
                  </button>
                  <button
                    type="button"
                    onClick={() => setRail("telebirr")}
                    className={`px-3 py-1 rounded-sm cursor-pointer transition-colors ${
                      rail === "telebirr"
                        ? "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] font-semibold"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    Telebirr
                  </button>
                </div>

                <div className="inline-flex gap-1.5">
                  {PLANS.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPlanIdx(idx)}
                      className={`px-3 py-1 rounded-md border cursor-pointer transition-colors ${
                        planIdx === idx
                          ? "border-[#10B981] bg-[#10B981]/15 text-[var(--text-primary)] font-semibold"
                          : "border-[var(--border-hairline)] text-[var(--text-muted)]"
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-4 pt-3 border-t border-[var(--border-hairline)]">
                <div>
                  <span className="text-[10px] uppercase text-[var(--text-muted)] block">Compute</span>
                  <span className="text-lg font-bold text-[var(--text-primary)]">
                    <SpringNumber value={active.compute} /> ETB
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-[var(--text-muted)] block">DB &amp; S3</span>
                  <span className="text-lg font-bold text-[var(--text-primary)]">
                    <SpringNumber value={active.data} /> ETB
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-[#10B981] block">
                    Total ({rail})
                  </span>
                  <span className="text-xl font-bold text-[#10B981]">
                    <SpringNumber value={active.etb} /> ETB
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-[var(--text-muted)]">{active.note}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
