/** Semay Bot mark: a friendly robot wearing an Ethiopian tricolor scarf. */
export function SemayBotMark({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* Antenna */}
      <line
        x1="12"
        y1="2.6"
        x2="12"
        y2="4.8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="12" cy="2.2" r="1.3" fill="#FCDD09" />
      {/* Robot head */}
      <rect x="4.2" y="4.6" width="15.6" height="10.2" rx="3.6" fill="currentColor" />
      {/* Eyes and mouth */}
      <circle cx="9.2" cy="9.3" r="1.55" fill="#34D399" />
      <circle cx="14.8" cy="9.3" r="1.55" fill="#34D399" />
      <rect x="9.6" y="12" width="4.8" height="1.3" rx="0.65" fill="#10B981" />
      {/* Ethiopian scarf: green, yellow, red, with a short tail */}
      <rect x="3.4" y="14.6" width="17.2" height="2.2" rx="1.1" fill="#078930" />
      <rect x="3.4" y="16.6" width="17.2" height="2.2" rx="1.1" fill="#FCDD09" />
      <rect x="3.4" y="18.6" width="17.2" height="2.2" rx="1.1" fill="#DA121A" />
      <rect x="17.2" y="19.2" width="2.6" height="3.8" rx="1.2" fill="#DA121A" />
      <rect x="17.2" y="20.4" width="2.6" height="1" fill="#FCDD09" />
    </svg>
  );
}
