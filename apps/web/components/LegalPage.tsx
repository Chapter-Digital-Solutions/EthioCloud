import Link from "next/link";
import type { ReactNode } from "react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "../lib/site";

export function LegalPage({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-20 space-y-10">
        <header className="space-y-4">
          <p className="font-mono text-[12px] uppercase tracking-[0.2em] semay-accent-text">
            ሰማይ · Semay · Legal
          </p>
          <h1 className="font-display text-4xl font-bold tracking-tight">{title}</h1>
          <p className="text-[var(--text-muted)] leading-relaxed">{intro}</p>
          <p className="font-mono text-xs text-[var(--text-muted)]">
            Effective 31 December 2026 · Questions:{" "}
            <a href={SUPPORT_MAILTO} className="underline underline-offset-4 semay-focusable">
              {SUPPORT_EMAIL}
            </a>{" "}
            or the <Link href="/contact" className="underline underline-offset-4">contact form</Link>
          </p>
        </header>
        <div className="space-y-8 [&_h2]:font-display [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:mb-2 [&_p]:text-sm [&_p]:text-[var(--text-muted)] [&_p]:leading-relaxed [&_li]:text-sm [&_li]:text-[var(--text-muted)] [&_li]:leading-relaxed [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1.5">
          {children}
        </div>
        <footer className="border-t border-[var(--border-hairline)] pt-6 flex flex-wrap gap-4 text-xs font-mono text-[var(--text-muted)]">
          <Link href="/privacy" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Privacy Policy</Link>
          <Link href="/terms" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Terms of Service</Link>
          <Link href="/about" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">About Semay</Link>
          <Link href="/contact" className="inline-flex min-h-10 items-center hover:text-[var(--text-primary)] semay-focusable">Contact</Link>
        </footer>
      </article>
    </div>
  );
}
