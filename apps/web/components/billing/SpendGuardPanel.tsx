"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, ShieldCheck } from "lucide-react";
import { api, getApiErrorMessage } from "../../lib/api";
import { formatFullDate } from "../../lib/format";

/** Contract with the billing API (slice C). */
export interface SpendGuardState {
  monthlyCapEtb: number | null;
  autoPause: boolean;
  spentEtb: number;
  periodStart: string;
  periodEnd: string;
  status: "ok" | "warning" | "exceeded";
}

export function SpendGuardPanel({ isOwner }: { isOwner: boolean }) {
  const [guard, setGuard] = useState<SpendGuardState | null>(null);
  const [capInput, setCapInput] = useState("");
  const [autoPause, setAutoPause] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const apply = useCallback((data: SpendGuardState) => {
    setGuard(data);
    setCapInput(data.monthlyCapEtb === null ? "" : String(data.monthlyCapEtb));
    setAutoPause(Boolean(data.autoPause));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await api.get<SpendGuardState>("/billing/spend-guard");
      apply(res.data);
    } catch (err) {
      // Honest degradation: never invent a cap/spend figure client-side.
      setGuard(null);
      setError(`${"Spend Guard could not be loaded from the API. Your cap was not changed."} (${getApiErrorMessage(err)})`);
    } finally {
      setLoading(false);
    }
    // t identity changes with language; load once per mount is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (monthlyCapEtb: number | null) => {
    setError("");
    setNotice("");
    setSaving(true);
    try {
      const res = await api.put<SpendGuardState>("/billing/spend-guard", {
        monthlyCapEtb,
        autoPause,
      });
      apply(res.data);
      setNotice("Spend Guard saved.");
    } catch (err) {
      setError(`${"Spend Guard could not be saved. Please try again."} (${getApiErrorMessage(err)})`);
    } finally {
      setSaving(false);
    }
  };

  const handleSave = () => {
    const trimmed = capInput.trim();
    if (trimmed === "") {
      setError(
        "Enter a cap in whole ETB, or use Remove cap to clear the current cap.",
      );
      return;
    }
    const value = Number(trimmed);
    if (!Number.isInteger(value) || value < 1 || value > 1_000_000) {
      setError(
        "Cap must be a whole number between 1 and 1,000,000 ETB.",
      );
      return;
    }
    if (guard && value <= guard.spentEtb) {
      if (
        !window.confirm(
          `This cap (${value.toLocaleString("en-US")} ETB) is at or below what you have already spent this period (${guard.spentEtb.toLocaleString("en-US")} ETB), so paid actions will be blocked immediately. Save anyway?`,
        )
      ) {
        return;
      }
    }
    void save(value);
  };

  const isDirty =
    guard !== null &&
    (capInput.trim() !==
      (guard.monthlyCapEtb === null ? "" : String(guard.monthlyCapEtb)) ||
      autoPause !== Boolean(guard.autoPause));

  const statusLabel =
    guard?.status === "exceeded"
      ? "Cap reached"
      : guard?.status === "warning"
        ? "Approaching cap"
        : "Within cap";
  const statusTone =
    guard?.status === "exceeded"
      ? "border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]"
      : guard?.status === "warning"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-400"
        : "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]";
  const pct =
    guard && guard.monthlyCapEtb !== null && guard.monthlyCapEtb > 0
      ? Math.min(100, Math.round((guard.spentEtb / guard.monthlyCapEtb) * 100))
      : null;

  return (
    <section
      aria-labelledby="spend-guard-title"
      className="rounded-md border border-[#10B981]/30 bg-[var(--bg-surface)] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 max-w-2xl">
          <h2
            id="spend-guard-title"
            className="font-display text-base font-semibold text-[var(--text-primary)] inline-flex items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-[#10B981]" />
            {"Birr Spend Guard"}
          </h2>
          <p className="text-xs text-[var(--text-muted)] leading-relaxed">{"Set a hard monthly cap in Birr. When spending reaches it, Semay can pause paid resources instead of letting the bill grow — no wallet drain, no surprise invoice."}</p>
        </div>
        {guard && (
          <span className={`px-2 py-0.5 rounded text-[12px] font-medium border ${statusTone}`}>
            {statusLabel}
          </span>
        )}
      </div>

      {loading ? (
        <p className="text-xs text-[var(--text-muted)] inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin" /> {"Loading Spend Guard..."}
        </p>
      ) : (
        <>
          {guard && (
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap gap-x-6 gap-y-1 text-[var(--text-muted)]">
                <span>
                  {"Spent this period"}:{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {guard.spentEtb.toLocaleString("en-US")} ETB
                  </span>
                  {guard.monthlyCapEtb !== null && (
                    <>
                      {" / "}
                      <span className="font-mono text-[var(--text-primary)]">
                        {guard.monthlyCapEtb.toLocaleString("en-US")} ETB
                      </span>
                    </>
                  )}
                </span>
                <span>
                  {"Current period"}:{" "}
                  <span className="font-mono text-[var(--text-primary)]">
                    {formatFullDate(guard.periodStart)} – {formatFullDate(guard.periodEnd)}
                  </span>
                </span>
                {guard.monthlyCapEtb === null && <span>{"No monthly cap set yet"}</span>}
              </div>
              {guard.monthlyCapEtb !== null && (
                <p className="text-[var(--text-muted)]">
                  {guard.status === "exceeded"
                    ? "Cap reached — new paid actions are blocked until the next period or a higher cap."
                    : `${Math.max(0, guard.monthlyCapEtb - guard.spentEtb).toLocaleString("en-US")} ${"ETB of headroom left this period"}${guard.status === "warning" ? " (80%+ of cap used)" : ""}.`}
                </p>
              )}
              {pct !== null && (
                <div
                  className="h-1.5 w-full rounded bg-[var(--border-hairline)] overflow-hidden"
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full ${guard.status === "exceeded" ? "bg-[#EF4444]" : guard.status === "warning" ? "bg-amber-400" : "bg-[#10B981]"}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-md border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#EF4444] flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {error}
              </span>
              <button type="button" onClick={() => void load()} className="underline cursor-pointer">
                {"Retry"}
              </button>
            </div>
          )}
          {notice && (
            <div className="rounded-md border border-[#10B981]/35 bg-[#10B981]/10 px-4 py-3 text-xs text-[#10B981]">
              {notice}
            </div>
          )}

          {!isOwner ? (
            <p className="text-xs text-[var(--text-muted)]">{"Only the workspace owner can change the Spend Guard."}</p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="space-y-1.5">
                <label htmlFor="spend-guard-cap" className="block text-xs font-medium text-[var(--text-primary)]">
                  {"Monthly cap (ETB)"}
                </label>
                <input
                  id="spend-guard-cap"
                  type="number"
                  min={1}
                  max={1000000}
                  step={1}
                  inputMode="numeric"
                  value={capInput}
                  onChange={(e) => setCapInput(e.target.value)}
                  placeholder={"No monthly cap set yet"}
                  className="h-9 w-44 px-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#10B981]"
                />
              </div>
              <label className="inline-flex min-h-10 items-center gap-2.5 text-xs text-[var(--text-muted)] cursor-pointer select-none pb-2">
                <input
                  type="checkbox"
                  checked={autoPause}
                  onChange={(e) => setAutoPause(e.target.checked)}
                  className="w-3.5 h-3.5 rounded-sm accent-[#10B981]"
                />
                <span>{"Auto-pause paid resources when the cap is reached"}</span>
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving || !isDirty}
                  onClick={handleSave}
                  className="h-9 px-4 rounded-md semay-btn-primary inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {saving ? "Saving..." : "Save Spend Guard"}
                </button>
                {guard?.monthlyCapEtb !== null && guard !== null && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      if (
                        window.confirm(
                          "Remove the Birr Spend Guard cap? Paid actions will no longer be blocked by a monthly ETB limit.",
                        )
                      ) {
                        void save(null);
                      }
                    }}
                    className="h-9 px-3 rounded-md semay-btn-secondary text-xs cursor-pointer disabled:opacity-50"
                  >
                    {"Remove cap"}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
