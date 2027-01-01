import * as crypto from 'crypto';
import * as net from 'net';
import { assertPublicHttpUrl, isPrivateIp } from '../common/config/url-safety';

/**
 * Pure helpers for the per-project log drain webhook.
 *
 * A drain is a user-supplied outbound URL that receives runtime log lines,
 * so it gets the strictest treatment in this slice:
 *  - https only (log lines must not travel in clear text),
 *  - no credentials / localhost / private IP literals (shared SSRF guard),
 *  - DNS answers checked for private addresses before dispatch, so a
 *    public hostname cannot simply resolve into the LAN (a TOCTOU window
 *    between lookup and connect remains; full protection needs an egress
 *    proxy, which Semay does not have yet),
 *  - every delivery is HMAC-SHA256 signed so the receiver can verify it
 *    really came from Semay and was not replayed verbatim from elsewhere.
 */

export type HostLookup = (hostname: string) => Promise<string[]>;

export function assertLogDrainUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = assertPublicHttpUrl(raw, 'Log drain URL');
  } catch (err: any) {
    throw new Error(err?.message || 'Log drain URL is not valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(
      'Log drain URL must use https so log lines are not sent in clear text.',
    );
  }
  return parsed;
}

/** Reject hostnames whose DNS answers include any private/reserved IP. */
export async function assertLogDrainHostResolvesPublic(
  url: URL,
  lookup: HostLookup,
): Promise<void> {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Log drain URL must not point to a private IP address.');
    }
    return;
  }
  let addresses: string[];
  try {
    addresses = await lookup(host);
  } catch {
    throw new Error(`Log drain host '${host}' could not be resolved.`);
  }
  if (!addresses || addresses.length === 0) {
    throw new Error(`Log drain host '${host}' could not be resolved.`);
  }
  for (const address of addresses) {
    if (isPrivateIp(address)) {
      throw new Error(
        'Log drain URL resolves to a private IP address and was rejected.',
      );
    }
  }
}

export function signLogDrainPayload(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const digest = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `sha256=${digest}`;
}

export function verifyLogDrainSignature(
  secret: string,
  timestamp: string,
  body: string,
  signature: string,
): boolean {
  const expected = signLogDrainPayload(secret, timestamp, body);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Display form of a drain URL: origin + path, never the query string. */
export function maskLogDrainUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    const path =
      parsed.pathname.length > 60
        ? `${parsed.pathname.slice(0, 57)}…`
        : parsed.pathname;
    return `${parsed.origin}${path}${parsed.search ? '?…' : ''}`;
  } catch {
    return '(invalid URL)';
  }
}

export function generateLogDrainSecret(): string {
  return `ldsec_${crypto.randomBytes(24).toString('hex')}`;
}
