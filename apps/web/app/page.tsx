"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowRight, Check, Terminal } from "lucide-react";
import {
  LightweightBackdrop,
  heavyMotionAllowed,
} from "../components/landing/LightweightBackdrop";

// Three.js stage is code-split and only fetched when heavy motion is
// allowed (fast connection, desktop, no reduced-motion/data-saver).
// Everyone else gets the CSS LightweightBackdrop — same fixed layer,
// same hero text/CTAs, zero layout shift, no three.js bytes.
const Semay3DStage = dynamic(
  () =>
    import("../components/landing/Semay3DStage").then((m) => m.Semay3DStage),
  { ssr: false },
);
import { DeploySimulatorSection } from "../components/landing/DeploySimulatorSection";
import { HorizontalTourSection } from "../components/landing/HorizontalTourSection";
import { InteractiveCanvasSection } from "../components/landing/InteractiveCanvasSection";
import { SecurityMatrixSection } from "../components/landing/SecurityMatrixSection";
import { GlobeEdgeSection } from "../components/landing/GlobeEdgeSection";
import { EdgeAndPricingSection } from "../components/landing/EdgeAndPricingSection";
import { KineticHeadline, Magnetic, ScrambleLabel } from "../components/landing/KineticPrimitives";
import { WhySemaySection } from "../components/landing/WhySemaySection";
import { useLanguage } from "../lib/i18n";

