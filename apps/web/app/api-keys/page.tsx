"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function RedirectPage() {
  useEffect(() => {
    window.location.replace("/settings?tab=api-keys");
  }, []);

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-[var(--text-muted)]">Taking you to API keys in Settings — keys let other tools use your Semay account.</p>
      <Link
        href="/settings?tab=api-keys"
        className="inline-flex h-10 items-center rounded-md semay-btn-primary px-4 text-xs font-semibold"
      >
        Go to API keys
      </Link>
    </div>
  );
}
