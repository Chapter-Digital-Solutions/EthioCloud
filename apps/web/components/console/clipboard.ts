"use client";

/**
 * Copy text and report whether it actually landed on the clipboard.
 * Falls back to a temporary textarea + execCommand when the async
 * Clipboard API is unavailable (non-secure context, older browser,
 * permission denied). Never claims success it did not achieve.
 */
export async function copyTextWithFallback(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    throw new Error("Clipboard API unavailable");
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

export const COPY_FAILED_MESSAGE =
  "Copy failed — your browser blocked clipboard access. Select the text and copy it manually.";
