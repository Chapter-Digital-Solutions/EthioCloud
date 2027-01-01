"use client";

export function StatCard({
  label,
  value,
  sublabel,
  dotColor,
  loading = false,
  title,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  dotColor?: "emerald" | "amber" | "red" | "grey";
  loading?: boolean;
  title?: string;
}) {
  return (
    <div
      title={title}
      className="border-l-2 border-l-[#10B981]/50 bg-transparent px-4 py-3 sm:px-5 space-y-1.5 min-w-0"
    >
      <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
      {loading ? (
        <div className="semay-skeleton h-7 w-16" aria-hidden="true" />
      ) : (
        <div className="flex items-baseline gap-2">
          {dotColor && (
            <span
              className={`w-2 h-2 rounded-full self-center ${
                dotColor === "emerald"
                  ? "bg-[#10B981]"
                  : dotColor === "amber"
                    ? "bg-amber-500"
                    : dotColor === "red"
                      ? "bg-[#EF4444]"
                      : "bg-[#64748B]"
              }`}
            />
          )}
          <span className="font-display text-2xl font-semibold tabular-nums text-[var(--text-primary)]">
            {value}
          </span>
          {sublabel && (
            <span className="text-xs text-[var(--text-muted)] break-words">{sublabel}</span>
          )}
        </div>
      )}
    </div>
  );
}
