"use client";

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="py-14 px-6 text-center space-y-4">
      <div className="w-12 h-12 rounded-xl bg-[#10B981]/10 border border-[#10B981]/30 text-[var(--accent-text)] flex items-center justify-center mx-auto">
        {icon}
      </div>
      <div>
        <p className="font-display text-sm font-semibold text-[var(--text-primary)]">
          {title}
        </p>
        <p className="text-sm text-[var(--text-muted)] mt-1 max-w-md mx-auto leading-relaxed">
          {description}
        </p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
