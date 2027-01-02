import { inspect } from 'node:util';

/**
 * Removes secrets from text before it is logged, shown or stored.
 * Covers URL credentials, known token formats (GitHub, JWT, AWS, Slack,
 * generic sk- keys), auth headers, PEM private keys, and
 * `password=...` / `"apiKey": "..."` style assignments.
 * Anything that is not a string is turned into a string first.
 */
const URL_CREDENTIALS =
  /([a-z][a-z0-9+.-]*:\/\/)(?:[^/\s:@]+)?(?::[^/\s@]*)?@/gi;
const GITHUB_PAT =
  /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const AUTH_HEADER = /(authorization:\s*(?:basic|bearer)\s+)[^\s"']+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const AWS_ACCESS_KEY = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const SLACK_TOKEN = /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g;
const GENERIC_SK = /\bsk-[A-Za-z0-9_-]{16,}\b/g;
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
const SECRET_ASSIGNMENT =
  /\b(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth)\b(\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}"']+)/gi;

export function redactSecrets(
  input: unknown,
  extraSecrets?: readonly string[],
): string {
  if (input === null || input === undefined) return '';

  let output = typeof input === 'string' ? input : inspect(input);

  output = output.replace(PRIVATE_KEY_BLOCK, '***');
  output = output.replace(URL_CREDENTIALS, '$1***@');
  output = output.replace(GITHUB_PAT, '***');
  output = output.replace(AUTH_HEADER, '$1***');
  output = output.replace(JWT, '***');
  output = output.replace(AWS_ACCESS_KEY, '***');
  output = output.replace(SLACK_TOKEN, '***');
  output = output.replace(GENERIC_SK, '***');
  output = output.replace(
    SECRET_ASSIGNMENT,
    (_m, key, sep, value) =>
      `${key}${sep}${value.startsWith('"') ? '"***"' : value.startsWith("'") ? "'***'" : '***'}`,
  );

  if (Array.isArray(extraSecrets) && extraSecrets.length > 0) {
    const candidates = new Set<string>();
    for (const raw of extraSecrets) {
      if (typeof raw !== 'string') continue;
      const val = raw.trim();
      if (val.length < 4) continue;
      candidates.add(val);
      try {
        const encoded = encodeURIComponent(val);
        if (encoded && encoded !== val && encoded.length >= 4) {
          candidates.add(encoded);
        }
      } catch {
        // Ignore malformed surrogate sequences
      }
    }

    const sorted = Array.from(candidates).sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      if (output.includes(secret)) {
        output = output.split(secret).join('***');
      }
    }
  }

  return output;
}
