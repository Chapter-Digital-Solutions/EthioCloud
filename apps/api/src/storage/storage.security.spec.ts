import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { validate } from 'class-validator';
import { EncryptionService } from '../common/crypto/encryption.service';
import { CreateBucketDto } from './dto/create-bucket.dto';
import { StorageService, isReservedBucketName } from './storage.service';

describe('Storage hostile-input & honesty hardening', () => {
  const origEnv = { ...process.env };
  let service: StorageService;
  let prisma: any;
  let bucketRow: any;
  let sentCommands: any[];

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    process.env.ENCRYPTION_KEY = 'storage-security-spec-key';
    process.env.MINIO_ENDPOINT = 'localhost';
    process.env.MINIO_PORT = '9000';
    process.env.MINIO_USE_SSL = 'false';
    delete process.env.MINIO_ACCESS_KEY;
    delete process.env.MINIO_SECRET_KEY;
    delete process.env.MINIO_ROOT_USER;
    delete process.env.MINIO_ROOT_PASSWORD;

    bucketRow = null;
    prisma = {
      user: {
        findUnique: jest.fn(async () => ({ id: 'user-1', role: 'USER' })),
      },
      storageBucket: {
        findFirst: jest.fn(async ({ where }: any) => {
          if (!bucketRow) return null;
          if (where.name && where.name !== bucketRow.name) return null;
          if (where.id && where.id !== bucketRow.id) return null;
          return bucketRow;
        }),
        findMany: jest.fn(async () => (bucketRow ? [bucketRow] : [])),
        create: jest.fn(async ({ data }: any) => {
          bucketRow = { id: 'bkt-1', createdAt: new Date(), ...data };
          return bucketRow;
        }),
        update: jest.fn(async ({ data }: any) => {
          Object.assign(bucketRow, data);
          return bucketRow;
        }),
        delete: jest.fn(async () => bucketRow),
      },
    };
    const billing = {
      assertCanAllocateStorage: jest.fn().mockResolvedValue(undefined),
      assertCanUploadFile: jest.fn().mockResolvedValue(undefined),
    } as any;
    service = new StorageService(prisma, new EncryptionService(), billing);
    sentCommands = [];
    (service as any).s3.send = jest.fn(async (cmd: any) => {
      sentCommands.push(cmd);
      return { Contents: [] };
    });
    jest
      .spyOn(service as any, 'provisionBucketCredentials')
      .mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = { ...origEnv };
    jest.restoreAllMocks();
  });

  it('creates buckets private by default with no public-read policy', async () => {
    const created = await service.createBucket(
      'user-1',
      { name: 'private-assets', tier: 'STARTER_1GB' } as any,
      'org-1',
    );
    expect(created.isPublic).toBe(false);
    const commandNames = sentCommands.map((c) => c.constructor.name);
    expect(commandNames).toContain('CreateBucketCommand');
    expect(commandNames).not.toContain('PutBucketPolicyCommand');
  });

  it('rejects IP-like and double-dot bucket names', async () => {
    for (const name of ['192.168.0.1', 'bad..bucket', 'xn--bucket']) {
      await expect(
        service.createBucket(
          'user-1',
          { name, tier: 'STARTER_1GB' } as any,
          'org-1',
        ),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('fails closed in production with default MinIO credentials', async () => {
    process.env.NODE_ENV = 'production';
    await expect(
      service.createBucket(
        'user-1',
        { name: 'prod-bucket', tier: 'STARTER_1GB', visibility: 'private' },
        'org-1',
      ),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('rejects object-key traversal and never URLs a missing object', async () => {
    await service.createBucket(
      'user-1',
      { name: 'docs-bucket', tier: 'STARTER_1GB', visibility: 'private' },
      'org-1',
    );
    for (const key of [
      '../other-bucket/secret.txt',
      '/etc/passwd',
      'a//b',
      'a\\b',
    ]) {
      await expect(
        service.getDownloadUrl('user-1', 'bkt-1', key, 'org-1'),
      ).rejects.toThrow(BadRequestException);
      await expect(
        service.deleteFile('user-1', 'bkt-1', key, 'org-1'),
      ).rejects.toThrow(BadRequestException);
    }

    // Missing object: HeadObject fails -> honest 404, no presigned URL.
    (service as any).s3.send = jest.fn(async (cmd: any) => {
      if (cmd.constructor.name === 'HeadObjectCommand') {
        throw Object.assign(new Error('NotFound'), { name: 'NotFound' });
      }
      return { Contents: [] };
    });
    await expect(
      service.getDownloadUrl('user-1', 'bkt-1', 'missing.txt', 'org-1'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.deleteFile('user-1', 'bkt-1', 'missing.txt', 'org-1'),
    ).rejects.toThrow(NotFoundException);
  });

  it('presigns private downloads for exactly one hour', async () => {
    await service.createBucket(
      'user-1',
      { name: 'vault-bucket', tier: 'STARTER_1GB', visibility: 'private' },
      'org-1',
    );
    const out = await service.getDownloadUrl(
      'user-1',
      'bkt-1',
      'report.pdf',
      'org-1',
    );
    expect(out.expiresInSeconds).toBe(3600);
    expect(out.url).toContain('X-Amz-Expires=3600');
    expect(out.url).toContain('vault-bucket/report.pdf');
  });

  it('neutralizes HTML uploads so the storage origin cannot serve scripts', async () => {
    await service.createBucket(
      'user-1',
      { name: 'upload-bucket', tier: 'STARTER_1GB', visibility: 'public' },
      'org-1',
    );
    sentCommands = [];
    const file = {
      originalname: '../../evil.html',
      size: 13,
      buffer: Buffer.from('<script>x</script>'),
      mimetype: 'text/html',
    } as any;
    const uploaded = await service.uploadFile('user-1', 'bkt-1', file, 'org-1');
    expect(uploaded.key).not.toContain('/');
    expect(uploaded.key).not.toContain('..');
    const put = sentCommands.find(
      (c) => c.constructor.name === 'PutObjectCommand',
    );
    expect(put.input.ContentType).toBe('application/octet-stream');
    expect(put.input.ContentDisposition).toBe('attachment');
  });

  it('rejects reserved semay-* bucket names, including platform backup buckets', async () => {
    for (const name of [
      'semay-db-backups',
      'semay-platform-backups',
      'semay-anything',
      'semay-tenant-data',
    ]) {
      expect(isReservedBucketName(name)).toBe(true);
      await expect(
        service.createBucket(
          'user-1',
          { name, tier: 'STARTER_1GB', visibility: 'public' } as any,
          'org-1',
        ),
      ).rejects.toThrow(/reserved for Semay platform storage/);

      const dto = Object.assign(new CreateBucketDto(), {
        name,
        tier: 'STARTER_1GB',
      });
      const errors = await validate(dto);
      expect(errors.some((e) => e.property === 'name')).toBe(true);
    }
    expect(isReservedBucketName('my-semay-assets')).toBe(false);
    // No bucket was created in MinIO for the reserved names.
    expect(
      sentCommands.some((c) => c.constructor.name === 'CreateBucketCommand'),
    ).toBe(false);
  });

  it('uses MINIO_PUBLIC_ENDPOINT for endpointUrl, object URLs and presigned URLs; private files have no unsigned URL', async () => {
    process.env.MINIO_PUBLIC_ENDPOINT = 'https://storage.example.et/';
    const billingMock = {
      assertCanAllocateStorage: jest.fn().mockResolvedValue(undefined),
      assertCanUploadFile: jest.fn().mockResolvedValue(undefined),
    } as any;
    const svc = new StorageService(
      prisma,
      new EncryptionService(),
      billingMock,
    );
    (svc as any).s3 = {
      send: jest.fn(async (cmd: any) => {
        if (cmd.constructor.name === 'ListObjectsV2Command') {
          return {
            Contents: [
              { Key: 'report.pdf', Size: 1024, LastModified: new Date() },
            ],
          };
        }
        return {};
      }),
    };
    jest
      .spyOn(svc as any, 'provisionBucketCredentials')
      .mockResolvedValue(undefined);

    const created = await svc.createBucket(
      'user-1',
      { name: 'vault-public-ep', tier: 'STARTER_1GB', visibility: 'private' },
      'org-1',
    );
    expect(created.endpointUrl).toBe('https://storage.example.et');

    const detail = await svc.findOne('user-1', 'bkt-1', 'org-1', 'DEVELOPER');
    expect(detail.endpointUrl).toBe('https://storage.example.et');
    expect(detail.files).toHaveLength(1);
    expect(detail.files[0].url).toBeNull();

    const download = await svc.getDownloadUrl(
      'user-1',
      'bkt-1',
      'report.pdf',
      'org-1',
    );
    expect(
      download.url.startsWith(
        'https://storage.example.et/vault-public-ep/report.pdf',
      ),
    ).toBe(true);
    expect(download.url).toContain('X-Amz-Expires=3600');

    const uploaded = await svc.uploadFile(
      'user-1',
      'bkt-1',
      {
        originalname: 'note.txt',
        size: 4,
        buffer: Buffer.from('note'),
        mimetype: 'text/plain',
      } as any,
      'org-1',
    );
    expect(uploaded.url).toBeNull();

    // Public buckets do expose direct URLs, on the public endpoint.
    bucketRow.isPublic = true;
    const publicDetail = await svc.findOne(
      'user-1',
      'bkt-1',
      'org-1',
      'DEVELOPER',
    );
    expect(publicDetail.files[0].url).toBe(
      'https://storage.example.et/vault-public-ep/report.pdf',
    );
  });
});
