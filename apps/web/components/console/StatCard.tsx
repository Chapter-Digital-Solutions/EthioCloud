"use client";

export function StatCard({
  label,
  value,
  sublabel,
  dotColor,
  loading = false,
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  dotColor?: "emerald" | "grey";
  loading?: boolean;
}) {
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-1.5">
      <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
      {loading ? (
        <div className="h-7 w-16 rounded bg-[var(--bg-elevated)] animate-pulse" />
      ) : (
        <div className="flex items-baseline gap-2">
          {dotColor && (
            <span
              className={`w-2 h-2 rounded-full self-center ${
                dotColor === "emerald" ? "bg-[#10B981]" : "bg-[#64748B]"
              }`}
            />
          )}
          <span className="font-display text-2xl font-semibold text-[var(--text-primary)]">
            {value}
          </span>
          {sublabel && (
            <span className="text-xs text-[var(--text-muted)]">{sublabel}</span>
          )}
        </div>
      )}
    </div>
  );
}
