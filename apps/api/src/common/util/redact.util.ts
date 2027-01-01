import { inspect } from 'node:util';

/**
 * Removes secrets from text before it is logged, shown or stored.
 *
 * Three patterns are replaced:
 * - user name and password in a URL: postgres://user:pass@host -> postgres://***@host
 * - GitHub tokens: ghp_... and github_pat_...
 * - auth headers: "Authorization: Bearer <value>" -> "Authorization: Bearer ***"
 *
 * Anything that is not a string is turned into a string first.
 */
const URL_CREDENTIALS =
  /([a-z][a-z0-9+.-]*:\/\/)(?:[^/\s:@]+)?(?::[^/\s@]*)?@/gi;
const GITHUB_PAT =
  /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const AUTH_HEADER = /(authorization:\s*(?:basic|bearer)\s+)[^\s"']+/gi;

export function redactSecrets(
  input: unknown,
  extraSecrets?: readonly string[],
): string {
  if (input === null || input === undefined) return '';

  let output = typeof input === 'string' ? input : inspect(input);

  output = output.replace(URL_CREDENTIALS, '$1***@');
  output = output.replace(GITHUB_PAT, '***');
  output = output.replace(AUTH_HEADER, '$1***');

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
