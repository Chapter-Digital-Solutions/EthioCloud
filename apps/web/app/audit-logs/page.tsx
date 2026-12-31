"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function RedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=audit-logs");
  }, []);

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-[var(--text-muted)]">Opening Audit logs in Settings…</p>
      <Link
        href="/settings?tab=audit-logs"
        className="inline-flex h-10 items-center rounded-md semay-btn-primary px-4 text-xs font-semibold"
      >
        Go to Audit logs
      </Link>
    </div>
  );
}
