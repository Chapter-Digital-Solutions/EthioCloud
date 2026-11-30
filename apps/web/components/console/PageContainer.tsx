"use client";

export function PageContainer({ children }: { children: React.ReactNode }) {
  return (
    <div className="max-w-7xl w-full mx-auto pt-5 pb-14 px-6 lg:px-8 text-[var(--text-primary)] space-y-6">
      {children}
    </div>
  );
}