export default function Home() {
  const { t, lang } = useLanguage();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [heavyMotionOk, setHeavyMotionOk] = useState(false);

  useEffect(() => {
    // Slow connection / data-saver / phone / reduced-motion: skip the
    // Three.js stage and smooth-scroll hijacking entirely; the CSS
    // backdrop carries the hero and content is fully readable without them.
    if (!heavyMotionAllowed()) return;
    setHeavyMotionOk(true);
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    // Lenis + GSAP are lazy-loaded too, so light visitors never download them.
    void Promise.all([
      import("lenis"),
      import("gsap"),
      import("gsap/ScrollTrigger"),
    ]).then(([{ default: Lenis }, { default: gsap }, { ScrollTrigger }]) => {
      if (cancelled) return;
      gsap.registerPlugin(ScrollTrigger);
      const lenis = new Lenis({ lerp: 0.08, smoothWheel: true });
      lenis.on("scroll", () => {
        ScrollTrigger.update();
      });
      const tick = (time: number) => {
        lenis.raf(time * 1000);
      };
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
      cleanup = () => {
        gsap.ticker.remove(tick);
        lenis.destroy();
      };
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText("git push origin main");
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2600);
  };

  return (
    <div id="semay-scroll-root" className="relative min-h-screen overflow-x-clip">
      {/* Persistent background: Three.js stage when allowed, otherwise the
          lightweight CSS ledger backdrop (identical fixed layer, no CLS). */}
      {heavyMotionOk ? <Semay3DStage /> : <LightweightBackdrop />}

      <div className="relative z-10">
        {/* ── SECTION 1: HERO ──────────────────────────────────── */}
        <section
          id="ch-horizon"
          className="relative min-h-screen flex items-center px-4 sm:px-6 lg:px-8 py-20"
        >
          <div className="max-w-7xl mx-auto w-full space-y-8">
            <ScrambleLabel
              text={t("hero.eyebrow").toUpperCase()}
              className="text-xs uppercase tracking-[0.22em] semay-accent-text block"
            />

            <h1
              className="text-[var(--text-primary)] leading-[0.95] max-w-5xl"
              style={{
                fontSize: "clamp(2.8rem, 6.6vw, 6rem)",
                letterSpacing: "-0.04em",
              }}
            >
              {lang === "am" ? (
                t("hero.title")
              ) : (
                <KineticHeadline
                  words={["One", "sky", "for", "your", "entire", "stack."]}
                  italicWord="entire"
                  immediate
                />
              )}
            </h1>

            <p className="text-base sm:text-xl text-[var(--text-muted)] max-w-2xl leading-relaxed">
              {t("hero.sub")}
            </p>
            <p className="font-mono text-xs text-[var(--text-muted)]">
              <span className="font-serif italic text-base semay-accent-text">ሰማይ</span>
              {" "}— “sky” in Amharic. Built in Addis Ababa, billed in Birr.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <Magnetic strength={0.28}>
                <Link
                  href="/register"
                  className="h-12 px-7 rounded-md semay-btn-primary inline-flex items-center gap-2.5 text-sm font-semibold"
                >
                  <span>{t("hero.deploy")}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Magnetic>

              <Magnetic strength={0.18}>
                <button
                  type="button"
                  onClick={handleCopy}
                  aria-label="Copy the deploy trigger command: git push origin main"
                  className="h-12 px-4 rounded-md semay-btn-secondary inline-flex items-center gap-3 font-mono text-xs sm:text-[13px] cursor-pointer"
                >
                  {copyState === "copied" ? (
                    <>
                      <Check className="w-3.5 h-3.5 semay-accent-text" />
                      <span className="semay-accent-text">Copied: git push origin main</span>
                    </>
                  ) : copyState === "failed" ? (
                    <span className="semay-error-text">Copy failed — type: git push origin main</span>
                  ) : (
                    <>
                      <Terminal className="w-3.5 h-3.5 semay-accent-text" />
                      <span className="text-[var(--text-primary)]">$ git push origin main</span>
                    </>
                  )}
                </button>
              </Magnetic>
            </div>
            <p className="font-mono text-[12px] leading-relaxed text-[var(--text-muted)] max-w-xl">
              Connect a GitHub repo once — every push to main triggers a build.
              No repo? Deploy a ZIP archive instead.
            </p>

            {/* Birr ledger strip: real plan prices, real rails, real cap. */}
            <div className="border-y border-[var(--border-hairline)] py-4 max-w-3xl">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 font-mono text-xs sm:grid-cols-4">
                <div>
                  <dt className="uppercase tracking-wider text-[var(--text-muted)]">Free</dt>
                  <dd className="mt-1 text-sm text-[var(--text-primary)]">0 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
                </div>
                <div>
                  <dt className="uppercase tracking-wider text-[var(--text-muted)]">Starter</dt>
                  <dd className="mt-1 text-sm text-[var(--text-primary)]">450 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
                </div>
                <div>
                  <dt className="uppercase tracking-wider text-[var(--text-muted)]">Pro</dt>
                  <dd className="mt-1 text-sm text-[var(--text-primary)]">1,800 ETB<span className="text-[var(--text-muted)]">/mo</span></dd>
                </div>
                <div>
                  <dt className="uppercase tracking-wider text-[var(--text-muted)]">Settle via</dt>
                  <dd className="mt-1 text-sm text-[var(--text-primary)]">Chapa · Telebirr</dd>
                </div>
              </dl>
              <p className="mt-3 font-mono text-[12px] text-[var(--text-muted)]">
                Birr Spend Guard: set a hard monthly cap — paid resources can
                auto-pause at the cap instead of billing past it.{" "}
                <Link href="/#ch-pricing" className="underline underline-offset-4 text-[var(--text-primary)] semay-focusable">
                  See the pricing ledger
                </Link>
              </p>
            </div>
          </div>
        </section>

        {/* ── SECTION 2: INTERACTIVE DEPLOY ILLUSTRATION ─────── */}
        <DeploySimulatorSection />

        {/* ── SECTION 3: 320VH PREZI Z-ZOOM ARCHITECTURE CHAPTER ─ */}
        <HorizontalTourSection />

        {/* ── SECTION 4: DATABASE, STORAGE & AUTO-LINKING ──────── */}
        <InteractiveCanvasSection />

        {/* ── SECTION 5: SECURITY, DOMAINS & ROLLBACKS INDEX ───── */}
        <SecurityMatrixSection />

        {/* ── SECTION 6: LOCAL ETB BILLING & ADDIS EDGE ────────── */}
        <GlobeEdgeSection />

        <WhySemaySection />

        {/* ── SECTION 7 & 8: PRICING LEDGER & 5-COLUMN FOOTER ──── */}
        <EdgeAndPricingSection />
      </div>
    </div>
  );
}
