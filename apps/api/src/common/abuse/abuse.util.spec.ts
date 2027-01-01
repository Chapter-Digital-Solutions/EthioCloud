import { isDisposableEmail, scanDeployAbuse, sanitizeForErrorLog } from './abuse.util';

describe('abuse heuristics', () => {
  it('blocks disposable email domains only', () => {
    expect(isDisposableEmail('a@mailinator.com')).toBe(true);
    expect(isDisposableEmail('a@gmail.com')).toBe(false);
  });
  it('blocks miner payloads, flags brand names without blocking', () => {
    const miner = scanDeployAbuse({ startCommand: './xmrig -o stratum+tcp://pool.example:3333' });
    expect(miner[0]).toMatchObject({ kind: 'MINER_PATTERN', block: true });
    const brand = scanDeployAbuse({ projectName: 'telebirr-verify' });
    expect(brand[0]).toMatchObject({ kind: 'BRAND_IMPERSONATION', block: false });
    expect(scanDeployAbuse({ projectName: 'my-shop', startCommand: 'npm start' })).toEqual([]);
  });
  it('redacts secrets and emails from error logs', () => {
    const out = sanitizeForErrorLog(new Error('failed token=abc123 for user@example.com Bearer xyz.123'));
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('user@example.com');
    expect(out).not.toContain('xyz.123');
  });
});
