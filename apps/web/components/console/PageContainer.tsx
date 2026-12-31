"use client";

export function PageContainer({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 text-[var(--text-primary)] space-y-8">
      {children}
    </div>
  );
}
