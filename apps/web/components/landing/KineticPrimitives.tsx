"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring } from "framer-motion";

const GLYPHS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/·";

export function ScrambleLabel({
  text,
  className = "",
  triggerKey,
}: {
  text: string;
  className?: string;
  triggerKey?: string | number;
}) {
  const [display, setDisplay] = useState(text);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const runScramble = () => {
    // No scramble for reduced-motion users or non-Latin labels.
    if (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      /[^\x00-\x7F]/.test(text)
    ) {
      setDisplay(text);
      return;
    }
    if (timerRef.current) clearInterval(timerRef.current);
    let iteration = 0;
    timerRef.current = setInterval(() => {
      setDisplay(
        text
          .split("")
          .map((ch, idx) => {
            if (ch === " ") return " ";
            if (idx < iteration) return text[idx];
            return GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
          })
          .join("")
      );
      iteration += 0.65;
      if (iteration >= text.length && timerRef.current) {
        clearInterval(timerRef.current);
        setDisplay(text);
      }
    }, 22);
  };

  useEffect(() => {
    runScramble();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, triggerKey]);

  return (
    <span onMouseEnter={runScramble} className={`font-mono ${className}`} aria-label={text}>
      <span aria-hidden="true">{display}</span>
    </span>
  );
}

export function Magnetic({
  children,
  strength = 0.28,
  className = "",
}: {
  children: React.ReactNode;
  strength?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const sx = useSpring(x, { stiffness: 260, damping: 20 });
  const sy = useSpring(y, { stiffness: 260, damping: 20 });

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // Magnetic drift is a fine-pointer nicety only: never fight touch
    // scrolling or reduced-motion preferences.
    if (e.pointerType !== "mouse") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    x.set((e.clientX - (rect.left + rect.width / 2)) * strength);
    y.set((e.clientY - (rect.top + rect.height / 2)) * strength);
  };

  const onLeave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.div
      ref={ref}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      style={{ x: sx, y: sy }}
      className={`inline-block ${className}`}
    >
      {children}
    </motion.div>
  );
}

export function KineticHeadline({
  words,
  italicWord,
  className = "",
  immediate = false,
}: {
  words: string[];
  italicWord?: string;
  className?: string;
  immediate?: boolean;
}) {
  const prefersReducedMotion = useReducedMotion();
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
  }, []);

  // Wait until after hydration to honor OS reduced-motion so SSR and initial
  // client render emit matching inline styles.
  const reduceMotion = hydrated ? Boolean(prefersReducedMotion) : false;

  return (
    <span className={`inline-flex flex-wrap gap-x-[0.26em] gap-y-1 ${className}`}>
      {words.map((word, idx) => {
        const isItalic = italicWord && word.toLowerCase().replace(/[^a-z]/g, "") === italicWord.toLowerCase();
        return (
          <span key={`${word}-${idx}`} className="inline-block overflow-hidden align-bottom py-0.5">
            <motion.span
              initial={reduceMotion ? false : { y: "110%", rotateX: 38, opacity: 0 }}
              animate={immediate || reduceMotion ? { y: "0%", rotateX: 0, opacity: 1 } : undefined}
              whileInView={!immediate && !reduceMotion ? { y: "0%", rotateX: 0, opacity: 1 } : undefined}
              viewport={{ once: true, amount: 0.4 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : {
                      duration: 0.72,
                      delay: idx * 0.065,
                      ease: [0.22, 1, 0.36, 1],
                    }
              }
              className={`inline-block origin-bottom ${
                isItalic ? "font-serif italic font-normal semay-accent-text pr-1" : "font-display font-bold"
              }`}
            >
              {word}
            </motion.span>
          </span>
        );
      })}
    </span>
  );
}
