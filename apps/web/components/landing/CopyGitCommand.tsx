"use client";

import { useEffect, useState } from "react";
import { Terminal, Play, Check, RotateCcw } from "lucide-react";

const SIM_STEPS = [
  "Detecting Next.js 15 + NestJS workspace...",
  "Building isolated Docker container (BuildKit)...",
  "Injecting AES-256-GCM secrets & PG link...",
  "Live -> https://shegerpay.semay.app (14ms)",
];

export function CopyGitCommand() {
  const [phase, setPhase] = useState<"idle" | "running" | "done">("idle");
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    if (phase !== "running") return;
    if (stepIdx >= SIM_STEPS.length - 1) {
      setPhase("done");
      return;
    }
    const timer = setTimeout(() => {
      setStepIdx((prev) => prev + 1);
    }, 850);
    return () => clearTimeout(timer);
  }, [phase, stepIdx]);

  const handleClick = () => {
    if (phase === "idle") {
      setStepIdx(0);
      setPhase("running");
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        navigator.clipboard.writeText("npx semay init").catch(() => {});
      }
    } else if (phase === "done") {
      setPhase("idle");
      setStepIdx(0);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className="semay-btn-secondary h-11 px-4 rounded-md inline-flex items-center gap-3 font-mono text-xs sm:text-[13px] cursor-pointer min-w-[280px] sm:min-w-[355px] justify-between"
    >
      <span className="inline-flex items-center gap-2.5 truncate">
        {phase === "idle" && (
          <>
            <Terminal className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
            <span className="text-[var(--text-primary)]">
              <span className="text-[var(--text-muted)] mr-1.5">$</span>
              npx semay init
            </span>
          </>
        )}

        {phase === "running" && (
          <>
            <span className="w-2 h-2 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
            <span className="text-[#F59E0B] truncate">{SIM_STEPS[stepIdx]}</span>
          </>
        )}

        {phase === "done" && (
          <>
            <Check className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
            <span className="text-[#10B981] truncate">{SIM_STEPS[3]}</span>
          </>
        )}
      </span>

      <span className="pl-2.5 border-l border-[var(--border-hairline)] text-[10px] uppercase tracking-wider text-[var(--text-muted)] inline-flex items-center gap-1 shrink-0">
        {phase === "idle" && (
          <>
            <Play className="w-2.5 h-2.5 text-[#F59E0B]" />
            <span>Run</span>
          </>
        )}
        {phase === "running" && <span>{stepIdx + 1}/4</span>}
        {phase === "done" && (
          <>
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Reset</span>
          </>
        )}
      </span>
    </button>
  );
}
