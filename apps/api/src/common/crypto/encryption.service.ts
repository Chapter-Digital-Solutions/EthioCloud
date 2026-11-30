import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

const PREFIX = 'enc:v1:';

@Injectable()
export class EncryptionService {
  private readonly key: Buffer;

  constructor() {
    const rawSecret =
      process.env.ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      'semay-dev-encryption-key-change-in-prod';
    this.key = crypto.createHash('sha256').update(rawSecret).digest();
  }

  encrypt(plainText: string): string {
    if (!plainText || plainText.startsWith(PREFIX)) return plainText;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plainText, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(cipherText: string): string {
    if (!cipherText || !cipherText.startsWith(PREFIX)) return cipherText;
    try {
      const payload = cipherText.slice(PREFIX.length);
      const [ivHex, tagHex, dataHex] = payload.split(':');
      if (!ivHex || !tagHex || !dataHex) return cipherText;
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.key,
        Buffer.from(ivHex, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]);
      return decrypted.toString('utf8');
    } catch {
      return cipherText;
    }
  }
}
