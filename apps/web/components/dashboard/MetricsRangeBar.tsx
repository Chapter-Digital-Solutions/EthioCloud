"use client";

import { useState } from "react";

export type MetricsRangePreset = "today" | "yesterday" | "7d" | "30d";
export type MetricsWindow =
  | { kind: "preset"; range: MetricsRangePreset }
  | { kind: "custom"; from: string; to: string };

export const RANGE_OPTIONS: { key: MetricsRangePreset; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "7d", label: "7d" },
  { key: "30d", label: "30d" },
];

const MAX_CUSTOM_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

function toLocalDateInput(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** API query string for a window: preset `range=...` or explicit ISO `from`/`to`. */
export function metricsWindowQuery(w: MetricsWindow): string {
  if (w.kind === "preset") return `range=${w.range}`;
  return `from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}`;
}

/** Short human label shown next to the section titles. */
export function metricsWindowLabel(w: MetricsWindow): string {
  if (w.kind === "preset") {
    const opt = RANGE_OPTIONS.find((r) => r.key === w.range);
    return opt ? opt.label : w.range;
  }
  const start = new Date(w.from);
  const end = new Date(w.to);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return `${fmt(start)} – ${fmt(end)}`;
}

/**
 * Turn the two date inputs (local calendar dates) into an explicit UTC window.
 * Returns an error string instead when the range is reversed or longer than 90 days.
 */
export function buildCustomWindow(
  startInput: string,
  endInput: string,
): MetricsWindow | { error: string } {
  if (!startInput || !endInput) {
    return { error: "Pick a start date and an end date." };
  }
  const start = new Date(`${startInput}T00:00:00`);
  const end = new Date(`${endInput}T23:59:59.999`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { error: "Use valid dates." };
  }
  if (end < start) {
    return { error: "End date must be on or after the start date." };
  }
  const days = Math.ceil((end.getTime() - start.getTime()) / DAY_MS);
  if (days > MAX_CUSTOM_DAYS) {
    return { error: `Custom range cannot be longer than ${MAX_CUSTOM_DAYS} days.` };
  }
  return { kind: "custom", from: start.toISOString(), to: end.toISOString() };
}

interface Props {
  value: MetricsWindow;
  onChange: (next: MetricsWindow) => void;
  busy?: boolean;
}

export function MetricsRangeBar({ value, onChange, busy = false }: Props) {
  const today = toLocalDateInput(new Date());
  const defaultStart = toLocalDateInput(new Date(Date.now() - 13 * DAY_MS));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [startInput, setStartInput] = useState(
    value.kind === "custom"
      ? toLocalDateInput(new Date(value.from))
      : defaultStart,
  );
  const [endInput, setEndInput] = useState(
    value.kind === "custom" ? toLocalDateInput(new Date(value.to)) : today,
  );
  const [error, setError] = useState("");

  const openPicker = () => {
    if (value.kind === "custom") {
      setStartInput(toLocalDateInput(new Date(value.from)));
      setEndInput(toLocalDateInput(new Date(value.to)));
    } else {
      setStartInput(defaultStart);
      setEndInput(today);
    }
    setError("");
    setPickerOpen((open) => !open);
  };

  const applyCustom = () => {
    const res = buildCustomWindow(startInput, endInput);
    if ("error" in res) {
      setError(res.error);
      return;
    }
    setError("");
    setPickerOpen(false);
    onChange(res);
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-0 flex-wrap justify-end">
        {RANGE_OPTIONS.map(({ key, label }) => {
          const active = value.kind === "preset" && value.range === key;
          return (
            <button
              key={key}
              type="button"
              disabled={busy}
              onClick={() => {
                setPickerOpen(false);
                setError("");
                onChange({ kind: "preset", range: key });
              }}
              aria-pressed={active}
              className={[
                "px-3 py-2 min-h-10 font-mono text-xs transition-colors cursor-pointer disabled:opacity-50",
                "border-b-2",
                active
                  ? "border-[#10B981] text-[var(--text-primary)] font-semibold"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
              ].join(" ")}
            >
              {label}
            </button>
          );
        })}
        <button
          type="button"
          disabled={busy}
          onClick={openPicker}
          aria-expanded={pickerOpen}
          aria-pressed={value.kind === "custom"}
          className={[
            "inline-flex items-center gap-1 px-3 py-2 min-h-10 font-mono text-xs transition-colors cursor-pointer disabled:opacity-50",
            "border-b-2",
            value.kind === "custom" || pickerOpen
              ? "border-[#10B981] text-[var(--text-primary)] font-semibold"
              : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]",
          ].join(" ")}
        >
          Custom
        </button>
      </div>

      {pickerOpen && (
        <form
          className="flex flex-wrap items-center justify-end gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            applyCustom();
          }}
        >
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
            From
            <input
              type="date"
              value={startInput}
              max={today}
              onChange={(e) => setStartInput(e.target.value)}
              className="min-h-10 rounded border border-[var(--border-hairline)] bg-transparent px-2 font-mono text-xs text-[var(--text-primary)]"
            />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
            To
            <input
              type="date"
              value={endInput}
              max={today}
              onChange={(e) => setEndInput(e.target.value)}
              className="min-h-10 rounded border border-[var(--border-hairline)] bg-transparent px-2 font-mono text-xs text-[var(--text-primary)]"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="min-h-10 px-3 rounded-md semay-btn-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            Apply
          </button>
          <span className="text-xs text-[var(--text-muted)]">
            Max {MAX_CUSTOM_DAYS} days
          </span>
          {error && (
            <span role="alert" className="w-full text-right text-xs text-[#EF4444]">
              {error}
            </span>
          )}
        </form>
      )}
    </div>
  );
}
