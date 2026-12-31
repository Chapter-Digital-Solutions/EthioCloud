/**
 * Abuse heuristics. Honest limits: pattern matching only — it flags for
 * human review and blocks only unambiguous crypto-miner payloads. It cannot
 * prove intent; admins review the queue.
 */
export const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com',
  'throwawaymail.com', 'yopmail.com', 'sharklasers.com', 'getnada.com',
  'temp-mail.org', 'fakeinbox.com', 'maildrop.cc', 'dispostable.com',
  'mintemail.com', 'mohmal.com', 'emailondeck.com', 'tempr.email',
]);

export function isDisposableEmail(email: string): boolean {
  const domain = String(email || '').trim().toLowerCase().split('@')[1] || '';
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

const MINER_PATTERNS: RegExp[] = [
  /\bxmrig\b/i, /\bcpuminer\b/i, /\bminerd\b/i, /\bethminer\b/i,
  /\bt-rex\b.*\bminer\b/i, /\bnicehash\b/i, /\bstratum\+tcp:\/\//i,
  /\bpool\.minexmr\b/i, /\brandomx\b/i, /\bcryptonight\b/i,
];

const BRAND_KEYWORDS = [
  'telebirr', 'chapa', 'cbe-birr', 'commercial-bank', 'paypal', 'binance',
  'coinbase', 'netflix', 'facebook', 'instagram', 'whatsapp', 'telegram',
  'google', 'microsoft', 'apple-id', 'amazon', 'bank-login', 'verify-account',
];

export interface AbuseSignal {
  kind: 'MINER_PATTERN' | 'BRAND_IMPERSONATION';
  severity: 'HIGH' | 'MEDIUM';
  detail: string;
  block: boolean;
}

export function scanDeployAbuse(input: {
  projectName?: string | null;
  displayName?: string | null;
  repoUrl?: string | null;
  image?: string | null;
  startCommand?: string | null;
  buildCommand?: string | null;
  domain?: string | null;
}): AbuseSignal[] {
  const signals: AbuseSignal[] = [];
  const payload = [input.image, input.startCommand, input.buildCommand, input.repoUrl]
    .filter(Boolean).join(' ');
  for (const pattern of MINER_PATTERNS) {
    if (pattern.test(payload)) {
      signals.push({
        kind: 'MINER_PATTERN', severity: 'HIGH', block: true,
        detail: `Deploy payload matches crypto-miner pattern ${pattern.source}.`,
      });
      break;
    }
  }
  const names = [input.projectName, input.displayName, input.domain]
    .filter(Boolean).join(' ').toLowerCase();
  const brand = BRAND_KEYWORDS.find((k) => names.includes(k));
  if (brand) {
    signals.push({
      kind: 'BRAND_IMPERSONATION', severity: 'MEDIUM', block: false,
      detail: `Project/domain name contains brand keyword "${brand}"; flagged for human review (not blocked).`,
    });
  }
  return signals;
}

export function sanitizeForErrorLog(value: unknown, max = 2000): string {
  let text = String((value as any)?.stack || (value as any)?.message || value || '');
  text = text
    .replace(/(authorization|api[_-]?key|password|secret|token|cookie)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer [redacted]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted-key]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]');
  return text.slice(0, max);
}
