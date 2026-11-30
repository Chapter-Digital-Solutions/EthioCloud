"use client";

export function SemayLogo({ collapsed = false }: { collapsed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg
        width="28"
        height="28"
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="6"
          fill="#0EA5E9"
          fillOpacity="0.12"
          stroke="#0EA5E9"
          strokeOpacity="0.45"
          strokeWidth="1.2"
        />
        <path
          d="M6.5 16.5C8.5 11.5 19.5 11.5 21.5 16.5"
          stroke="#0EA5E9"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          d="M9 19.5C11 16.5 17 16.5 19 19.5"
          stroke="#38BDF8"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M11 10.5C12.5 8.8 15.5 8.8 17 10.5"
          stroke="#7DD3FC"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>
      {!collapsed && (
        <span className="font-display font-semibold text-base tracking-tight text-[var(--text-primary)]">
          Semay
        </span>
      )}
    </span>
  );
}
