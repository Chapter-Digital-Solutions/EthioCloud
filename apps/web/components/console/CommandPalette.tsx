"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CornerDownLeft, Search } from "lucide-react";

export interface CommandItem {
  id: string;
  label: string;
  hint: string;
  keywords?: string;
  run: () => void;
}

/**
 * Real command palette: filters the supplied routes/actions, full keyboard
 * navigation (↑/↓/Enter/Esc), overlay click to dismiss, focus returns to the
 * element that opened it. Rendered by ConsoleShell; opened via ⌘K / Ctrl+K
 * or the top-bar search button.
 */
export function CommandPalette({
  items,
  onClose,
}: {
  items: CommandItem[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<Element | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) =>
      `${item.label} ${item.hint} ${item.keywords ?? ""}`
        .toLowerCase()
        .includes(q),
    );
  }, [items, query]);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement;
    inputRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (restoreFocusRef.current instanceof HTMLElement) {
        restoreFocusRef.current.focus();
      }
    };
  }, []);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-cmd-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(filtered[active]);
    }
  };

  // Keep Tab inside the dialog (input + result buttons).
  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const focusables = (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(
      'input, button:not([disabled])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onKeyDown={onDialogKeyDown}
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-lg overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] px-4">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Jump to a page or action…"
            aria-label="Search pages and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="semay-cmd-list"
            aria-activedescendant={
              filtered[active] ? `semay-cmd-${filtered[active].id}` : undefined
            }
            className="h-12 w-full min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
          <kbd className="shrink-0 rounded border border-[var(--border-hairline)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
            esc
          </kbd>
        </div>

        <div
          ref={listRef}
          id="semay-cmd-list"
          role="listbox"
          aria-label="Results"
          className="semay-scroll max-h-[50vh] overflow-y-auto p-1.5"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-[var(--text-muted)]">
              Nothing matches “{query}”.
            </p>
          ) : (
            filtered.map((item, i) => (
              <button
                key={item.id}
                id={`semay-cmd-${item.id}`}
                data-cmd-index={i}
                type="button"
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => choose(item)}
                className={`flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-left text-sm transition-colors ${
                  i === active
                    ? "bg-[#10B981]/10 text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                <span className="shrink-0 font-mono text-xs text-[var(--text-muted)]">
                  {item.hint}
                </span>
                {i === active && (
                  <CornerDownLeft
                    className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                    aria-hidden="true"
                  />
                )}
              </button>
            ))
          )}
        </div>

        <div className="flex items-center gap-4 border-t border-[var(--border-hairline)] px-4 py-2 font-mono text-[11px] text-[var(--text-muted)]">
          <span>↑↓ navigate</span>
          <span>↵ open</span>
          <span className="ml-auto hidden sm:inline">Semay console</span>
        </div>
      </div>
    </div>
  );
}
