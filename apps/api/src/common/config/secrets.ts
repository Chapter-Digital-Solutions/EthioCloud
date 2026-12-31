const INSECURE_PLACEHOLDERS = new Set([
  'semay-super-secret-key-2026',
  'semay-dev-encryption-key-change-in-prod',
  'your-super-secret-jwt-key-change-this-in-production',
  'changeme',
  'secret',
]);

/** Minimum length for a production secret (128+ bits even for low-entropy alphabets). */
export const MIN_PRODUCTION_SECRET_LENGTH = 32;

function isMissingOrInsecure(value?: string): boolean {
  const trimmed = value?.trim();
  return (
    !trimmed ||
    INSECURE_PLACEHOLDERS.has(trimmed) ||
    trimmed.length < MIN_PRODUCTION_SECRET_LENGTH
  );
}

function describeSecretIssue(name: string, value?: string): string {
  const trimmed = value?.trim();
  const state = !trimmed
    ? 'missing/empty'
    : INSECURE_PLACEHOLDERS.has(trimmed)
      ? 'blocked dev placeholder'
      : `too short (${trimmed.length} chars, need >= ${MIN_PRODUCTION_SECRET_LENGTH})`;
  const flags = [
    `DATABASE_URL=${Boolean(process.env.DATABASE_URL)}`,
    `JWT_SECRET=${Boolean(process.env.JWT_SECRET)}`,
    `ENCRYPTION_KEY=${Boolean(process.env.ENCRYPTION_KEY)}`,
    `REDIS_HOST=${Boolean(process.env.REDIS_HOST)}`,
    `REDIS_URL=${Boolean(process.env.REDIS_URL)}`,
  ].join(', ');
  return `FATAL: ${name} must be set to a strong non-default secret in production (${state}; present: ${flags}). Generate one with: openssl rand -hex 32`;
}

export function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(describeSecretIssue('JWT_SECRET', secret));
  }
  return secret || 'semay-super-secret-key-2026';
}

export function resolveEncryptionSecret(): string {
  const dedicated = process.env.ENCRYPTION_KEY?.trim();
  const secret = dedicated || process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(describeSecretIssue('ENCRYPTION_KEY', secret));
  }
  // NOTE: falling back to JWT_SECRET conflates token-signing and data-encryption
  // keys. It is kept only so existing deployments do not lose access to already
  // encrypted secrets; set a distinct ENCRYPTION_KEY (>=32 chars) in production
  // for new installs. Rotating an existing install to a new key requires
  // re-encrypting stored secrets first.
  return secret || 'semay-dev-encryption-key-change-in-prod';
}
