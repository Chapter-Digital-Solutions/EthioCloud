import { EncryptionService } from '../common/crypto/encryption.service';
import { StorageService } from './storage.service';

describe('StorageService Credentials & Endpoint Hardening', () => {
  let service: StorageService;
  let encryption: EncryptionService;
  let prismaMock: any;
  let bucketRow: any;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = 'storage-spec-encryption-key';
    process.env.MINIO_ENDPOINT = 'localhost';
    process.env.MINIO_PORT = '9000';
    process.env.MINIO_USE_SSL = 'false';
    encryption = new EncryptionService();

    bucketRow = null;
    prismaMock = {
      user: {
        findUnique: jest.fn(() =>
          Promise.resolve({ id: 'user-1', role: 'USER' }),
        ),
      },
      storageBucket: {
        findFirst: jest.fn(({ where }) => {
          if (!bucketRow) return Promise.resolve(null);
          if (where.name && where.name !== bucketRow.name) {
            return Promise.resolve(null);
          }
          if (where.id && where.id !== bucketRow.id) {
            return Promise.resolve(null);
          }
          return Promise.resolve(bucketRow);
        }),
        findMany: jest.fn(() => Promise.resolve(bucketRow ? [bucketRow] : [])),
        create: jest.fn(({ data }) => {
          bucketRow = { id: 'bkt-1', createdAt: new Date(), ...data };
          return Promise.resolve(bucketRow);
        }),
        update: jest.fn(({ data }) => {
          Object.assign(bucketRow, data);
          return Promise.resolve(bucketRow);
        }),
      },
    };

    const billingMock: any = {
      assertCanAllocateStorage: jest.fn().mockResolvedValue(undefined),
      assertCanUploadFile: jest.fn().mockResolvedValue(undefined),
    };

    service = new StorageService(prismaMock, encryption, billingMock);
    (service as any).s3 = {
      send: jest.fn().mockResolvedValue({ Contents: [] }),
    };
    jest
      .spyOn(service as any, 'provisionBucketCredentials')
      .mockResolvedValue(undefined);
  });

  it('stores root S3 endpointUrl without bucket path, decrypts secretKey for developers/owners, and redacts it for viewers', async () => {
    const created = await service.createBucket(
      'user-1',
      {
        name: 'my-media-bucket',
        tier: 'STARTER_1GB',
        visibility: 'private',
      },
      'org-1',
    );

    expect(created.endpointUrl).toBe('http://localhost:9000');
    expect(created.secretKey).not.toMatch(/^enc:v1:/);
    expect(bucketRow.secretKey).toMatch(/^enc:v1:/);

    const list = await service.findAll('user-1', 'org-1');
    expect(list[0]).not.toHaveProperty('secretKey');
    expect(list[0].endpointUrl).toBe('http://localhost:9000');

    const devView = await service.findOne(
      'user-1',
      'bkt-1',
      'org-1',
      'DEVELOPER',
    );
    expect(devView.secretKey).toBe(created.secretKey);

    const viewerView = await service.findOne(
      'user-1',
      'bkt-1',
      'org-1',
      'VIEWER',
    );
    expect(viewerView).not.toHaveProperty('secretKey');
  });

  it('falls back to minio/mc helper container when docker exec fails on distroless/Chainguard MinIO', async () => {
    delete (service as any).provisionBucketCredentials;
    const execSpy = jest
      .spyOn(service as any, 'runMinioMc')
      .mockRejectedValue(new Error('executable file `tee` not found'));
    const fallbackSpy = jest
      .spyOn(service as any, 'runMcFallbackContainer')
      .mockResolvedValue('Added user `ak_test`');

    await (service as any).provisionBucketCredentials(
      'media-bkt',
      'ak_test',
      'sec_test',
    );

    expect(execSpy).toHaveBeenCalled();
    expect(fallbackSpy).toHaveBeenCalledWith(
      [expect.stringContaining('mc --config-dir /tmp/semay-mc admin user add')],
      expect.stringContaining('arn:aws:s3:::media-bkt/*'),
    );
  });
});
