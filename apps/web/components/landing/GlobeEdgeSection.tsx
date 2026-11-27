"use client";

import { useEffect, useState } from "react";
import { motion, useSpring } from "framer-motion";
import { Check, X } from "lucide-react";
import type { OriginCityId } from "./Semay3DStage";
import { KineticHeadline, ScrambleLabel } from "./KineticPrimitives";

function SpringNumber({ value }: { value: number }) {
  const spring = useSpring(value, { stiffness: 150, damping: 22 });
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    spring.set(value);
  }, [spring, value]);
  useEffect(() => spring.on("change", (latest) => setDisplay(Math.round(latest))), [spring]);
  return <span>{display.toLocaleString()}</span>;
}

const CITIES: { id: OriginCityId; name: string; rtt: string; hop: string; highlight?: boolean }[] = [
  { id: "addis", name: "Addis Ababa", rtt: "< 4ms", hop: "Direct Local Peering (Ethio-IX)", highlight: true },
  { id: "nairobi", name: "Nairobi", rtt: "38ms", hop: "East Africa Fiber Backbone" },
  { id: "london", name: "London", rtt: "162ms", hop: "Subsea Europe -> Djibouti -> Addis" },
  { id: "frankfurt", name: "Frankfurt", rtt: "184ms", hop: "EU-Central -> Djibouti -> Addis" },
];

const ETB_PLANS = [
  { id: "free", label: "Free", etb: 0, compute: 0, data: 0, note: "2 Services · 512MB RAM · 1GB S3" },
  { id: "starter", label: "Starter", etb: 450, compute: 270, data: 180, note: "5 Services · PG/Mongo · 20GB S3" },
  { id: "pro", label: "Pro Team", etb: 1800, compute: 1100, data: 700, note: "Unlimited · Daily Backups · 100GB S3" },
];

export function GlobeEdgeSection() {
  const [selected, setSelected] = useState<OriginCityId>("addis");
  const [rail, setRail] = useState<"chapa" | "telebirr">("chapa");
  const [planIdx, setPlanIdx] = useState(1);

  const activeCity = CITIES.find((c) => c.id === selected) ?? CITIES[0];
  const activePlan = ETB_PLANS[planIdx];

  return (
    <motion.section
      id="ch-edge"
      initial={{ opacity: 0, y: 28 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.18 }}
      transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
      className="relative py-36 px-4 sm:px-6 lg:px-8"
    >
      <div className="max-w-7xl mx-auto w-full space-y-14">
        <div className="grid grid-cols-12 gap-8 items-end border-b border-[var(--border-hairline)] pb-10">
          <div className="col-span-12 lg:col-span-7 space-y-3">
            <ScrambleLabel
              text="SECTION 06 · LOCAL ETB BILLING & ADDIS ABABA EDGE"
              className="text-xs uppercase tracking-[0.22em] text-[#10B981] block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["Sub-4ms", "local", "edge.", "Settled", "in", "Birr."]}
                italicWord="local"
              />
            </h2>
          </div>

          <div className="col-span-12 lg:col-span-5 space-y-2 text-sm">
            <div className="flex items-center gap-2 text-[var(--text-muted)]">
              <X className="w-4 h-4 text-rose-400 shrink-0" />
              <span>Foreign USD stacks: card rejections &amp; 180ms+ latency</span>
            </div>
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <Check className="w-4 h-4 text-[#10B981] shrink-0" />
              <span>Semay: Chapa &amp; Telebirr ETB + &lt; 4ms local peering</span>
            </div>
          </div>
        </div>

        {/* Asymmetric 7 + 5 Editorial Split (Zero Boxed Cards) */}
        <div className="grid grid-cols-12 gap-10 lg:gap-14 items-start font-mono text-xs">
          <div className="col-span-12 lg:col-span-7 space-y-6">
            <div className="flex flex-wrap gap-5 border-b border-[var(--border-hairline)] pb-3">
              {CITIES.map((city) => (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => setSelected(city.id)}
                  className={`pb-1 cursor-pointer transition-colors ${
                    city.id === selected
                      ? "text-[#10B981] font-semibold border-b-2 border-[#10B981]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {city.name}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <span className="text-[11px] uppercase text-[var(--text-muted)] block">
                  {activeCity.hop}
                </span>
                <span className="text-sm text-[var(--text-primary)] mt-1 block">
                  {activeCity.name} &rarr; Addis-POP-01
                </span>
              </div>
              <span
                className={`font-display text-5xl sm:text-6xl font-bold tracking-tighter ${
                  activeCity.highlight ? "text-[#10B981]" : "text-[var(--text-primary)]"
                }`}
              >
                {activeCity.rtt}
              </span>
            </div>
          </div>

          <div className="col-span-12 lg:col-span-5 lg:border-l border-[var(--border-hairline)] lg:pl-10 space-y-6">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex gap-4">
                {(["chapa", "telebirr"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRail(r)}
                    className={`uppercase cursor-pointer pb-1 ${
                      rail === r
                        ? "text-[#10B981] font-semibold border-b-2 border-[#10B981]"
                        : "text-[var(--text-muted)]"
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <div className="flex gap-3">
                {ETB_PLANS.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPlanIdx(idx)}
                    className={`cursor-pointer ${
                      planIdx === idx ? "text-[var(--text-primary)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-baseline justify-between">
              <span className="text-[var(--text-muted)]">{activePlan.note}</span>
              <span className="font-display text-4xl font-bold text-[#10B981]">
                <SpringNumber value={activePlan.etb} /> <span className="text-xs font-mono">ETB</span>
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
