"use client";

import { usePathname } from "next/navigation";
import { Navbar } from "./Navbar";

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isDashboard = pathname?.startsWith("/dashboard");

  if (isDashboard) {
    return (
      <main className="flex-1 flex flex-col min-h-screen bg-[#070c18] text-slate-100">
        {children}
      </main>
    );
  }

  return (
    <>
      <Navbar />
      <main className="flex-1 flex flex-col mt-16 relative">
        {children}
      </main>
    </>
  );
}
