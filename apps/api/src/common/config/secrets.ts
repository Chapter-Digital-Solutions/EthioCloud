const INSECURE_PLACEHOLDERS = new Set([
  'semay-super-secret-key-2026',
  'semay-dev-encryption-key-change-in-prod',
  'your-super-secret-jwt-key-change-this-in-production',
  'changeme',
  'secret',
]);

function isMissingOrInsecure(value?: string): boolean {
  const trimmed = value?.trim();
  return !trimmed || INSECURE_PLACEHOLDERS.has(trimmed);
}

export function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(
      'FATAL: JWT_SECRET must be set to a strong non-default secret in production.',
    );
  }
  return secret || 'semay-super-secret-key-2026';
}

export function resolveEncryptionSecret(): string {
  const secret =
    process.env.ENCRYPTION_KEY?.trim() || process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(
      'FATAL: ENCRYPTION_KEY (or a strong JWT_SECRET) must be set in production.',
    );
  }
  return secret || 'semay-dev-encryption-key-change-in-prod';
}
