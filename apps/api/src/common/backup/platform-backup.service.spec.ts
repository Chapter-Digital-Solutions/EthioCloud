import * as crypto from 'crypto';
import { PlatformBackupService } from './platform-backup.service';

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
