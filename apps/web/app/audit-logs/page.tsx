"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function RedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=audit-logs");
  }, []);

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-[var(--text-muted)]">Taking you to the activity log in Settings — it shows who did what in your workspace.</p>
      <Link
        href="/settings?tab=audit-logs"
        className="inline-flex h-10 items-center rounded-md semay-btn-primary px-4 text-xs font-semibold"
      >
        Go to activity log
      </Link>
    </div>
  );
}
