import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DatabasesService } from './databases.service';

describe('DatabasesService (Private Isolation, CIDR Validation & pg_hba Enforcement)', () => {
  const mockEncryption = {
    encrypt: jest.fn((v: string) => `enc(${v})`),
    decrypt: jest.fn((v: string) =>
      typeof v === 'string' && v.startsWith('enc(') ? v.slice(4, -1) : v,
    ),
  } as any;

  const mockBilling = {
    assertCanCreateDatabase: jest.fn().mockResolvedValue(undefined),
    assertProjectResourceLimits: jest.fn().mockResolvedValue(undefined),
  } as any;

  it('validates and normalizes IPv4/IPv6 addresses and CIDRs and rejects malformed inputs', () => {
    const svc = new DatabasesService({} as any, mockEncryption, mockBilling);

    expect(svc.parseAndValidateIpWhitelist('')).toEqual({
      entries: [],
      normalized: '',
    });

    expect(
      svc.parseAndValidateIpWhitelist(
        '203.0.113.10, 198.51.100.0/24, 203.0.113.10',
      ),
    ).toEqual({
      entries: ['203.0.113.10/32', '198.51.100.0/24'],
      normalized: '203.0.113.10/32, 198.51.100.0/24',
    });

    expect(() => svc.parseAndValidateIpWhitelist('999.0.0.1')).toThrow(
      BadRequestException,
    );
    expect(() => svc.parseAndValidateIpWhitelist('10.0.0.0/99')).toThrow(
      BadRequestException,
    );
    expect(() =>
      svc.parseAndValidateIpWhitelist('203.0.113.10; rm -rf /'),
    ).toThrow(BadRequestException);
  });

  it('provisions databases with publicAccess=false by default and omits Docker host port publishing', async () => {
    const createMock = jest
      .fn()
      .mockImplementation(({ data }) =>
        Promise.resolve({ id: 'db-1234567890abcdef', ...data }),
      );
    const mockPrisma = {
      databaseInstance: {
        create: createMock,
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    const provisionSpy = jest
      .spyOn(svc as any, 'provisionContainer')
      .mockResolvedValue(undefined);

    const created = await svc.create('user-1', {
      name: 'online_shop_db',
      type: 'POSTGRES',
      engineVersion: '16',
    });

    expect(created.publicAccess).toBe(false);
    expect(created.port).toBeNull();
    expect(created.externalConnectionString).toBeNull();
    expect(created.internalConnectionString).toMatch(
      /^postgresql:\/\/usr_[0-9a-f]+:.+@semay-db-online_shop_db-[0-9a-f]+:5432\/db_online_shop_db_[0-9a-f]+$/,
    );

    const runArgs = (svc as any).buildDockerRunArgs(
      'db-1234567890abcdef',
      'POSTGRES',
      {
        containerName: created.internalHost,
        volumeName: created.volumeName,
        engineImage: 'postgres:16-alpine',
        publicAccess: false,
        hostPort: null,
        internalPort: 5432,
        dbName: created.dbName,
        username: created.username,
        password: created.password,
        cpuLimit: 0.5,
        memoryLimitMb: 512,
      },
    );
    expect(runArgs).not.toContain('-p');
    expect(runArgs).toContain('postgres:16-alpine');
    expect(provisionSpy).toHaveBeenCalledTimes(1);
  });

  it('builds strict pg_hba.conf allowing private project subnets and approved CIDRs while rejecting unauthorized hosts', async () => {
    const svc = new DatabasesService({} as any, mockEncryption, mockBilling);

    const privateOnlyHba = await svc.buildPostgresHbaConfig({
      dbName: 'db_shop',
      username: 'usr_shop',
      publicAccess: false,
      ipWhitelist: '203.0.113.10',
      projectSubnets: ['172.25.0.0/16'],
      blockedGateways: ['172.24.0.1', '172.25.0.1'],
    });

    expect(privateOnlyHba).toContain(
      'host    db_shop   usr_shop   172.25.0.0/16   scram-sha-256',
    );
    expect(privateOnlyHba).not.toContain('203.0.113.10/32');
    expect(privateOnlyHba).toContain(
      'host    all             all             0.0.0.0/0               reject',
    );

    const publicRestrictedHba = await svc.buildPostgresHbaConfig({
      dbName: 'db_shop',
      username: 'usr_shop',
      publicAccess: true,
      ipWhitelist: '203.0.113.10, 198.51.100.0/24',
      projectSubnets: ['172.25.0.0/16'],
      blockedGateways: ['172.24.0.1'],
    });

    expect(publicRestrictedHba).toContain('172.24.0.1/32           reject');
    expect(publicRestrictedHba).toContain('172.25.0.0/16   scram-sha-256');
    expect(publicRestrictedHba).toContain('203.0.113.10/32   scram-sha-256');
    expect(publicRestrictedHba).toContain('198.51.100.0/24   scram-sha-256');
    expect(publicRestrictedHba).toContain('0.0.0.0/0               reject');
  });

  it('recreates container with host port when publicAccess is toggled on and enforces pg_hba.conf', async () => {
    const mockDbRow = {
      id: 'db-uuid-11112222',
      ownerId: 'user-1',
      name: 'shop_db',
      type: 'POSTGRES',
      engineVersion: '16',
      status: 'ACTIVE',
      publicAccess: false,
      host: 'semay-db-shop_db-1111',
      port: null,
      internalHost: 'semay-db-shop_db-1111',
      internalPort: 5432,
      dbName: 'db_shop_1111',
      username: 'usr_1111',
      password: 'enc(secretpass)',
      connectionString:
        'enc(postgresql://usr_1111:secretpass@semay-db-shop_db-1111:5432/db_shop_1111)',
      internalConnectionString:
        'enc(postgresql://usr_1111:secretpass@semay-db-shop_db-1111:5432/db_shop_1111)',
      containerId: 'old-ctr-id',
      volumeName: 'semay_vol_shop_1111',
      cpuLimit: 0.5,
      memoryLimitMb: 512,
      ipWhitelist: '',
    };

    const mockPrisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue(mockDbRow),
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            Promise.resolve({ ...mockDbRow, ...data }),
          ),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    jest.spyOn(svc as any, 'findFreePort').mockResolvedValue(5512);
    jest
      .spyOn(svc as any, 'getContainerNetworks')
      .mockResolvedValue(['semay-dbnet-dbuuid11112222', 'semay-net-proj1']);
    jest
      .spyOn(svc as any, 'ensurePrivateDbNetwork')
      .mockResolvedValue('semay-dbnet-dbuuid11112222');
    const dockerSpy = jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: any) => {
        if (args[0] === 'inspect') return '/semay-db-shop_db-1111';
        if (args[0] === 'run') return 'new-ctr-id';
        return '';
      });
    const hbaSpy = jest
      .spyOn(svc, 'applyPostgresHbaRules')
      .mockResolvedValue(true);

    const updated = await svc.updateAccess('user-1', 'db-uuid-11112222', {
      publicAccess: true,
      ipWhitelist: '203.0.113.10',
    });

    expect(updated.publicAccess).toBe(true);
    expect(updated.port).toBe(5512);
    expect(updated.ipWhitelist).toBe('203.0.113.10/32');
    expect(updated.accessEnforced).toBe(true);
    expect(updated.externalConnectionString).toBe(
      'postgresql://usr_1111:secretpass@localhost:5512/db_shop_1111',
    );
    expect(updated.internalConnectionString).toBe(
      'postgresql://usr_1111:secretpass@semay-db-shop_db-1111:5432/db_shop_1111',
    );

    expect(dockerSpy).toHaveBeenCalledWith(['rm', '-f', 'old-ctr-id']);
    expect(dockerSpy).toHaveBeenCalledWith([
      'network',
      'connect',
      'semay-net-proj1',
      'new-ctr-id',
    ]);
    expect(hbaSpy).toHaveBeenCalledWith('new-ctr-id', {
      dbName: 'db_shop_1111',
      username: 'usr_1111',
      password: 'secretpass',
      publicAccess: true,
      ipWhitelist: '203.0.113.10/32',
    });
  });

  it('prevents attaching another user project and injects internalConnectionString privately', async () => {
    const mockDbRow = {
      id: 'db-1',
      ownerId: 'user-1',
      type: 'POSTGRES',
      dbName: 'db_shop',
      username: 'usr_shop',
      password: 'enc(pw)',
      publicAccess: false,
      ipWhitelist: '',
      internalHost: 'semay-db-shop',
      internalPort: 5432,
      internalConnectionString:
        'enc(postgresql://usr_shop:pw@semay-db-shop:5432/db_shop)',
      containerId: 'db-ctr-1',
    };

    const envUpsert = jest.fn().mockResolvedValue({});
    const mockPrisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue(mockDbRow),
      },
      project: {
        findFirst: jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({
          id: 'proj-own',
          name: 'online-shop',
          ownerId: 'user-1',
        }),
      },
      environmentVariable: {
        upsert: envUpsert,
        findFirst: jest.fn().mockResolvedValue(null),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    jest.spyOn(svc as any, 'execDockerArgs').mockResolvedValue('');
    const hbaSpy = jest
      .spyOn(svc, 'applyPostgresHbaRules')
      .mockResolvedValue(true);

    // 1. Unauthorized foreign project rejected
    await expect(
      svc.attachToProject('user-1', 'db-1', 'foreign-proj'),
    ).rejects.toThrow(NotFoundException);

    // 2. Authorized project receives internal private URI and updated pg_hba rules
    const attached = await svc.attachToProject('user-1', 'db-1', 'proj-own');
    expect(attached.success).toBe(true);
    expect(attached.networkIsolated).toBe(true);
    expect(attached.overwroteExisting).toBe(false);
    expect(attached.message).toMatch(/Redeploy the project to apply/);
    expect(envUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          key: 'DATABASE_URL',
          value: 'enc(postgresql://usr_shop:pw@semay-db-shop:5432/db_shop)',
          isSecret: true,
        }),
        update: expect.objectContaining({ isSecret: true }),
      }),
    );
    expect(hbaSpy).toHaveBeenCalledTimes(1);
  });

  it('connects pre-attached projects when async provisionContainer finishes starting the DB container', async () => {
    const mockPrisma = {
      databaseInstance: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'db-async-1',
          ownerId: 'user-1',
          organizationId: 'org-1',
          internalHost: 'semay-db-shop_async',
        }),
        update: jest
          .fn()
          .mockResolvedValue({ id: 'db-async-1', status: 'ACTIVE' }),
      },
      project: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'proj-early-1',
            envVars: [
              {
                value:
                  'enc(postgresql://usr:pw@semay-db-shop_async:5432/db_shop)',
              },
            ],
          },
        ]),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    jest
      .spyOn(svc as any, 'ensurePrivateDbNetwork')
      .mockResolvedValue('semay-dbnet-dbasync1');
    const dockerSpy = jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: any) => {
        if (args[0] === 'run') return 'async-ctr-123';
        return '';
      });
    jest.spyOn(svc, 'applyPostgresHbaRules').mockResolvedValue(true);

    await (svc as any).provisionContainer('db-async-1', 'POSTGRES', {
      containerName: 'semay-db-shop_async',
      volumeName: 'semay-vol-shop',
      engineImage: 'postgres:16-alpine',
      publicAccess: false,
      hostPort: null,
      internalPort: 5432,
      dbName: 'db_shop',
      username: 'usr',
      password: 'pw',
      cpuLimit: 0.5,
      memoryLimitMb: 512,
      ipWhitelist: '',
    });

    expect(dockerSpy).toHaveBeenCalledWith([
      'network',
      'connect',
      'semay-net-proj-early-1',
      'async-ctr-123',
    ]);
  });

  it('uses clean pg_dump / --no-tablespaces mysqldump / real redis-cli SAVE backups and validates Redis restore magic header', async () => {
    const dbRows: Record<string, any> = {
      pg: {
        id: 'db-pg',
        ownerId: 'user-1',
        name: 'shop_pg',
        type: 'POSTGRES',
        status: 'ACTIVE',
        containerId: 'ctr-pg',
        username: 'usr_pg',
        password: 'enc(pw)',
        dbName: 'db_pg',
      },
      my: {
        id: 'db-my',
        ownerId: 'user-1',
        name: 'shop_my',
        type: 'MYSQL',
        status: 'ACTIVE',
        containerId: 'ctr-my',
        username: 'usr_my',
        password: 'enc(pw)',
        dbName: 'db_my',
      },
      rd: {
        id: 'db-rd',
        ownerId: 'user-1',
        name: 'shop_rd',
        type: 'REDIS',
        status: 'ACTIVE',
        containerId: 'ctr-rd',
        username: 'default',
        password: 'enc(pw)',
        dbName: '0',
        volumeName: 'vol_rd',
      },
      stopped: {
        id: 'db-stopped',
        ownerId: 'user-1',
        name: 'shop_stopped',
        type: 'POSTGRES',
        status: 'SUSPENDED',
        containerId: 'ctr-stopped',
        password: 'enc(pw)',
      },
    };

    const mockPrisma = {
      databaseInstance: {
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(
            Object.values(dbRows).find((r) => r.id === where.id) || null,
          ),
        ),
        update: jest.fn().mockResolvedValue({}),
      },
      databaseBackup: {
        create: jest.fn(({ data }) => Promise.resolve({ id: 'bk-1', ...data })),
        findFirst: jest.fn().mockResolvedValue({
          id: 'bk-bad',
          databaseId: 'db-rd',
          storageKey: 'bad.rdb',
        }),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    (svc as any).s3 = {
      send: jest.fn().mockImplementation(async (cmd: any) => {
        if (cmd.constructor?.name === 'GetObjectCommand') {
          return { Body: [Buffer.from('REDIS_SNAPSHOT')] };
        }
        return {};
      }),
    };
    const dockerArgsSpy = jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockResolvedValue('OK');
    const dockerBufSpy = jest
      .spyOn(svc as any, 'execDockerArgsBuffer')
      .mockResolvedValue(Buffer.from('REDIS0011realrdb'));
    jest.spyOn(svc as any, 'execDockerArgsWithInput').mockResolvedValue('');

    await expect(svc.createBackup('user-1', 'db-stopped')).rejects.toThrow(
      BadRequestException,
    );

    await svc.createBackup('user-1', 'db-pg');
    expect(dockerBufSpy).toHaveBeenCalledWith([
      'exec',
      '-e',
      'PGPASSWORD=pw',
      'ctr-pg',
      'pg_dump',
      '--clean',
      '--if-exists',
      '--no-owner',
      '-U',
      'usr_pg',
      'db_pg',
    ]);

    await svc.createBackup('user-1', 'db-my');
    expect(dockerBufSpy).toHaveBeenCalledWith([
      'exec',
      'ctr-my',
      'mysqldump',
      '--no-tablespaces',
      '-uusr_my',
      '-ppw',
      'db_my',
    ]);

    await svc.createBackup('user-1', 'db-rd');
    expect(dockerArgsSpy).toHaveBeenCalledWith([
      'exec',
      '-e',
      'REDISCLI_AUTH=pw',
      'ctr-rd',
      'redis-cli',
      'SAVE',
    ]);
    expect(dockerBufSpy).toHaveBeenCalledWith([
      'exec',
      'ctr-rd',
      'cat',
      '/data/dump.rdb',
    ]);

    // Rejects mocked/corrupted Redis snapshot on restore
    await expect(
      svc.restoreBackup('user-1', 'db-rd', 'bk-bad'),
    ).rejects.toThrow(BadRequestException);
  });

  it('binds non-Postgres public ports to 127.0.0.1 when whitelist is empty and rejects unsupported CIDR lists', async () => {
    const redisRow = {
      id: 'db-redis-1',
      ownerId: 'user-1',
      name: 'cache',
      type: 'REDIS',
      engineVersion: '7',
      status: 'ACTIVE',
      publicAccess: false,
      host: 'semay-db-cache',
      port: null,
      internalHost: 'semay-db-cache',
      internalPort: 6379,
      dbName: '0',
      username: 'default',
      password: 'enc(pw)',
      connectionString: 'enc(redis://:pw@semay-db-cache:6379)',
      internalConnectionString: 'enc(redis://:pw@semay-db-cache:6379)',
      volumeName: 'semay_vol_cache',
      containerId: 'ctr-redis-1',
      ipWhitelist: '',
      cpuLimit: 0.5,
      memoryLimitMb: 512,
    };

    const mockPrisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue(redisRow),
        update: jest.fn(({ data }) =>
          Promise.resolve({ ...redisRow, ...data }),
        ),
      },
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, mockBilling);
    jest.spyOn(svc as any, 'findFreePort').mockResolvedValue(6401);
    jest.spyOn(svc as any, 'getContainerNetworks').mockResolvedValue([]);
    jest
      .spyOn(svc as any, 'ensurePrivateDbNetwork')
      .mockResolvedValue('semay-dbnet-dbredis1');
    const dockerSpy = jest
      .spyOn(svc as any, 'execDockerArgs')
      .mockImplementation(async (args: any) => {
        if (args[0] === 'inspect') return '/semay-db-cache';
        if (args[0] === 'run') return 'ctr-redis-2';
        return '';
      });

    // External IP CIDR rejected for non-Postgres
    await expect(
      svc.updateAccess('user-1', 'db-redis-1', {
        publicAccess: true,
        ipWhitelist: '203.0.113.10',
      }),
    ).rejects.toThrow(BadRequestException);

    // Public access with empty whitelist binds strictly to loopback 127.0.0.1
    const res = await svc.updateAccess('user-1', 'db-redis-1', {
      publicAccess: true,
      ipWhitelist: '',
    });
    expect(res.host).toBe('127.0.0.1');
    const runCall = dockerSpy.mock.calls.find(
      (c: any) => Array.isArray(c[0]) && c[0][0] === 'run',
    )?.[0] as string[];
    expect(runCall).toContain('127.0.0.1:6401:6379');
  });

  it('enforces workspace billing plan limits on updateResources', async () => {
    const mockPrisma = {
      databaseInstance: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'db-resize-1',
          ownerId: 'user-1',
          organizationId: 'org-1',
          cpuLimit: 0.5,
          memoryLimitMb: 512,
          containerId: null,
        }),
        update: jest.fn(({ data }) =>
          Promise.resolve({ id: 'db-resize-1', ...data }),
        ),
      },
    } as any;

    const strictBilling = {
      assertCanCreateDatabase: jest.fn().mockResolvedValue(undefined),
      assertProjectResourceLimits: jest
        .fn()
        .mockRejectedValueOnce(
          new ForbiddenException('Exceeds Free plan limit'),
        )
        .mockResolvedValueOnce(undefined),
    } as any;

    const svc = new DatabasesService(mockPrisma, mockEncryption, strictBilling);

    await expect(
      svc.updateResources('user-1', 'db-resize-1', 4.0, 8192, 'org-1'),
    ).rejects.toThrow(ForbiddenException);
    expect(mockPrisma.databaseInstance.update).not.toHaveBeenCalled();

    const ok = await svc.updateResources(
      'user-1',
      'db-resize-1',
      1.0,
      1024,
      'org-1',
    );
    expect(strictBilling.assertProjectResourceLimits).toHaveBeenLastCalledWith(
      'user-1',
      1024,
      1.0,
      'org-1',
    );
    expect(ok.cpuLimit).toBe(1.0);
    expect(ok.memoryLimitMb).toBe(1024);
  });
});
