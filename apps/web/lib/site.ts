/**
 * Single source of truth for public site contact details.
 * Support is a real monitored inbox (chosen by the owner, 2026-12-31);
 * do not invent a vanity address that nobody reads.
 */
export const SUPPORT_EMAIL = "atoradepuda694@gmail.com";

export const SUPPORT_MAILTO = `mailto:${SUPPORT_EMAIL}`;

export function supportMailto(subject?: string): string {
  return subject
    ? `${SUPPORT_MAILTO}?subject=${encodeURIComponent(subject)}`
    : SUPPORT_MAILTO;
}
