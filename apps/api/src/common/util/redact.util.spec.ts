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
