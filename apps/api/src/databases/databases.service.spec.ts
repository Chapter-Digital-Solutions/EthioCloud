import { BadRequestException, NotFoundException } from '@nestjs/common';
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
    expect(envUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          key: 'DATABASE_URL',
          value: 'enc(postgresql://usr_shop:pw@semay-db-shop:5432/db_shop)',
        }),
      }),
    );
    expect(hbaSpy).toHaveBeenCalledTimes(1);
  });
});
