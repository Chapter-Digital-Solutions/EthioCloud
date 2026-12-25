"use client";

import { useRef } from "react";

export function OAuthButtons({
  onOAuth,
  dividerLabel = "OR CONTINUE WITH EMAIL",
}: {
  onOAuth: (provider: "google" | "github") => void;
  dividerLabel?: string;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onOAuth("github")}
          className="h-10 px-4 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-2.5 text-xs font-medium cursor-pointer"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
          </svg>
          <span>Continue with GitHub</span>
        </button>

        <button
          type="button"
          onClick={() => onOAuth("google")}
          className="h-10 px-4 rounded-md semay-btn-secondary inline-flex items-center justify-center gap-2.5 text-xs font-medium cursor-pointer"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
            />
          </svg>
          <span>Continue with Google</span>
        </button>
      </div>

      <div className="relative flex items-center">
        <div className="flex-1 border-t border-[var(--border-hairline)]" />
        <span className="px-3 font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--text-muted)]">
          {dividerLabel}
        </span>
        <div className="flex-1 border-t border-[var(--border-hairline)]" />
      </div>
    </div>
  );
}

export function PasswordChecklist({ password }: { password: string }) {
  const rules = [
    { label: "[8+ CHAR]", ok: password.length >= 8 },
    { label: "[UPPERCASE]", ok: /[A-Z]/.test(password) },
    { label: "[LOWERCASE]", ok: /[a-z]/.test(password) },
    { label: "[NUMBER]", ok: /\d/.test(password) },
    { label: "[SYMBOL]", ok: /[^A-Za-z0-9]/.test(password) },
  ];

  return (
    <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5 pt-2 font-mono text-[10px]">
      {rules.map((r) => (
        <span
          key={r.label}
          className={`px-1.5 py-1 rounded-sm border text-center transition-all ${
            r.ok
              ? "border-[#10B981]/60 bg-[#10B981]/15 text-[#10B981] font-semibold"
              : "border-[var(--border-hairline)] text-[var(--text-muted)]/70"
          }`}
        >
          {r.label}
        </span>
      ))}
    </div>
  );
}

export function OtpCodeInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const inputsRef = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: 6 }, (_, i) => value[i] || "");

  const handleChange = (idx: number, raw: string) => {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      const next = digits.map((d, i) => (i === idx ? "" : d)).join("");
      onChange(next);
      return;
    }
    const arr = [...digits];
    arr[idx] = clean.slice(-1);
    onChange(arr.join(""));
    if (idx < 5) inputsRef.current[idx + 1]?.focus();
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !digits[idx] && idx > 0) {
      inputsRef.current[idx - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (pasted) {
      e.preventDefault();
      onChange(pasted);
      const focusIdx = Math.min(5, pasted.length - 1);
      inputsRef.current[focusIdx]?.focus();
    }
  };

  return (
    <div className="grid grid-cols-6 gap-2.5">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            inputsRef.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          maxLength={1}
          value={digit}
          onChange={(e) => handleChange(idx, e.target.value)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
          onPaste={handlePaste}
          aria-label={`OTP digit ${idx + 1}`}
          className="h-12 w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center font-mono text-lg font-bold text-[var(--text-primary)] focus:outline-none focus:border-[#10B981] transition-colors"
        />
      ))}
    </div>
  );
}
