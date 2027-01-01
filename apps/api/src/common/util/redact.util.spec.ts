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

  it('scrubs explicit secret env var values and skips trivial short strings', () => {
    const line =
      'Running build with CHAPA=CHASECK_TEST-abc123456 and short=ok and enc=a%2Bb%3Dc%2Fd';
    const out = redactSecrets(line, ['CHASECK_TEST-abc123456', 'ok', 'a+b=c/d']);

    expect(out).not.toContain('CHASECK_TEST-abc123456');
    expect(out).not.toContain('a%2Bb%3Dc%2Fd');
    expect(out).toContain('short=ok');
    expect(out).toContain('CHAPA=***');
  });
});
