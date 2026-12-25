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

function describeSecretIssue(
  name: string,
  value?: string,
): string {
  const trimmed = value?.trim();
  const state = !trimmed ? 'missing/empty' : 'blocked dev placeholder';
  const flags = [
    `DATABASE_URL=${Boolean(process.env.DATABASE_URL)}`,
    `JWT_SECRET=${Boolean(process.env.JWT_SECRET)}`,
    `ENCRYPTION_KEY=${Boolean(process.env.ENCRYPTION_KEY)}`,
    `REDIS_HOST=${Boolean(process.env.REDIS_HOST)}`,
    `REDIS_URL=${Boolean(process.env.REDIS_URL)}`,
  ].join(', ');
  return `FATAL: ${name} must be set to a strong non-default secret in production (${state}; present: ${flags}).`;
}

export function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(describeSecretIssue('JWT_SECRET', secret));
  }
  return secret || 'semay-super-secret-key-2026';
}

export function resolveEncryptionSecret(): string {
  const secret =
    process.env.ENCRYPTION_KEY?.trim() || process.env.JWT_SECRET?.trim();
  if (process.env.NODE_ENV === 'production' && isMissingOrInsecure(secret)) {
    throw new Error(describeSecretIssue('ENCRYPTION_KEY', secret));
  }
  return secret || 'semay-dev-encryption-key-change-in-prod';
}
