/**
 * Client-side secret masking for log lines shown in the console.
 * Defence in depth only: the API should redact before sending (the log
 * drain path already does server-side). This keeps a secret an app
 * printed to stdout from sitting readable on a shared screen / in a
 * screenshot. It is pattern-based, not a guarantee.
 */
const PATTERNS: Array<[RegExp, string]> = [
  // Authorization headers and bearer tokens
  [/(authorization\s*[:=]\s*)(?:bearer|basic|token)?\s*\S+/gi, "$1***"],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer ***"],
  // KEY=value style assignments for secret-looking keys
  [
    /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY)[A-Z0-9_]*\s*[:=]\s*)\S+/gi,
    "$1***",
  ],
  // Connection strings with embedded credentials
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)[^@\s]+@/gi, "$1***@"],
  // JWTs
  [
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    "***jwt***",
  ],
  // AWS access key ids
  [/\bAKIA[0-9A-Z]{16}\b/g, "***aws-key***"],
  // Query-string secrets
  [
    /([?&](?:token|secret|password|api[_-]?key|access_token)=)[^&\s]+/gi,
    "$1***",
  ],
];

export function maskLogLine(line: string): string {
  let out = line;
  for (const [pattern, replacement] of PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

export function maskLogLines(lines: string[]): string[] {
  return lines.map(maskLogLine);
}

/** Display form of a path that may carry secrets in its query string. */
export function maskPathQuery(path: string): string {
  const [base, query] = path.split("?", 2);
  if (!query) return path;
  const masked = query
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      return eq === -1 ? pair : `${pair.slice(0, eq)}=***`;
    })
    .join("&");
  return `${base}?${masked}`;
}
