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

export function redactSecrets(input: unknown): string {
  if (input === null || input === undefined) return '';

  let output = typeof input === 'string' ? input : inspect(input);

  output = output.replace(URL_CREDENTIALS, '$1***@');
  output = output.replace(GITHUB_PAT, '***');
  output = output.replace(AUTH_HEADER, '$1***');

  return output;
}
