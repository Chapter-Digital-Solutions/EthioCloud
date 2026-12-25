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
    <div className="py-12 px-6 text-center space-y-3">
      <div className="w-10 h-10 rounded-md bg-[#0EA5E9]/10 border border-[#0EA5E9]/25 text-[#0EA5E9] flex items-center justify-center mx-auto">
        {icon}
      </div>
      <div>
        <p className="font-display text-sm font-semibold text-[var(--text-primary)]">
          {title}
        </p>
        <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md mx-auto">
          {description}
        </p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
