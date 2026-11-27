"use client";

import { useEffect, useState } from "react";

const CHAPTERS = [
  { id: "ch-horizon", label: "01 Horizon" },
  { id: "ch-simulator", label: "02 Live Simulator" },
  { id: "ch-tour", label: "03 Architecture" },
  { id: "ch-workbench", label: "04 DB & S3 Vault" },
  { id: "ch-security", label: "05 Security" },
  { id: "ch-edge", label: "06 Addis Edge & ETB" },
  { id: "ch-pricing", label: "07 Pricing" },
];

export function SpatialMinimap({
  onJump,
}: {
  onJump: (targetId: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const total = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.min(1, Math.max(0, window.scrollY / total));
      setProgress(pct);

      const offsets = CHAPTERS.map((c) => {
        const el = document.getElementById(c.id);
        return el ? el.getBoundingClientRect().top : Infinity;
      });
      let current = 0;
      offsets.forEach((top, idx) => {
        if (top <= window.innerHeight * 0.45) current = idx;
      });
      setActiveIndex(current);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const radius = 11;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <aside
      aria-label="Chapter Spatial Minimap"
      className="fixed right-4 lg:right-7 top-1/2 -translate-y-1/2 z-40 hidden md:flex flex-col items-end gap-3"
    >
      {/* Active Progress Ring */}
      <div className="semay-glass-overlay rounded-md px-2.5 py-2 flex items-center gap-2 font-mono text-[10px]">
        <svg width="28" height="28" viewBox="0 0 28 28" className="-rotate-90">
          <circle
            cx="14"
            cy="14"
            r={radius}
            fill="none"
            stroke="var(--border-hairline)"
            strokeWidth="2"
          />
          <circle
            cx="14"
            cy="14"
            r={radius}
            fill="none"
            stroke="#10B981"
            strokeWidth="2"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
          />
        </svg>
        <span className="text-[var(--text-primary)] font-semibold w-8 text-right">
          {Math.round(progress * 100)}%
        </span>
      </div>

      {/* 6 Chapter Waypoints */}
      <nav className="semay-glass-overlay rounded-md p-2 space-y-1">
        {CHAPTERS.map((ch, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => onJump(ch.id)}
              className={`w-full flex items-center justify-end gap-2.5 px-2.5 py-1.5 rounded-sm font-mono text-[10px] tracking-wider transition-colors cursor-pointer ${
                isActive
                  ? "text-[#10B981] font-semibold bg-[var(--bg-elevated)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{ch.label}</span>
              <span
                className={`w-1.5 h-1.5 rounded-full transition-transform ${
                  isActive ? "bg-[#10B981] scale-125" : "bg-[var(--border-strong)]"
                }`}
              />
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
