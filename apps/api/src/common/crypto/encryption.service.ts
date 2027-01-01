import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { resolveEncryptionSecret } from '../config/secrets';

const PREFIX = 'enc:v1:';

@Injectable()
export class EncryptionService {
  private readonly logger = new Logger(EncryptionService.name);
  private readonly key: Buffer;
  private readonly previousKey: Buffer | null;

  constructor() {
    const rawSecret = resolveEncryptionSecret();
    this.key = crypto.createHash('sha256').update(rawSecret).digest();
    // Rotation path: set ENCRYPTION_KEY to the new key and
    // ENCRYPTION_KEY_PREVIOUS to the old one. New writes use the new key;
    // reads fall back to the previous key so old ciphertext keeps working
    // while rows are re-encrypted. Remove ENCRYPTION_KEY_PREVIOUS afterwards.
    const previous = process.env.ENCRYPTION_KEY_PREVIOUS?.trim();
    this.previousKey =
      previous && previous !== rawSecret
        ? crypto.createHash('sha256').update(previous).digest()
        : null;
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

    const payload = cipherText.slice(PREFIX.length);
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (
      !ivHex ||
      !tagHex ||
      !dataHex ||
      !/^[0-9a-f]{24}$/i.test(ivHex) ||
      !/^[0-9a-f]{32}$/i.test(tagHex) ||
      !/^[0-9a-f]+$/i.test(dataHex) ||
      dataHex.length % 2 !== 0
    ) {
      this.logger.error(
        'Malformed encrypted payload encountered during decrypt.',
      );
      throw new InternalServerErrorException(
        'Failed to decrypt sensitive credential (corrupted payload).',
      );
    }

    const attempt = (key: Buffer): string => {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(ivHex, 'hex'),
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      return Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
    };
    try {
      return attempt(this.key);
    } catch (err: any) {
      if (this.previousKey) {
        try {
          return attempt(this.previousKey);
        } catch {
          // fall through to the error below
        }
      }
      this.logger.error(
        `Failed to decrypt sensitive credential: ${err?.message || 'unknown error'}`,
      );
      throw new InternalServerErrorException(
        'Failed to decrypt sensitive credential (key mismatch or tampered ciphertext).',
      );
    }
  }
}
