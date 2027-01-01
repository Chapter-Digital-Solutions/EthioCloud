import { BadRequestException } from '@nestjs/common';
import * as crypto from 'crypto';
import { Readable } from 'stream';
import { PlatformBackupService } from './platform-backup.service';

describe('PlatformBackupService integrity verification (NFR-BAR-005)', () => {
  let service: PlatformBackupService;
  let storedObjects: Map<
    string,
    { body: Buffer; metadata?: Record<string, string> }
  >;

  beforeEach(() => {
    service = new PlatformBackupService();
    storedObjects = new Map();

    const s3Mock = {
      send: jest.fn(async (cmd: any) => {
        const name = cmd?.constructor?.name;
        if (name === 'HeadBucketCommand' || name === 'CreateBucketCommand') {
          return {};
        }
        if (name === 'PutObjectCommand') {
          storedObjects.set(cmd.input.Key, {
            body: Buffer.from(cmd.input.Body),
            metadata: cmd.input.Metadata,
          });
          return {};
        }
        if (name === 'GetObjectCommand') {
          const item = storedObjects.get(cmd.input.Key);
          if (!item) throw new Error('NoSuchKey');
          return {
            Body: Readable.from([item.body]),
            Metadata: item.metadata,
          };
        }
        if (name === 'HeadObjectCommand') {
          const item = storedObjects.get(cmd.input.Key);
          return { Metadata: item?.metadata || {} };
        }
        return {};
      }),
    };

    (service as any).s3 = s3Mock;
  });

  it('computes and stores SHA-256 metadata on backupNow and verifies cleanly', async () => {
    const sampleSql = Buffer.from(
      '-- PostgreSQL database dump\nSET statement_timeout = 0;\nCREATE TABLE users (id uuid);\n',
      'utf8',
    );
    jest
      .spyOn(service as any, 'dumpDatabase')
      .mockResolvedValue(sampleSql);

    const res = await service.backupNow();
    const expectedHash = crypto
      .createHash('sha256')
      .update(sampleSql)
      .digest('hex');

    expect(res.sha256).toBe(expectedHash);
    const verified = await service.verifyBackup(res.key);
    expect(verified.valid).toBe(true);
    expect(verified.hasChecksumMetadata).toBe(true);
    expect(verified.sha256).toBe(expectedHash);
  });

  it('detects SHA-256 mismatch and blocks restoreBackup before calling applyRestore', async () => {
    const originalSql = Buffer.from(
      '-- PostgreSQL database dump\nCREATE TABLE projects (id uuid);\n',
      'utf8',
    );
    const originalHash = crypto
      .createHash('sha256')
      .update(originalSql)
      .digest('hex');

    storedObjects.set('corrupted.sql', {
      body: Buffer.from(
        '-- PostgreSQL database dump\nCREATE TABLE tampered (id uuid);\n',
        'utf8',
      ),
      metadata: { sha256: originalHash },
    });

    const applySpy = jest
      .spyOn(service as any, 'applyRestore')
      .mockResolvedValue(undefined);

    const verification = await service.verifyBackup('corrupted.sql');
    expect(verification.valid).toBe(false);
    expect(verification.reason).toContain('SHA-256 mismatch');

    await expect(service.restoreBackup('corrupted.sql')).rejects.toThrow(
      BadRequestException,
    );
    expect(applySpy).not.toHaveBeenCalled();
  });

  it('rejects empty or non-SQL backup dumps on verifyBackup and restoreBackup', async () => {
    storedObjects.set('empty.sql', {
      body: Buffer.alloc(0),
      metadata: {},
    });
    const applySpy = jest
      .spyOn(service as any, 'applyRestore')
      .mockResolvedValue(undefined);

    const verification = await service.verifyBackup('empty.sql');
    expect(verification.valid).toBe(false);
    await expect(service.restoreBackup('empty.sql')).rejects.toThrow(
      BadRequestException,
    );
    expect(applySpy).not.toHaveBeenCalled();
  });
});
