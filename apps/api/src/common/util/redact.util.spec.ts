import { redactSecrets } from './redact.util';

describe('redactSecrets', () => {
  it('redacts secrets in structured values', () => {
    expect(redactSecrets({ token: 'ghp_1234567890abcdef' })).toContain("'***'");
  });

  it('handles circular values', () => {
    const value: { self?: unknown } = {};
    value.self = value;

    expect(redactSecrets(value)).toContain('[Circular');
  });
});

describe('redactSecrets additional formats', () => {
  it('redacts JWTs, AWS keys, password assignments and PEM blocks', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart';
    expect(redactSecrets(`auth ${jwt}`)).not.toContain(jwt);
    expect(redactSecrets('key AKIAIOSFODNN7EXAMPLE end')).not.toContain('AKIA');
    expect(redactSecrets('password=hunter2secret')).toBe('password=***');
    expect(
      redactSecrets('-----BEGIN PRIVATE KEY-----\nabc123\n-----END PRIVATE KEY-----'),
    ).toBe('***');
    expect(redactSecrets('postgres://user:s3cret@db:5432/app')).toBe(
      'postgres://***@db:5432/app',
    );
  });
});
