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
  { id: "addis", name: "Addis Ababa", rtt: "Live", hop: "Semay runs from this server today", highlight: true },
  { id: "nairobi", name: "Nairobi", rtt: "Planned", hop: "Illustrative map — not a live region" },
  { id: "london", name: "London", rtt: "Planned", hop: "Illustrative map — not a live region" },
  { id: "frankfurt", name: "Frankfurt", rtt: "Planned", hop: "Illustrative map — not a live region" },
];

const ETB_PLANS = [
  { id: "free", label: "Free", etb: 0, note: "2 Services · 512MB RAM · 1GB S3" },
  { id: "starter", label: "Starter", etb: 450, note: "10 Services · 5 DBs · 20GB S3" },
  { id: "pro", label: "Pro", etb: 1800, note: "50 Services · 20 DBs · 100GB S3" },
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
              text="SECTION 06 · LOCAL ETB BILLING & REGION MAP"
              className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
            />
            <h2
              className="text-[var(--text-primary)] leading-[0.98]"
              style={{ fontSize: "clamp(2.2rem, 4.6vw, 4rem)", letterSpacing: "-0.04em" }}
            >
              <KineticHeadline
                words={["Local", "hosting.", "Settled", "in", "Birr."]}
                italicWord="local"
              />
            </h2>
          </div>

          <div className="col-span-12 lg:col-span-5 space-y-2 text-sm">
            <div className="flex items-center gap-2 text-[var(--text-muted)]">
              <X className="w-4 h-4 semay-error-text shrink-0" />
              <span>Dollar-billed platforms: a USD card and currency conversion</span>
            </div>
            <div className="flex items-center gap-2 text-[var(--text-primary)]">
              <Check className="w-4 h-4 semay-accent-text shrink-0" />
              <span>Semay: Chapa &amp; Telebirr ETB, Birr spend cap, አማርኛ</span>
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
                  aria-pressed={city.id === selected}
                  onClick={() => setSelected(city.id)}
                  className={`min-h-10 px-1 cursor-pointer transition-colors semay-focusable ${
                    city.id === selected
                      ? "semay-accent-text font-semibold border-b-2 border-[#10B981]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {city.name}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <div>
                <span className="text-[12px] uppercase text-[var(--text-muted)] block">
                  {activeCity.hop}
                </span>
                <span className="text-sm text-[var(--text-primary)] mt-1 block">
                  {activeCity.name} &rarr; Semay
                </span>
              </div>
              <span
                className={`font-display text-5xl sm:text-6xl font-bold tracking-tighter ${
                  activeCity.highlight ? "semay-accent-text" : "text-[var(--text-primary)]"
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
                    aria-pressed={rail === r}
                    onClick={() => setRail(r)}
                    className={`uppercase cursor-pointer min-h-10 px-1 semay-focusable ${
                      rail === r
                        ? "semay-accent-text font-semibold border-b-2 border-[#10B981]"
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
                    aria-pressed={planIdx === idx}
                    onClick={() => setPlanIdx(idx)}
                    className={`cursor-pointer min-h-10 px-1 semay-focusable ${
                      planIdx === idx ? "text-[var(--text-primary)] font-semibold" : "text-[var(--text-muted)]"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-[var(--text-muted)] leading-relaxed" aria-live="polite">
              {rail === "chapa"
                ? "Chapa checkout: pay by card or mobile money on Chapa's hosted page, then Semay confirms the payment and activates the plan."
                : "Telebirr Direct: enter your Telebirr phone number in Billing and approve the payment prompt — no card involved."}
            </p>
            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[var(--text-muted)]">{activePlan.note}</span>
              <span className="font-display text-4xl font-bold semay-accent-text">
                <SpringNumber value={activePlan.etb} /> <span className="text-xs font-mono">ETB</span>
              </span>
            </div>
            <p className="text-[var(--text-muted)] leading-relaxed">
              Whichever rail you pick, the Birr Spend Guard can cap the month
              at a number you choose — auto-pausing paid resources at the cap
              instead of billing past it.
            </p>
          </div>
        </div>
      </div>
    </motion.section>
  );
}
