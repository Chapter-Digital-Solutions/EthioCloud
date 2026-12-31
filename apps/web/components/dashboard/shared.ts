/**
 * Shared honesty helpers for core console pages (Slice B).
 * Everything here derives labels from API-returned status values only —
 * never invents URLs, versions, or "live" states.
 */

/** Honest label for a custom domain's sslStatus as reported by the API. */
export function sslStatusLabel(sslStatus?: string | null, verified?: boolean): string {
  switch ((sslStatus || "").toUpperCase()) {
    case "SECURED":
      return "TLS secured";
    case "LOCAL_INTERNAL":
      return "Local internal TLS";
    case "PROVISIONING":
      return "TLS provisioning";
    case "PENDING_PROXY":
      return "Verified · route not synced";
    case "PENDING_DNS":
      return "Ownership verified · traffic DNS missing";
    case "FAILED":
      return "TLS provisioning failed";
    case "PENDING":
      return verified ? "TLS pending" : "DNS pending";
    default:
      return verified ? "Verified" : "DNS pending";
  }
}

export function sslStatusTone(sslStatus?: string | null): "ok" | "warn" | "muted" {
  const s = (sslStatus || "").toUpperCase();
  if (s === "SECURED") return "ok";
  if (s === "LOCAL_INTERNAL" || s === "PROVISIONING" || s === "PENDING_PROXY" || s === "PENDING_DNS" || s === "FAILED") return "warn";
  return "muted";
}

export const SSL_TONE_CLASSES: Record<"ok" | "warn" | "muted", string> = {
  ok: "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]",
  warn: "border-amber-500/35 bg-amber-500/10 text-amber-400",
  muted: "border-[var(--border-hairline)] text-[var(--text-muted)]",
};

/** Project-name rule enforced by the API (name becomes the subdomain). */
export const PROJECT_NAME_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function slugifyProjectName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** Hostname validation for custom domains (allows .localhost/.local dev names). */
export function isValidHostname(raw: string): boolean {
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host.length > 253 || host.includes("://") || host.includes("/") || host.includes(":")) {
    return false;
  }
  const labels = host.split(".");
  if (labels.length < 2) return false;
  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

const SECOND_LEVEL_SUFFIXES = new Set([
  "co.et", "com.et", "org.et", "net.et", "gov.et", "edu.et", "mil.et",
  "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "net.au", "org.au",
  "co.nz", "com.br", "com.cn", "com.tw", "co.jp", "co.kr", "co.in",
  "com.mx", "co.za", "com.ng", "co.ke", "com.gh", "com.eg", "co.tz",
]);

/** Apex (registrable root) detection, incl. example.co.et style roots. */
export function isApexDomain(host: string): boolean {
  const labels = host.trim().toLowerCase().replace(/\.$/, "").split(".").filter(Boolean);
  if (labels.length === 2) return true;
  if (labels.length === 3) return SECOND_LEVEL_SUFFIXES.has(labels.slice(1).join("."));
  return false;
}

/** Validate one IP or CIDR entry (v4 or v6, loose but catches garbage). */
export function isValidIpOrCidr(raw: string): boolean {
  const value = raw.trim();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(value);
  if (v4) {
    const octetsOk = v4.slice(1, 5).every((o) => Number(o) <= 255);
    // /0 blocks every visitor; the API rejects it, so reject here too.
    const prefixOk = v4[5] === undefined || (Number(v4[5]) >= 1 && Number(v4[5]) <= 32);
    return octetsOk && prefixOk;
  }
  // IPv6 (with optional prefix) — must contain a colon and only hex/colons.
  const v6 = /^[0-9a-fA-F:]+(?:\/(\d{1,3}))?$/.exec(value);
  if (!v6 || !value.includes(":")) return false;
  return v6[1] === undefined || (Number(v6[1]) >= 1 && Number(v6[1]) <= 128);
}

/** True when an API error looks like plan quota / Spend Guard / payment gating. */
export function isQuotaOrSpendError(err: unknown): boolean {
  const e = err as { response?: { status?: number; data?: { message?: string | string[] } } };
  const status = e?.response?.status;
  if (status === 402) return true;
  const msg = Array.isArray(e?.response?.data?.message)
    ? e.response.data.message.join(" ")
    : e?.response?.data?.message || "";
  return /quota|spend guard|spend cap|plan limit|upgrade your plan|birr/i.test(msg);
}

/** Download text content as a file (logs export). */
export function downloadTextFile(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Mask the password segment of a real connection URI without inventing parts. */
export function maskConnectionUri(uri: string): string {
  try {
    const parsed = new URL(uri);
    if (parsed.password) parsed.password = "••••••••";
    return parsed.toString();
  } catch {
    return uri.replace(/\/\/([^:@/]+):[^@/]*@/, "//$1:••••••••@");
  }
}
