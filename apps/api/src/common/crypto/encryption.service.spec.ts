import { InternalServerErrorException } from '@nestjs/common';
import { EncryptionService } from './encryption.service';
import { resolveEncryptionSecret, resolveJwtSecret } from '../config/secrets';

describe('EncryptionService & Secret Resolution', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('encrypts and decrypts secrets cleanly, preserving legacy plaintext', () => {
    process.env.ENCRYPTION_KEY = 'unit-test-strong-encryption-key-xyz';
    const svc = new EncryptionService();

    const cipher = svc.encrypt('gho_test_token_123');
    expect(cipher).toMatch(/^enc:v1:/);
    expect(svc.decrypt(cipher)).toBe('gho_test_token_123');
    expect(svc.decrypt('legacy-unencrypted-token')).toBe(
      'legacy-unencrypted-token',
    );
  });

  it('throws InternalServerErrorException on tampered ciphertext, malformed payload, or wrong key', () => {
    process.env.ENCRYPTION_KEY = 'key-one-secret';
    const svc1 = new EncryptionService();
    const cipher = svc1.encrypt('my-s3-secret');

    process.env.ENCRYPTION_KEY = 'key-two-different';
    const svc2 = new EncryptionService();

    expect(() => svc2.decrypt(cipher)).toThrow(InternalServerErrorException);
    expect(() => svc1.decrypt('enc:v1:bad')).toThrow(
      InternalServerErrorException,
    );
    expect(() => svc1.decrypt(`${cipher}00`)).toThrow(
      InternalServerErrorException,
    );
  });

  it('rejects missing or default placeholder secrets when NODE_ENV=production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    delete process.env.ENCRYPTION_KEY;

    expect(() => resolveJwtSecret()).toThrow(/JWT_SECRET/);
    expect(() => resolveEncryptionSecret()).toThrow(/ENCRYPTION_KEY/);

    process.env.JWT_SECRET = 'semay-super-secret-key-2026';
    expect(() => resolveJwtSecret()).toThrow(/JWT_SECRET/);

    process.env.JWT_SECRET = 'too-short';
    expect(() => resolveJwtSecret()).toThrow(/too short/);

    process.env.JWT_SECRET = 'real-prod-jwt-secret-99887766-extra-long';
    process.env.ENCRYPTION_KEY = 'real-prod-encryption-key-112233-extra';
    expect(resolveJwtSecret()).toBe('real-prod-jwt-secret-99887766-extra-long');
    expect(resolveEncryptionSecret()).toBe('real-prod-encryption-key-112233-extra');
  });
});
