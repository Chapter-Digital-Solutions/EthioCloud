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
    jest.spyOn(service as any, 'dumpDatabase').mockResolvedValue(sampleSql);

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

    storedObjects.set('platform-db-corrupted.sql', {
      body: Buffer.from(
        '-- PostgreSQL database dump\nCREATE TABLE tampered (id uuid);\n',
        'utf8',
      ),
      metadata: { sha256: originalHash },
    });

    const applySpy = jest
      .spyOn(service as any, 'applyRestore')
      .mockResolvedValue(undefined);

    const verification = await service.verifyBackup(
      'platform-db-corrupted.sql',
    );
    expect(verification.valid).toBe(false);
    expect(verification.reason).toContain('SHA-256 mismatch');

    await expect(
      service.restoreBackup('platform-db-corrupted.sql'),
    ).rejects.toThrow(BadRequestException);
    expect(applySpy).not.toHaveBeenCalled();
  });

  it('rejects empty or non-SQL backup dumps on verifyBackup and restoreBackup', async () => {
    storedObjects.set('platform-db-empty.sql', {
      body: Buffer.alloc(0),
      metadata: {},
    });
    const applySpy = jest
      .spyOn(service as any, 'applyRestore')
      .mockResolvedValue(undefined);

    const verification = await service.verifyBackup('platform-db-empty.sql');
    expect(verification.valid).toBe(false);
    await expect(
      service.restoreBackup('platform-db-empty.sql'),
    ).rejects.toThrow(BadRequestException);
    expect(applySpy).not.toHaveBeenCalled();
  });
});

const DUMP = Buffer.from(
  '-- PostgreSQL database dump\nCREATE TABLE public.users (id int);\n',
);

function fakeS3(store: Map<string, { body: Buffer; metadata?: any }>) {
  return {
    send: jest.fn(async (cmd: any) => {
      const name = cmd.constructor.name;
      const input = cmd.input;
      if (name === 'HeadBucketCommand') return {};
      if (name === 'CreateBucketCommand') return {};
      if (name === 'PutObjectCommand') {
        store.set(input.Key, { body: input.Body, metadata: input.Metadata });
        return {};
      }
      if (name === 'HeadObjectCommand') {
        const obj = store.get(input.Key);
        if (!obj) throw new Error('NotFound');
        return { Metadata: obj.metadata || {} };
      }
      if (name === 'GetObjectCommand') {
        const obj = store.get(input.Key);
        if (!obj) throw new Error('NotFound');
        return {
          Body: (async function* () {
            yield obj.body;
          })(),
        };
      }
      if (name === 'ListObjectsV2Command') {
        return {
          Contents: Array.from(store.keys()).map((Key) => ({
            Key,
            Size: store.get(Key)!.body.length,
            LastModified: new Date(),
          })),
          IsTruncated: false,
        };
      }
      if (name === 'DeleteObjectCommand') {
        store.delete(input.Key);
        return {};
      }
      throw new Error(`unexpected command ${name}`);
    }),
  };
}

describe('PlatformBackupService integrity', () => {
  it('stores a sha256 checksum and refuses empty dumps', async () => {
    const store = new Map();
    const svc = new PlatformBackupService();
    (svc as any).s3 = fakeS3(store);
    jest.spyOn(svc as any, 'dumpDatabase').mockResolvedValue(DUMP);

    const res = await svc.backupNow();
    expect(res.sha256).toBe(
      crypto.createHash('sha256').update(DUMP).digest('hex'),
    );
    expect(store.get(res.key).metadata.sha256).toBe(res.sha256);

    jest.spyOn(svc as any, 'dumpDatabase').mockResolvedValue(Buffer.alloc(0));
    await expect(svc.backupNow()).rejects.toThrow(/empty/);
  });

  it('refuses restore of corrupt backups and invalid keys', async () => {
    const store = new Map();
    const svc = new PlatformBackupService();
    (svc as any).s3 = fakeS3(store);
    const key = 'platform-db-2026-01-01.sql';
    store.set(key, {
      body: DUMP,
      metadata: { sha256: 'f'.repeat(64) },
    });
    await expect(svc.restoreBackup(key)).rejects.toThrow(/integrity/);
    await expect(svc.restoreBackup('../etc/passwd')).rejects.toThrow(
      /Invalid backup key/,
    );
    await expect(svc.restoreBackup('other-bucket-object.sql')).rejects.toThrow(
      /Invalid backup key/,
    );
  });

  it('restores a verified backup after taking a safety snapshot', async () => {
    const store = new Map();
    const svc = new PlatformBackupService();
    (svc as any).s3 = fakeS3(store);
    const key = 'platform-db-2026-01-02.sql';
    store.set(key, {
      body: DUMP,
      metadata: {
        sha256: crypto.createHash('sha256').update(DUMP).digest('hex'),
      },
    });
    jest.spyOn(svc as any, 'dumpDatabase').mockResolvedValue(DUMP);
    const apply = jest
      .spyOn(svc as any, 'applyRestore')
      .mockResolvedValue(undefined);

    const res = await svc.restoreBackup(key);
    expect(res.restored).toBe(true);
    expect(res.checksumVerified).toBe(true);
    expect(res.safetyBackupKey).toMatch(/^platform-db-/);
    expect(apply).toHaveBeenCalledWith(DUMP);
  });
});
