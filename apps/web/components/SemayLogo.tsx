"use client";

import Image from "next/image";

export function SemayLogo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white/95 p-0.5 shadow-sm ring-1 ring-black/10 dark:ring-white/15">
        <Image
          src="/semay-mark.png"
          alt="Semay"
          width={28}
          height={28}
          unoptimized
          priority
          className="h-full w-full object-contain"
        />
      </span>
      {!collapsed && (
        <span className="font-display text-base font-semibold tracking-tight text-[var(--text-primary)]">
          Semay
        </span>
      )}
    </span>
  );
}
