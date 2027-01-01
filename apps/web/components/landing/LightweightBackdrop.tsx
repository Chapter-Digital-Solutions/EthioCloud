"use client";

/**
 * Lightweight static hero backdrop + heavy-motion gate, shared by the
 * landing page and the auth shell.
 *
 * The Three.js stage is decoration. On slow connections (2g/3g, low
 * downlink), data-saver, phones, low-memory devices, or reduced-motion,
 * shipping and running it costs real Birr in data and battery — so those
 * visitors get this pure-CSS ledger backdrop instead: obsidian/emerald
 * hairlines and the ሰማይ watermark, no JS animation, no extra requests.
 * It is `fixed inset-0` exactly like the 3D stage, so swapping between
 * the two never shifts layout, and hero text/CTAs are identical either way.
 */

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
}

export function heavyMotionAllowed(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
  if (window.matchMedia("(max-width: 767px)").matches) return false;
  const conn = (navigator as { connection?: NetworkInformationLike }).connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType && ["slow-2g", "2g", "3g"].includes(conn.effectiveType)) {
    return false;
  }
  if (typeof conn?.downlink === "number" && conn.downlink > 0 && conn.downlink < 1.5) {
    return false;
  }
  const deviceMemory = (navigator as { deviceMemory?: number }).deviceMemory;
  if (typeof deviceMemory === "number" && deviceMemory <= 2) return false;
  return true;
}

export function LightweightBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 select-none overflow-hidden"
    >
      {/* Emerald ledger glow, top-right — echoes the 3D stack's accent slab. */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 55% 42% at 78% 18%, rgba(16,185,129,0.13), transparent 65%), radial-gradient(ellipse 40% 32% at 12% 82%, rgba(16,185,129,0.06), transparent 65%)",
        }}
      />
      {/* Hairline ledger grid. */}
      <div
        className="absolute inset-0 opacity-[0.05]"
        style={{
          backgroundImage:
            "linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)",
          backgroundSize: "56px 56px",
        }}
      />
      {/* Three stacked slab outlines — the static echo of the 3D stack. */}
      <div className="absolute right-[6%] top-[16%] hidden sm:block">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="h-24 w-72 rounded-md border"
            style={{
              marginTop: i === 0 ? 0 : -58,
              transform: `translateX(${i * 26}px) rotate(-4deg)`,
              borderColor:
                i === 1 ? "rgba(16,185,129,0.4)" : "var(--border-hairline)",
              background:
                i === 1 ? "rgba(16,185,129,0.05)" : "transparent",
            }}
          />
        ))}
      </div>
      {/* ሰማይ watermark, serif italic — brand identity without a byte of JS. */}
      <span
        className="absolute -right-4 bottom-[6%] font-serif italic leading-none text-[var(--text-primary)] opacity-[0.05]"
        style={{ fontSize: "clamp(7rem, 18vw, 15rem)" }}
      >
        ሰማይ
      </span>
    </div>
  );
}
