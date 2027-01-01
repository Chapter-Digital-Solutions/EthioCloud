import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { DatabasesService } from './databases.service';

describe('Databases credential & honesty hardening', () => {
  const encryption = {
    encrypt: jest.fn((v: string) => `enc(${v})`),
    decrypt: jest.fn((v: string) =>
      typeof v === 'string' && v.startsWith('enc(') ? v.slice(4, -1) : v,
    ),
  } as any;
  const billing = {
    assertCanCreateDatabase: jest.fn().mockResolvedValue(undefined),
    assertProjectResourceLimits: jest.fn().mockResolvedValue(undefined),
  } as any;

  const row = {
    id: 'db-1',
    ownerId: 'user-1',
    organizationId: 'org-1',
    name: 'shop',
    type: 'POSTGRES',
    status: 'ACTIVE',
    publicAccess: true,
    host: 'db.semay.et',
    port: 5501,
    internalHost: 'semay-db-shop-abc',
    internalPort: 5432,
    dbName: 'db_shop',
    username: 'usr_shop',
    password: 'enc(s3cret-pass)',
    connectionString:
      'enc(postgresql://usr_shop:s3cret-pass@db.semay.et:5501/db_shop)',
    internalConnectionString:
      'enc(postgresql://usr_shop:s3cret-pass@semay-db-shop-abc:5432/db_shop)',
    containerId: 'ctr-1',
    volumeName: 'semay_vol_shop',
    cpuLimit: 0.5,
    memoryLimitMb: 512,
    backups: [],
  };

  it('masks password and connection strings for VIEWER, reveals for DEVELOPER', async () => {
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
        findMany: jest.fn().mockResolvedValue([{ ...row }]),
        update: jest.fn().mockResolvedValue({ ...row }),
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    // Storage sampling must not shell out to a real Docker daemon in tests.
    jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockRejectedValue(new Error('no docker in tests'));

    const viewer = await svc.findOne('user-1', 'db-1', 'org-1', 'VIEWER');
    expect(viewer.password).toBe('********');
    expect(viewer.connectionString).not.toContain('s3cret-pass');
    expect(viewer.internalConnectionString).not.toContain('s3cret-pass');
    expect(viewer.externalConnectionString).not.toContain('s3cret-pass');
    expect(viewer.credentialsRedacted).toBe(true);

    const viewerList = await svc.findAll('user-1', 'org-1', 'VIEWER');
    expect(JSON.stringify(viewerList)).not.toContain('s3cret-pass');

    // List endpoint strips credentials for every role, not just VIEWER.
    const devList: any[] = await svc.findAll('user-1', 'org-1', 'DEVELOPER');
    expect(devList[0]).not.toHaveProperty('password');
    expect(devList[0]).not.toHaveProperty('connectionString');
    expect(devList[0]).not.toHaveProperty('internalConnectionString');
    expect(JSON.stringify(devList)).not.toContain('s3cret-pass');

    const dev = await svc.findOne('user-1', 'db-1', 'org-1', 'DEVELOPER');
    expect(dev.password).toBe('s3cret-pass');
    expect(dev.credentialsRedacted).toBe(false);
  });

  it('rejects hostile names, unknown regions and unsupported engine versions instead of faking them', async () => {
    const svc = new DatabasesService({} as any, encryption, billing);
    await expect(
      svc.create(
        'user-1',
        { name: '../../etc', type: 'POSTGRES' } as any,
        'org-1',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.create(
        'user-1',
        { name: 'shop', type: 'POSTGRES', region: 'eu-west-1' } as any,
        'org-1',
      ),
    ).rejects.toThrow(/addis-ababa-1 only/);
    await expect(
      svc.create(
        'user-1',
        { name: 'shop', type: 'POSTGRES', engineVersion: '99' } as any,
        'org-1',
      ),
    ).rejects.toThrow(/not supported/);
  });

  it('keeps the record and reports failure when volume deletion fails', async () => {
    const deleteMock = jest.fn().mockResolvedValue({});
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
        delete: deleteMock,
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: string[]) => {
        if (args[0] === 'volume') throw new Error('volume is in use');
        return '';
      });
    await expect(svc.remove('user-1', 'db-1', 'org-1')).rejects.toThrow(
      ConflictException,
    );
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('does not persist resource limits Docker refused', async () => {
    const updateMock = jest.fn().mockResolvedValue({ ...row });
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
        update: updateMock,
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockRejectedValue(new Error('invalid cpu'));
    await expect(
      svc.updateResources('user-1', 'db-1', 1, 1024, 'org-1'),
    ).rejects.toThrow(ConflictException);
    expect(updateMock).not.toHaveBeenCalled();
  });

  it('refuses empty backups and server-generates backup object keys', async () => {
    const prisma = {
      databaseInstance: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ ...row, name: '../../etc/passwd' }),
        update: jest.fn().mockResolvedValue({}),
      },
      databaseBackup: {
        create: jest.fn(async ({ data }: any) => ({ id: 'bk-1', ...data })),
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    const sent: any[] = [];
    (svc as any).s3 = {
      send: jest.fn(async (cmd: any) => {
        sent.push(cmd);
        return {};
      }),
    };

    jest
      .spyOn(svc as any, 'execDockerArgsBuffer')
      .mockResolvedValue(Buffer.alloc(0));
    await expect(svc.createBackup('user-1', 'db-1', 'org-1')).rejects.toThrow(
      /empty backup/,
    );

    (svc as any).execDockerArgsBuffer.mockResolvedValue(
      Buffer.from('-- real dump'),
    );
    const backup = await svc.createBackup('user-1', 'db-1', 'org-1');
    expect(backup.storageKey).toMatch(/^db-1-\d+\.sql$/);
    expect(backup.kind).toBe('manual');
    expect(backup.storageKey).not.toContain('..');
  });

  it('rejects path traversal in pipeline backup file names', async () => {
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    await expect(
      svc.storeBackupFile('user-1', 'db-1', 'org-1', {
        fileName: '../other-tenant.sql',
        buffer: Buffer.from('x'),
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('attach warns when overwriting a different DATABASE_URL; detach only deletes a matching one', async () => {
    const envRow = {
      value: 'enc(postgresql://ext:pw@external.example.com:5432/prod)',
    };
    const deleteMany = jest.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      databaseInstance: { findFirst: jest.fn().mockResolvedValue({ ...row }) },
      project: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'proj-1',
            name: 'shop-app',
            containerIds: [],
          }),
      },
      environmentVariable: {
        findFirst: jest.fn(async () => envRow),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany,
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    jest.spyOn(svc as any, 'execDockerArgs').mockResolvedValue('');
    jest.spyOn(svc, 'applyPostgresHbaRules').mockResolvedValue(true);

    const attached = await svc.attachToProject(
      'user-1',
      'db-1',
      'proj-1',
      'org-1',
    );
    expect(attached.overwroteExisting).toBe(true);
    expect(attached.warning).toMatch(
      /replaced the project's existing DATABASE_URL/,
    );
    expect(attached.message).toMatch(/Redeploy the project to apply/);

    // Detach must keep a DATABASE_URL that points elsewhere.
    const kept = await svc.detachFromProject(
      'user-1',
      'db-1',
      'proj-1',
      'org-1',
    );
    expect(kept.envVarRemoved).toBe(false);
    expect(kept.envVarKept).toBe(true);
    expect(deleteMany).not.toHaveBeenCalled();

    // ...and delete one that still points at this database.
    envRow.value =
      'enc(postgresql://usr_shop:s3cret-pass@semay-db-shop-abc:5432/db_shop)';
    const removed = await svc.detachFromProject(
      'user-1',
      'db-1',
      'proj-1',
      'org-1',
    );
    expect(removed.envVarRemoved).toBe(true);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { projectId: 'proj-1', key: 'DATABASE_URL', environment: 'ALL' },
    });
    expect(removed.message).toMatch(
      /Redeploy the project to drop DATABASE_URL/,
    );
  });

  it('scheduled retention prunes only scheduled backups, never manual ones', async () => {
    const prevRetention = process.env.DB_BACKUP_RETENTION;
    process.env.DB_BACKUP_RETENTION = '2';
    try {
      const scheduled = [4, 3, 2, 1].map((n) => ({
        id: `sched-${n}`,
        databaseId: 'db-1',
        kind: 'scheduled',
        createdAt: new Date(2026, 0, n),
      }));
      const manual = [5, 1].map((n) => ({
        id: `manual-${n}`,
        databaseId: 'db-1',
        kind: 'manual',
        createdAt: new Date(2026, 0, n),
      }));
      const prisma = {
        databaseInstance: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              {
                id: 'db-1',
                ownerId: 'user-1',
                organizationId: 'org-1',
                name: 'shop',
              },
            ]),
        },
        databaseBackup: {
          findMany: jest.fn(async ({ where }: any) =>
            [...scheduled, ...manual]
              .filter((b) => !where.kind || b.kind === where.kind)
              .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
          ),
        },
      } as any;
      const svc = new DatabasesService(prisma, encryption, billing);
      const createSpy = jest
        .spyOn(svc, 'createBackup')
        .mockResolvedValue({} as any);
      const deleteSpy = jest
        .spyOn(svc, 'deleteBackup')
        .mockResolvedValue({} as any);

      await svc.runScheduledDatabaseBackups();

      expect(createSpy).toHaveBeenCalledWith(
        'user-1',
        'db-1',
        'org-1',
        'scheduled',
      );
      const deletedIds = deleteSpy.mock.calls.map((c) => c[2]);
      expect(deletedIds).toEqual(['sched-2', 'sched-1']);
      expect(deletedIds).not.toContain('manual-5');
      expect(deletedIds).not.toContain('manual-1');
    } finally {
      if (prevRetention === undefined) delete process.env.DB_BACKUP_RETENTION;
      else process.env.DB_BACKUP_RETENTION = prevRetention;
    }
  });

  it('deleting a database also deletes its backup objects, and keeps the record if that fails', async () => {
    const deleteMock = jest.fn().mockResolvedValue({});
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
        delete: deleteMock,
      },
      databaseBackup: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'bk-1', storageKey: 'db-1-111.sql' },
          { id: 'bk-2', storageKey: 'db-1-222.sql' },
        ]),
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    jest.spyOn(svc as any, 'execDockerArgs').mockResolvedValue('');
    const sent: any[] = [];
    (svc as any).s3 = {
      send: jest.fn(async (cmd: any) => {
        sent.push(cmd);
        return {};
      }),
    };

    const out = await svc.remove('user-1', 'db-1', 'org-1');
    expect(out.success).toBe(true);
    const deletedKeys = sent
      .filter((c) => c.constructor.name === 'DeleteObjectCommand')
      .map((c) => `${c.input.Bucket}/${c.input.Key}`);
    expect(deletedKeys).toEqual([
      'semay-db-backups/db-1-111.sql',
      'semay-db-backups/db-1-222.sql',
    ]);
    expect(deleteMock).toHaveBeenCalled();

    // Failure to remove a backup object keeps the record for retry.
    deleteMock.mockClear();
    (svc as any).s3 = {
      send: jest.fn(async () => {
        throw new Error('minio unreachable');
      }),
    };
    await expect(svc.remove('user-1', 'db-1', 'org-1')).rejects.toThrow(
      ConflictException,
    );
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('metrics are null (not fake zeros) when unavailable, and storage usage is really sampled', async () => {
    const updateMock = jest.fn().mockResolvedValue({ ...row });
    const prisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({ ...row }),
        update: updateMock,
      },
    } as any;
    const svc = new DatabasesService(prisma, encryption, billing);
    jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: string[]) => {
        if (args[0] === 'exec' && args.includes('du')) {
          return '20480\t/var/lib/postgresql/data';
        }
        throw new Error('stats unavailable');
      });

    const unavailable = await svc.getMetrics('user-1', 'db-1', 'org-1');
    expect(unavailable.available).toBe(false);
    expect(unavailable.cpuPerc).toBeNull();
    expect(unavailable.memUsage).toBeNull();
    expect(unavailable.pids).toBeNull();
    // du 20480 KiB = 20 MiB, sampled and persisted even though stats failed.
    expect(unavailable.storageUsedMb).toBe(20);
    expect(updateMock).toHaveBeenCalledWith({
      where: { id: 'db-1' },
      data: { storageUsedMb: 20 },
    });

    (svc as any).execDockerArgs.mockImplementation(async (args: string[]) => {
      if (args[0] === 'stats') {
        return JSON.stringify({
          CPUPerc: '3.50%',
          MemUsage: '100MiB / 512MiB',
          MemPerc: '19.53%',
          NetIO: '1kB / 2kB',
          BlockIO: '0B / 0B',
          PIDs: '12',
        });
      }
      return '20480\t/var/lib/postgresql/data';
    });
    const live = await svc.getMetrics('user-1', 'db-1', 'org-1');
    expect(live.available).toBe(true);
    expect(live.cpuPerc).toBe('3.50%');
    expect(live.pids).toBe(12);
    expect(live.storageUsedMb).toBe(20);

    // Stopped database: storage is null, never 0.
    prisma.databaseInstance.findFirst.mockResolvedValue({
      ...row,
      status: 'SUSPENDED',
    });
    const stopped = await svc.getMetrics('user-1', 'db-1', 'org-1');
    expect(stopped.available).toBe(false);
    expect(stopped.storageUsedMb).toBeNull();
  });

  it('waits for MySQL/Mongo/Redis readiness with bounded retries and caps Redis memory with AOF', async () => {
    const svc = new DatabasesService({} as any, encryption, billing);
    const dockerSpy = jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: string[]) => {
        if (args.includes('redis-cli')) return 'PONG';
        if (args.includes('mysqladmin')) return 'mysqld is alive';
        if (args.includes('mongosh')) return '1';
        return '';
      });
    const creds = { username: 'usr', password: 'pw', dbName: 'db' };
    await expect(svc.waitForEngineReady('REDIS', 'ctr', creds)).resolves.toBe(
      true,
    );
    await expect(svc.waitForEngineReady('MYSQL', 'ctr', creds)).resolves.toBe(
      true,
    );
    await expect(svc.waitForEngineReady('MONGODB', 'ctr', creds)).resolves.toBe(
      true,
    );
    expect(dockerSpy).toHaveBeenCalledWith(
      expect.arrayContaining(['redis-cli', '--raw', 'ping']),
      5_000,
    );

    // NOAUTH-style reply / never-ready engine times out honestly.
    dockerSpy.mockResolvedValue('(error) NOAUTH Authentication required.');
    await expect(
      svc.waitForEngineReady('REDIS', 'ctr', creds, {
        attempts: 2,
        intervalMs: 1,
      }),
    ).resolves.toBe(false);

    const redisArgs = (svc as any).buildDockerRunArgs('db-redis-1', 'REDIS', {
      containerName: 'semay-db-cache-1',
      volumeName: 'semay_vol_cache',
      engineImage: 'redis:7-alpine',
      publicAccess: false,
      hostPort: null,
      internalPort: 6379,
      dbName: '0',
      username: 'default',
      password: 'pw',
      cpuLimit: 0.5,
      memoryLimitMb: 512,
    });
    expect(redisArgs).toContain('--maxmemory');
    expect(redisArgs).toContain('409mb'); // 80% of 512MB
    expect(redisArgs).toContain('--appendonly');
    expect(redisArgs).toContain('yes');
  });

  it('fails closed in production on default MinIO backup credentials and pre-creates system buckets without crashing', async () => {
    const prev = { ...process.env };
    try {
      process.env.NODE_ENV = 'production';
      delete process.env.MINIO_ACCESS_KEY;
      delete process.env.MINIO_SECRET_KEY;
      delete process.env.MINIO_ROOT_USER;
      delete process.env.MINIO_ROOT_PASSWORD;
      const svc = new DatabasesService({} as any, encryption, billing);
      await expect(svc.createBackup('user-1', 'db-1', 'org-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
      // Boot pre-creation must not crash even when misconfigured/down.
      await expect(svc.ensureSystemBuckets()).resolves.toBeUndefined();

      process.env.NODE_ENV = 'test';
      process.env.MINIO_ACCESS_KEY = 'real-access';
      process.env.MINIO_SECRET_KEY = 'real-secret-value';
      const svc2 = new DatabasesService({} as any, encryption, billing);
      const sent: any[] = [];
      (svc2 as any).s3 = {
        send: jest.fn(async (cmd: any) => {
          sent.push(cmd);
          if (cmd.constructor.name === 'HeadBucketCommand') {
            throw Object.assign(new Error('no bucket'), { name: 'NotFound' });
          }
          return {};
        }),
      };
      await svc2.ensureSystemBuckets();
      const created = sent
        .filter((c) => c.constructor.name === 'CreateBucketCommand')
        .map((c) => c.input.Bucket);
      expect(created).toEqual(['semay-db-backups', 'semay-platform-backups']);
    } finally {
      process.env = prev;
    }
  });
});
