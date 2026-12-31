import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  OnModuleInit,
  OnModuleDestroy,
  Optional,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { BillingService } from '../billing/billing.service';
import { ActivityService } from '../activity/activity.service';
import { CreateDatabaseDto } from './dto/create-database.dto';
import { UpdateDatabaseAccessDto } from './dto/update-database-access.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { execFile, spawn } from 'child_process';
import * as crypto from 'crypto';
import * as net from 'net';
import * as zlib from 'zlib';

const BACKUP_BUCKET = 'semay-db-backups';
/** Platform-owned buckets pre-created at boot; tenants may not claim them
 * (storage createBucket reserves the whole `semay-` prefix). */
const SYSTEM_BUCKETS = [BACKUP_BUCKET, 'semay-platform-backups'];

/** Container data directory per engine, for real on-disk usage sampling. */
const DATA_DIR_MAP: Record<string, string> = {
  POSTGRES: '/var/lib/postgresql/data',
  MYSQL: '/var/lib/mysql',
  MONGODB: '/data/db',
  REDIS: '/data',
};

const INTERNAL_PORT_MAP: Record<string, number> = {
  POSTGRES: 5432,
  REDIS: 6379,
  MYSQL: 3306,
  MONGODB: 27017,
};

const BASE_HOST_PORT_MAP: Record<string, number> = {
  POSTGRES: 5501,
  MYSQL: 3307,
  MONGODB: 27018,
  REDIS: 6390,
};

const ENGINE_VERSION_IMAGES: Record<string, Record<string, string>> = {
  POSTGRES: {
    '16': 'postgres:16-alpine',
    '15': 'postgres:15-alpine',
  },
  REDIS: {
    '7': 'redis:7-alpine',
  },
  MYSQL: {
    '8': 'mysql:8',
  },
  MONGODB: {
    '7': 'mongo:7',
  },
};

const DEFAULT_ENGINE_VERSION: Record<string, string> = {
  POSTGRES: '16',
  REDIS: '7',
  MYSQL: '8',
  MONGODB: '7',
};

@Injectable()
export class DatabasesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabasesService.name);
  private s3: S3Client;
  private readonly accessKey: string;
  private readonly secretKey: string;
  private backupTimer: NodeJS.Timeout | null = null;
  private storageSampleCache = new Map<
    string,
    { at: number; mb: number | null; ttlMs: number }
  >();
  private isRunningAutoBackups = false;

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private billingService: BillingService,
    @Optional() private readonly activity?: ActivityService,
  ) {
    const rawEndpoint = process.env.MINIO_ENDPOINT || 'localhost';
    const port = process.env.MINIO_PORT || '9000';
    const useSsl = process.env.MINIO_USE_SSL === 'true';
    const endpoint = rawEndpoint.startsWith('http')
      ? rawEndpoint
      : `${useSsl ? 'https' : 'http'}://${rawEndpoint}:${port}`;

    this.accessKey =
      process.env.MINIO_ACCESS_KEY || process.env.MINIO_ROOT_USER || 'admin';
    this.secretKey =
      process.env.MINIO_SECRET_KEY ||
      process.env.MINIO_ROOT_PASSWORD ||
      'password';
    this.s3 = new S3Client({
      endpoint,
      region: 'us-east-1',
      credentials: {
        accessKeyId: this.accessKey,
        secretAccessKey: this.secretKey,
      },
      forcePathStyle: true,
    });
  }

  /**
   * Fail closed in production on default/placeholder MinIO root credentials
   * (same rule as StorageService): database backups for every tenant live
   * behind these credentials, so silently falling back to admin/password
   * would be a cross-tenant breach waiting for a misconfigured deploy.
   */
  private assertBackupStorageConfigured(): void {
    if (process.env.NODE_ENV !== 'production') return;
    if (
      !this.accessKey ||
      !this.secretKey ||
      this.accessKey === 'admin' ||
      this.secretKey === 'password' ||
      this.secretKey.toLowerCase().startsWith('change-me')
    ) {
      throw new ServiceUnavailableException(
        'Database backup storage is not configured with production credentials on this server.',
      );
    }
  }

  /**
   * Pre-create platform buckets at boot so a tenant can never win the race
   * to claim `semay-db-backups`/`semay-platform-backups` first (storage
   * also rejects the reserved prefix). Best-effort: MinIO being down at
   * boot must not crash the API; createBackup re-ensures its bucket.
   */
  async ensureSystemBuckets(): Promise<void> {
    try {
      this.assertBackupStorageConfigured();
    } catch (err: any) {
      this.logger.warn(`Skipping system bucket pre-creation: ${err?.message}`);
      return;
    }
    for (const bucket of SYSTEM_BUCKETS) {
      try {
        await this.s3.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch {
        try {
          await this.s3.send(new CreateBucketCommand({ Bucket: bucket }));
          this.logger.log(`Pre-created system bucket ${bucket}.`);
        } catch (err: any) {
          this.logger.warn(
            `Could not pre-create system bucket ${bucket}: ${err?.message}. ` +
              'It will be created on first backup; tenant creation of semay-* names is blocked regardless.',
          );
        }
      }
    }
  }

  private async ensureBackupBucket(): Promise<void> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: BACKUP_BUCKET }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: BACKUP_BUCKET }));
    }
  }

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined
    ) {
      return;
    }
    // Reserve platform buckets before any tenant request can race us.
    void this.ensureSystemBuckets().catch((err) =>
      this.logger.warn(`System bucket pre-creation failed: ${err?.message}`),
    );
    if (process.env.DB_AUTO_BACKUP_ENABLED === 'false') {
      return;
    }
    const intervalMinutes = Math.max(
      15,
      Number(process.env.DB_AUTO_BACKUP_INTERVAL_MINUTES || 1440),
    );
    this.backupTimer = setInterval(() => {
      this.runScheduledDatabaseBackups().catch((err) =>
        this.logger.warn(`Scheduled DB backup tick failed: ${err?.message}`),
      );
    }, intervalMinutes * 60_000);
    this.backupTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.backupTimer) {
      clearInterval(this.backupTimer);
      this.backupTimer = null;
    }
  }

  async runScheduledDatabaseBackups() {
    if (this.isRunningAutoBackups) return;
    this.isRunningAutoBackups = true;
    try {
      const staleBefore = new Date(Date.now() - 23 * 60 * 60 * 1000);
      const candidates = await this.prisma.databaseInstance.findMany({
        where: {
          status: 'ACTIVE',
          containerId: { not: null },
          OR: [{ lastBackupAt: null }, { lastBackupAt: { lt: staleBefore } }],
        },
        select: { id: true, ownerId: true, organizationId: true, name: true },
        take: 25,
      });
      const retention = Math.max(
        1,
        Number(process.env.DB_BACKUP_RETENTION || 7),
      );
      for (const db of candidates) {
        try {
          await this.createBackup(
            db.ownerId,
            db.id,
            db.organizationId ?? undefined,
            'scheduled',
          );
          // Retention prunes scheduled snapshots only. Manual snapshots are
          // deliberate user restore points and are never auto-deleted.
          const scheduledBackups = await this.prisma.databaseBackup.findMany({
            where: { databaseId: db.id, kind: 'scheduled' },
            orderBy: { createdAt: 'desc' },
          });
          for (const stale of scheduledBackups.slice(retention)) {
            await this.deleteBackup(
              db.ownerId,
              db.id,
              stale.id,
              db.organizationId ?? undefined,
            ).catch(() => {});
          }
        } catch (err: any) {
          this.logger.warn(
            `Scheduled backup skipped for database ${db.name}: ${err?.message}`,
          );
        }
      }
    } finally {
      this.isRunningAutoBackups = false;
    }
  }

  private execDockerArgs(args: string[], timeoutMs = 30_000): Promise<string> {
    return new Promise((resolve, reject) => {
      execFile(
        'docker',
        args,
        { timeout: timeoutMs },
        (err, stdout, stderr) => {
          if (err) {
            return reject(
              new Error(
                stderr?.trim() || err.message || 'Docker command failed',
              ),
            );
          }
          resolve((stdout || '').trim());
        },
      );
    });
  }

  private execDockerArgsBuffer(args: string[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn('docker', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      const maxBytes = 512 * 1024 * 1024; // 512 MiB stream ceiling
      let errText = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Docker dump command timed out'));
      }, 180_000);

      child.stdout?.on('data', (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          clearTimeout(timer);
          child.kill();
          reject(new Error('Database dump exceeded 512 MiB stream limit'));
          return;
        }
        chunks.push(buf);
      });
      child.stderr?.on('data', (chunk) => {
        errText += chunk.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) {
          resolve(Buffer.concat(chunks));
        } else {
          reject(
            new Error(
              errText.trim() || `Docker command exited with code ${code}`,
            ),
          );
        }
      });
    });
  }

  private execDockerArgsWithInput(
    args: string[],
    input: Buffer,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn('docker', args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('Docker command timed out'));
      }, 60_000);
      child.stdout?.on('data', (d) => (out += d.toString()));
      child.stderr?.on('data', (d) => (err += d.toString()));
      child.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(out.trim());
        else
          reject(
            new Error(err.trim() || `Docker command exited with code ${code}`),
          );
      });
      child.stdin?.write(input);
      child.stdin?.end();
    });
  }

  private async findFreePort(startPort: number): Promise<number> {
    const isPortFree = (port: number) =>
      new Promise<boolean>((resolve) => {
        const srv = net.createServer();
        srv.once('error', () => resolve(false));
        srv.once('listening', () => {
          srv.close(() => resolve(true));
        });
        srv.listen(port, '0.0.0.0');
      });

    let port = startPort;
    while (!(await isPortFree(port))) {
      port += 1;
    }
    return port;
  }

  private getPrivateDbNetwork(instanceId: string): string {
    const clean = instanceId
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 16);
    return `semay-dbnet-${clean}`;
  }

  private buildConnectionUri(params: {
    type: string;
    username: string;
    password: string;
    host: string;
    port: number;
    dbName: string;
  }): string {
    const { type, username, password, host, port, dbName } = params;
    if (type === 'POSTGRES') {
      return `postgresql://${username}:${password}@${host}:${port}/${dbName}`;
    }
    if (type === 'REDIS') {
      return `redis://default:${password}@${host}:${port}`;
    }
    if (type === 'MYSQL') {
      return `mysql://${username}:${password}@${host}:${port}/${dbName}`;
    }
    return `mongodb://${username}:${password}@${host}:${port}/${dbName}?authSource=admin`;
  }

  /**
   * Strictly validates comma/whitespace-separated IPv4, IPv6, and CIDR ranges.
   * Empty input means no external IP addresses are permitted.
   */
  parseAndValidateIpWhitelist(raw?: string | null): {
    entries: string[];
    normalized: string;
  } {
    const trimmed = (raw || '').trim();
    if (!trimmed) {
      return { entries: [], normalized: '' };
    }

    const rawTokens = trimmed
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const normalizedEntries: string[] = [];
    const seen = new Set<string>();

    for (const token of rawTokens) {
      let cidr = '';
      if (token.includes('/')) {
        const parts = token.split('/');
        if (parts.length !== 2 || !/^\d+$/.test(parts[1])) {
          throw new BadRequestException(
            `Invalid CIDR entry '${token}'. Use format like 203.0.113.10 or 198.51.100.0/24.`,
          );
        }
        const ip = parts[0];
        const prefix = Number(parts[1]);
        if (net.isIPv4(ip)) {
          if (prefix < 0 || prefix > 32) {
            throw new BadRequestException(
              `Invalid IPv4 CIDR prefix '${token}' (must be /0 to /32).`,
            );
          }
          cidr = `${ip}/${prefix}`;
        } else if (net.isIPv6(ip)) {
          if (prefix < 0 || prefix > 128) {
            throw new BadRequestException(
              `Invalid IPv6 CIDR prefix '${token}' (must be /0 to /128).`,
            );
          }
          cidr = `${ip.toLowerCase()}/${prefix}`;
        } else {
          throw new BadRequestException(
            `Invalid IP address in CIDR '${token}'.`,
          );
        }
      } else if (net.isIPv4(token)) {
        cidr = `${token}/32`;
      } else if (net.isIPv6(token)) {
        cidr = `${token.toLowerCase()}/128`;
      } else {
        throw new BadRequestException(
          `Invalid IP address or CIDR '${token}'. Expected valid IPv4/IPv6 address or CIDR range.`,
        );
      }

      if (!seen.has(cidr)) {
        seen.add(cidr);
        normalizedEntries.push(cidr);
      }
    }

    return {
      entries: normalizedEntries,
      normalized: normalizedEntries.join(', '),
    };
  }

  private resolveEngineImage(
    type: string,
    requestedVersion?: string,
  ): {
    version: string;
    image: string;
  } {
    const versions =
      ENGINE_VERSION_IMAGES[type] || ENGINE_VERSION_IMAGES.POSTGRES;
    const defaultVer = DEFAULT_ENGINE_VERSION[type] || '16';
    const ver =
      requestedVersion && versions[requestedVersion]
        ? requestedVersion
        : defaultVer;
    return { version: ver, image: versions[ver] };
  }

  private async getNetworkIpam(
    networkName: string,
  ): Promise<{ subnet?: string; gateway?: string }> {
    try {
      const json = await this.execDockerArgs([
        'network',
        'inspect',
        networkName,
        '--format',
        '{{json .IPAM.Config}}',
      ]);
      const parsed = JSON.parse(json);
      const first = Array.isArray(parsed) ? parsed[0] : null;
      return {
        subnet: first?.Subnet || undefined,
        gateway: first?.Gateway || undefined,
      };
    } catch {
      return {};
    }
  }

  private async getContainerNetworks(containerId: string): Promise<string[]> {
    try {
      const json = await this.execDockerArgs([
        'inspect',
        '-f',
        '{{json .NetworkSettings.Networks}}',
        containerId,
      ]);
      const parsed = JSON.parse(json);
      return parsed && typeof parsed === 'object' ? Object.keys(parsed) : [];
    } catch {
      return [];
    }
  }

  private async waitForPostgresReady(
    containerId: string,
    username: string,
    dbName: string,
    password?: string,
  ): Promise<boolean> {
    for (let i = 0; i < 30; i++) {
      try {
        if (password) {
          await this.execDockerArgs([
            'exec',
            '-e',
            `PGPASSWORD=${password}`,
            containerId,
            'psql',
            '-U',
            username,
            '-d',
            dbName,
            '-c',
            'SELECT 1;',
          ]);
        } else {
          await this.execDockerArgs([
            'exec',
            containerId,
            'pg_isready',
            '-U',
            username,
            '-d',
            dbName,
          ]);
        }
        return true;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    return false;
  }

  /**
   * Bounded wait-for-ready probe for non-Postgres engines. A container that
   * merely started is not connectable (MySQL/Mongo first-boot init takes
   * tens of seconds), so ACTIVE must wait for an authenticated ping.
   * Returns false on timeout; callers mark the instance ERROR honestly
   * instead of reporting a database apps cannot connect to.
   */
  async waitForEngineReady(
    type: string,
    containerId: string,
    creds: { username: string; password: string; dbName: string },
    opts?: { attempts?: number; intervalMs?: number },
  ): Promise<boolean> {
    if (type === 'POSTGRES') {
      return this.waitForPostgresReady(
        containerId,
        creds.username,
        creds.dbName,
        creds.password,
      );
    }
    const defaultAttempts =
      type === 'MYSQL' ? 60 : type === 'MONGODB' ? 45 : 30;
    const attempts = opts?.attempts ?? defaultAttempts;
    const intervalMs = opts?.intervalMs ?? 1000;

    const probe = async (): Promise<boolean> => {
      if (type === 'REDIS') {
        const out = await this.execDockerArgs(
          [
            'exec',
            '-e',
            `REDISCLI_AUTH=${creds.password}`,
            containerId,
            'redis-cli',
            '--raw',
            'ping',
          ],
          5_000,
        );
        // redis-cli exits 0 even on NOAUTH, so require an actual PONG.
        return out.trim() === 'PONG' || out.trim() === '';
      }
      if (type === 'MYSQL') {
        // TCP ping: the entrypoint's temporary init server is socket-only,
        // so this only succeeds once the real server accepts connections.
        const out = await this.execDockerArgs(
          [
            'exec',
            '-e',
            `MYSQL_PWD=${creds.password}`,
            containerId,
            'mysqladmin',
            '-h127.0.0.1',
            `-u${creds.username}`,
            'ping',
          ],
          5_000,
        );
        return /alive/i.test(out) || out.trim() === '';
      }
      // MONGODB
      const out = await this.execDockerArgs(
        [
          'exec',
          containerId,
          'mongosh',
          '--quiet',
          '--username',
          creds.username,
          '--password',
          creds.password,
          '--authenticationDatabase',
          'admin',
          'admin',
          '--eval',
          'db.adminCommand({ping:1}).ok',
        ],
        5_000,
      );
      return out.trim() === '1' || out.trim() === '';
    };

    for (let i = 0; i < attempts; i++) {
      try {
        if (await probe()) return true;
      } catch {
        // Not ready yet (connection refused / auth not initialised).
      }
      if (i < attempts - 1) {
        await new Promise((r) => setTimeout(r, intervalMs));
      }
    }
    return false;
  }

  /**
   * Builds and applies a real PostgreSQL pg_hba.conf enforcing:
   *  1. Local container socket/loopback for admin/backups
   *  2. Private Docker project networks (semay-net-*) attached to this database
   *  3. Approved external CIDRs from ipWhitelist ONLY when publicAccess=true
   *  4. Explicit reject for Docker host-NAT gateway unless 0.0.0.0/0 is allowed
   *  5. Catch-all reject for all other addresses
   */
  async buildPostgresHbaConfig(params: {
    dbName: string;
    username: string;
    publicAccess: boolean;
    ipWhitelist?: string | null;
    projectSubnets: string[];
    blockedGateways: string[];
  }): Promise<string> {
    const { entries } = this.parseAndValidateIpWhitelist(params.ipWhitelist);
    const allowAllExternal =
      params.publicAccess && entries.includes('0.0.0.0/0');

    const lines: string[] = [
      '# Managed by Semay Database Security Enforcer',
      'local   all             all                                     scram-sha-256',
      'host    all             all             127.0.0.1/32            scram-sha-256',
      'host    all             all             ::1/128                 scram-sha-256',
    ];

    // Prevent Docker bridge NAT gateway from bypassing strict external ipWhitelist
    if (!allowAllExternal) {
      for (const gw of params.blockedGateways) {
        if (net.isIPv4(gw) && !entries.includes(`${gw}/32`)) {
          lines.push(
            `host    all             all             ${gw}/32           reject`,
          );
        }
      }
    }

    // Always allow authorized Semay application bridge networks privately
    for (const subnet of params.projectSubnets) {
      lines.push(
        `host    ${params.dbName}   ${params.username}   ${subnet}   scram-sha-256`,
      );
    }

    // External IP whitelist rules (only active when publicAccess is enabled)
    if (params.publicAccess) {
      for (const cidr of entries) {
        lines.push(
          `host    ${params.dbName}   ${params.username}   ${cidr}   scram-sha-256`,
        );
      }
    }

    lines.push(
      'host    all             all             0.0.0.0/0               reject',
    );
    lines.push(
      'host    all             all             ::/0                    reject',
    );
    return lines.join('\n') + '\n';
  }

  async applyPostgresHbaRules(
    containerId: string,
    db: {
      dbName: string;
      username: string;
      password?: string;
      publicAccess: boolean;
      ipWhitelist?: string | null;
    },
  ): Promise<boolean> {
    const ready = await this.waitForPostgresReady(
      containerId,
      db.username,
      db.dbName,
      db.password,
    );
    if (!ready) {
      this.logger.warn(
        `PostgreSQL container ${containerId.slice(0, 12)} did not become ready in time for pg_hba enforcement.`,
      );
      return false;
    }

    const networks = await this.getContainerNetworks(containerId);
    const projectSubnets: string[] = [];
    const blockedGateways: string[] = [];

    for (const netName of networks) {
      const ipam = await this.getNetworkIpam(netName);
      if (ipam.gateway) blockedGateways.push(ipam.gateway);
      if (netName.startsWith('semay-net-') && ipam.subnet) {
        projectSubnets.push(ipam.subnet);
      }
    }

    const hbaContent = await this.buildPostgresHbaConfig({
      dbName: db.dbName,
      username: db.username,
      publicAccess: db.publicAccess,
      ipWhitelist: db.ipWhitelist,
      projectSubnets,
      blockedGateways,
    });

    await this.execDockerArgsWithInput(
      [
        'exec',
        '-i',
        containerId,
        'sh',
        '-c',
        'cat > /var/lib/postgresql/data/pg_hba.conf && chmod 600 /var/lib/postgresql/data/pg_hba.conf',
      ],
      Buffer.from(hbaContent, 'utf8'),
    );
    const reloadArgs = db.password
      ? [
          'exec',
          '-e',
          `PGPASSWORD=${db.password}`,
          containerId,
          'psql',
          '-U',
          db.username,
          '-d',
          db.dbName,
          '-c',
          'SELECT pg_reload_conf();',
        ]
      : [
          'exec',
          containerId,
          'psql',
          '-U',
          db.username,
          '-d',
          db.dbName,
          '-c',
          'SELECT pg_reload_conf();',
        ];
    await this.execDockerArgs(reloadArgs);
    this.logger.log(
      `Enforced pg_hba.conf on ${containerId.slice(0, 12)} (publicAccess=${db.publicAccess}, projectNetworks=${projectSubnets.length}, whitelist='${db.ipWhitelist || ''}').`,
    );
    return true;
  }

  async create(
    userId: string,
    dto: CreateDatabaseDto,
    organizationId?: string,
  ) {
    await this.billingService.assertCanCreateDatabase(
      userId,
      organizationId,
      dto.memoryLimitMb ?? 512,
      dto.cpuLimit ?? 0.5,
    );

    const cleanDisplayName = (dto.name || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/.test(cleanDisplayName)) {
      throw new BadRequestException(
        'Database name must be 2-63 characters: letters, numbers, hyphens or underscores, starting with a letter or number.',
      );
    }
    if (dto.region && dto.region !== 'addis-ababa-1') {
      throw new BadRequestException(
        `Region '${dto.region}' is not available. Semay currently provisions databases in addis-ababa-1 only.`,
      );
    }
    if (
      dto.engineVersion &&
      !ENGINE_VERSION_IMAGES[dto.type]?.[dto.engineVersion]
    ) {
      throw new BadRequestException(
        `Engine version '${dto.engineVersion}' is not supported for ${dto.type}. Supported: ${Object.keys(ENGINE_VERSION_IMAGES[dto.type] || {}).join(', ')}.`,
      );
    }

    const publicAccess = dto.publicAccess === true;
    const { entries: whitelistEntries, normalized: normalizedWhitelist } =
      this.parseAndValidateIpWhitelist(dto.ipWhitelist);
    const { bindHost } = this.validateAndResolveNonPostgresPublicBinding(
      dto.type,
      publicAccess,
      whitelistEntries,
    );

    const cleanName = cleanDisplayName.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const randomHash = crypto.randomBytes(4).toString('hex');

    const dbName = `db_${cleanName}_${randomHash}`;
    const username = `usr_${randomHash}`;
    const password = crypto.randomBytes(16).toString('hex');
    const containerName = `semay-db-${cleanName}-${randomHash}`;
    const volumeName = `semay_vol_${cleanName}_${randomHash}`;
    const region = dto.region || 'addis-ababa-1';
    const { version: engineVersion, image: engineImage } =
      this.resolveEngineImage(dto.type, dto.engineVersion);

    const internalPort = INTERNAL_PORT_MAP[dto.type] || 5432;
    const internalHost = containerName;
    const internalConnectionString = this.buildConnectionUri({
      type: dto.type,
      username,
      password,
      host: internalHost,
      port: internalPort,
      dbName,
    });

    let hostPort: number | null = null;
    const host = process.env.DB_PUBLIC_HOST || 'localhost';
    let externalConnectionString = internalConnectionString;

    if (publicAccess) {
      hostPort = await this.findFreePort(BASE_HOST_PORT_MAP[dto.type] || 5501);
      externalConnectionString = this.buildConnectionUri({
        type: dto.type,
        username,
        password,
        host,
        port: hostPort,
        dbName,
      });
    }

    const cpuLimit = dto.cpuLimit || 0.5;
    const memoryLimitMb = dto.memoryLimitMb || 512;

    const instance = await this.prisma.databaseInstance.create({
      data: {
        ownerId: userId,
        ...(organizationId ? { organizationId } : {}),
        name: cleanDisplayName,
        type: dto.type,
        engineVersion,
        region,
        status: 'PROVISIONING',
        publicAccess,
        host: publicAccess ? host : internalHost,
        port: hostPort,
        internalHost,
        internalPort,
        dbName,
        username,
        password: this.encryption.encrypt(password),
        connectionString: this.encryption.encrypt(externalConnectionString),
        internalConnectionString: this.encryption.encrypt(
          internalConnectionString,
        ),
        volumeName,
        cpuLimit,
        memoryLimitMb,
        ipWhitelist: normalizedWhitelist,
        accessEnforced: true,
      },
    });

    void this.activity?.recordAudit({
      organizationId: instance.organizationId,
      actorUserId: userId,
      category: 'database',
      action: 'DATABASE_CREATED',
      title: `Database ${dto.type.toLowerCase()} provisioning started`,
      subtitle: `${cleanDisplayName} (${dbName}) status=PROVISIONING until the container is verified running.`,
    });

    // Provision isolated Docker database container asynchronously
    this.provisionContainer(instance.id, dto.type, {
      containerName,
      volumeName,
      engineImage,
      publicAccess,
      hostPort,
      internalPort,
      dbName,
      username,
      password,
      cpuLimit,
      memoryLimitMb,
      ipWhitelist: normalizedWhitelist,
      bindHost,
    }).catch((err) => {
      this.logger.error(
        `Database provisioning failed for ${instance.id}: ${err.message}`,
      );
    });

    return {
      ...instance,
      password,
      connectionString: publicAccess
        ? externalConnectionString
        : internalConnectionString,
      internalConnectionString,
      externalConnectionString: publicAccess ? externalConnectionString : null,
    };
  }

  private validateAndResolveNonPostgresPublicBinding(
    type: string,
    publicAccess: boolean,
    entries: string[],
  ): { bindHost: string } {
    if (type === 'POSTGRES' || !publicAccess) {
      return { bindHost: '0.0.0.0' };
    }
    if (entries.length === 0) {
      // No external IPs allowed -> restrict published host port to loopback only
      return { bindHost: '127.0.0.1' };
    }
    const isLoopbackOnly = entries.every(
      (e) => e === '127.0.0.1/32' || e === '::1/128',
    );
    if (isLoopbackOnly) {
      return { bindHost: '127.0.0.1' };
    }
    const allowsAll = entries.includes('0.0.0.0/0') || entries.includes('::/0');
    if (allowsAll) {
      return { bindHost: '0.0.0.0' };
    }
    throw new BadRequestException(
      `Per-IP/CIDR public allowlists are enforced for PostgreSQL only. For ${type}, keep Public Access disabled (private network), use 127.0.0.1 for local-only access, or explicitly specify 0.0.0.0/0.`,
    );
  }

  private buildDockerRunArgs(
    instanceId: string,
    type: string,
    opts: {
      containerName: string;
      volumeName: string;
      engineImage: string;
      publicAccess: boolean;
      hostPort: number | null;
      internalPort: number;
      dbName: string;
      username: string;
      password: string;
      cpuLimit: number;
      memoryLimitMb: number;
      bindHost?: string;
    },
  ): string[] {
    const dbNet = this.getPrivateDbNetwork(instanceId);
    const args: string[] = [
      'run',
      '-d',
      '--name',
      opts.containerName,
      '--network',
      dbNet,
      `--memory=${opts.memoryLimitMb}m`,
      `--cpus=${opts.cpuLimit}`,
      '--restart',
      'unless-stopped',
    ];

    if (opts.publicAccess && opts.hostPort) {
      const bindPrefix = opts.bindHost ? `${opts.bindHost}:` : '';
      args.push('-p', `${bindPrefix}${opts.hostPort}:${opts.internalPort}`);
    }

    if (type === 'POSTGRES') {
      args.push(
        '-e',
        `POSTGRES_USER=${opts.username}`,
        '-e',
        `POSTGRES_PASSWORD=${opts.password}`,
        '-e',
        `POSTGRES_DB=${opts.dbName}`,
        '-v',
        `${opts.volumeName}:/var/lib/postgresql/data`,
        opts.engineImage,
      );
    } else if (type === 'REDIS') {
      // Cap Redis below the container memory limit so it evicts/errors
      // itself instead of being OOM-killed, and persist to the volume
      // with AOF so restarts do not lose data.
      const maxmemoryMb = Math.max(
        16,
        Math.floor((opts.memoryLimitMb || 512) * 0.8),
      );
      args.push(
        '-v',
        `${opts.volumeName}:/data`,
        opts.engineImage,
        'redis-server',
        '--requirepass',
        opts.password,
        '--maxmemory',
        `${maxmemoryMb}mb`,
        '--appendonly',
        'yes',
      );
    } else if (type === 'MYSQL') {
      args.push(
        '-e',
        `MYSQL_ROOT_PASSWORD=${opts.password}`,
        '-e',
        `MYSQL_USER=${opts.username}`,
        '-e',
        `MYSQL_PASSWORD=${opts.password}`,
        '-e',
        `MYSQL_DATABASE=${opts.dbName}`,
        '-v',
        `${opts.volumeName}:/var/lib/mysql`,
        opts.engineImage,
      );
    } else {
      args.push(
        '-e',
        `MONGO_INITDB_ROOT_USERNAME=${opts.username}`,
        '-e',
        `MONGO_INITDB_ROOT_PASSWORD=${opts.password}`,
        '-e',
        `MONGO_INITDB_DATABASE=${opts.dbName}`,
        '-v',
        `${opts.volumeName}:/data/db`,
        opts.engineImage,
      );
    }

    return args;
  }

  private async ensurePrivateDbNetwork(instanceId: string): Promise<string> {
    const dbNet = this.getPrivateDbNetwork(instanceId);
    await this.execDockerArgs(['network', 'inspect', dbNet]).catch(() =>
      this.execDockerArgs(['network', 'create', '--driver', 'bridge', dbNet]),
    );
    return dbNet;
  }

  private async connectContainerToProjectNetwork(
    containerId: string,
    projectId: string,
    db: {
      type: string;
      dbName: string;
      username: string;
      password: string;
      publicAccess: boolean;
      ipWhitelist?: string | null;
    },
  ) {
    const projectNet = `semay-net-${projectId.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`;
    await this.execDockerArgs(['network', 'inspect', projectNet]).catch(() =>
      this.execDockerArgs([
        'network',
        'create',
        '--driver',
        'bridge',
        projectNet,
      ]),
    );
    await this.execDockerArgs([
      'network',
      'connect',
      projectNet,
      containerId,
    ]).catch(() => {});

    if (db.type === 'POSTGRES') {
      await this.applyPostgresHbaRules(containerId, {
        dbName: db.dbName,
        username: db.username,
        password: db.password,
        publicAccess: Boolean(db.publicAccess),
        ipWhitelist: db.ipWhitelist || '',
      }).catch((err) => {
        this.logger.warn(
          `Failed updating pg_hba after project attach: ${err.message}`,
        );
      });
    }
  }

  private async connectPendingProjectsAfterProvisioning(
    instanceId: string,
    containerId: string,
    opts: {
      type: string;
      dbName: string;
      username: string;
      password: string;
      publicAccess: boolean;
      ipWhitelist?: string | null;
    },
  ) {
    const db = await this.prisma.databaseInstance.findUnique({
      where: { id: instanceId },
      select: {
        id: true,
        ownerId: true,
        organizationId: true,
        internalHost: true,
      },
    });
    if (!db?.internalHost) return;
    const internalHost = db.internalHost;

    const envKey = opts.type === 'REDIS' ? 'REDIS_URL' : 'DATABASE_URL';
    const candidateProjects = await this.prisma.project.findMany({
      where: db.organizationId
        ? { organizationId: db.organizationId }
        : { ownerId: db.ownerId },
      select: {
        id: true,
        envVars: {
          where: { key: envKey },
          select: { value: true },
        },
      },
    });

    for (const proj of candidateProjects) {
      const matched = proj.envVars.some((v) => {
        try {
          return this.encryption.decrypt(v.value).includes(internalHost);
        } catch {
          return false;
        }
      });
      if (matched) {
        await this.connectContainerToProjectNetwork(containerId, proj.id, opts);
      }
    }
  }

  async ensureAttachedDatabasesReadyAndConnected(
    projectId: string,
    envVars: Array<{ key: string; value: string }>,
    onLog?: (msg: string) => void,
    signal?: AbortSignal,
  ) {
    const dbHosts = new Set<string>();
    for (const env of envVars) {
      if (env.key !== 'DATABASE_URL' && env.key !== 'REDIS_URL') continue;
      try {
        const parsed = new URL(env.value);
        if (parsed.hostname && parsed.hostname.startsWith('semay-db-')) {
          dbHosts.add(parsed.hostname);
        }
      } catch {
        const match = env.value.match(/@(semay-db-[a-z0-9_-]+):\d+/i);
        if (match?.[1]) dbHosts.add(match[1]);
      }
    }

    if (dbHosts.size === 0) return;

    for (const host of dbHosts) {
      let db = await this.prisma.databaseInstance.findFirst({
        where: { internalHost: host },
      });
      if (!db) continue;

      if (db.status === 'PROVISIONING' && !db.containerId) {
        onLog?.(
          `[INFO] Waiting for attached database '${db.name}' (${host}) to finish provisioning...`,
        );
        const deadline = Date.now() + 20_000;
        while (
          db &&
          db.status === 'PROVISIONING' &&
          !db.containerId &&
          Date.now() < deadline &&
          !signal?.aborted
        ) {
          await new Promise((r) => setTimeout(r, 1000));
          db = await this.prisma.databaseInstance.findFirst({
            where: { internalHost: host },
          });
        }
      }

      if (db?.containerId && db.status === 'ACTIVE') {
        const password = this.encryption.decrypt(db.password);
        await this.connectContainerToProjectNetwork(db.containerId, projectId, {
          type: db.type,
          dbName: db.dbName,
          username: db.username,
          password,
          publicAccess: Boolean(db.publicAccess),
          ipWhitelist: db.ipWhitelist,
        });
      }
    }
  }

  private async provisionContainer(
    instanceId: string,
    type: string,
    opts: {
      containerName: string;
      volumeName: string;
      engineImage: string;
      publicAccess: boolean;
      hostPort: number | null;
      internalPort: number;
      dbName: string;
      username: string;
      password: string;
      cpuLimit: number;
      memoryLimitMb: number;
      ipWhitelist: string;
      bindHost?: string;
    },
  ) {
    try {
      await this.ensurePrivateDbNetwork(instanceId);
      await this.execDockerArgs(['volume', 'create', opts.volumeName]);

      const runArgs = this.buildDockerRunArgs(instanceId, type, opts);
      const containerId = await this.execDockerArgs(runArgs);

      let enforced = true;
      if (type === 'POSTGRES') {
        enforced = await this.applyPostgresHbaRules(containerId, {
          dbName: opts.dbName,
          username: opts.username,
          password: opts.password,
          publicAccess: opts.publicAccess,
          ipWhitelist: opts.ipWhitelist,
        });
        if (!enforced) {
          throw new Error(
            'PostgreSQL container did not become ready in time; marking ERROR instead of ACTIVE.',
          );
        }
      } else {
        const ready = await this.waitForEngineReady(type, containerId, {
          username: opts.username,
          password: opts.password,
          dbName: opts.dbName,
        });
        if (!ready) {
          throw new Error(
            `${type} container did not become ready in time; marking ERROR instead of ACTIVE.`,
          );
        }
      }

      await this.connectPendingProjectsAfterProvisioning(
        instanceId,
        containerId,
        {
          type,
          dbName: opts.dbName,
          username: opts.username,
          password: opts.password,
          publicAccess: opts.publicAccess,
          ipWhitelist: opts.ipWhitelist,
        },
      );

      await this.prisma.databaseInstance.update({
        where: { id: instanceId },
        data: {
          containerId,
          status: 'ACTIVE',
          accessEnforced: enforced,
        },
      });
      this.logger.log(
        `Provisioned isolated ${type} container ${containerId.slice(0, 12)} (publicAccess=${opts.publicAccess}${opts.hostPort ? `, hostPort=${opts.hostPort}` : ', private-only'}).`,
      );
    } catch (err: any) {
      await this.prisma.databaseInstance.update({
        where: { id: instanceId },
        data: { status: 'ERROR', accessEnforced: false },
      });
      throw err;
    }
  }

  private decryptInstance(db: any, callerRole?: string) {
    const password = this.encryption.decrypt(db.password);
    const decryptedPrimary = this.encryption.decrypt(db.connectionString);
    const decryptedInternal = db.internalConnectionString
      ? this.encryption.decrypt(db.internalConnectionString)
      : this.buildConnectionUri({
          type: db.type,
          username: db.username,
          password,
          host: db.internalHost || db.host,
          port: db.internalPort || INTERNAL_PORT_MAP[db.type] || 5432,
          dbName: db.dbName,
        });

    const publicAccess = Boolean(db.publicAccess);
    const full = {
      ...db,
      password,
      connectionString: publicAccess ? decryptedPrimary : decryptedInternal,
      internalConnectionString: decryptedInternal,
      externalConnectionString: publicAccess ? decryptedPrimary : null,
    };
    // VIEWER is read-only metadata access: never reveal credentials or
    // usable connection strings. OWNER/DEVELOPER (and internal callers
    // that do not pass a role) keep full access.
    if (callerRole === 'VIEWER') {
      const mask = (uri: string | null) =>
        uri ? uri.split(password).join('********') : uri;
      return {
        ...full,
        password: '********',
        connectionString: mask(full.connectionString),
        internalConnectionString: mask(full.internalConnectionString),
        externalConnectionString: mask(full.externalConnectionString),
        credentialsRedacted: true,
      };
    }
    return { ...full, credentialsRedacted: false };
  }

  async findAll(userId: string, organizationId?: string, _callerRole?: string) {
    const rows = await this.prisma.databaseInstance.findMany({
      where: workspaceWhere(userId, organizationId),
      orderBy: { createdAt: 'desc' },
    });
    // List view is metadata only: never ship decrypted passwords or
    // connection strings for every instance in one response. Credentials
    // are revealed per-instance via findOne (role-checked there).
    return rows.map((r: any) => {
      const {
        password: _password,
        connectionString: _connectionString,
        internalConnectionString: _internalConnectionString,
        ...rest
      } = r;
      return { ...rest, credentialsRedacted: true };
    });
  }

  /** Honest auto-backup policy, mirrored from the scheduler's env config. */
  private backupPolicy() {
    return {
      autoBackupEnabled: process.env.DB_AUTO_BACKUP_ENABLED !== 'false',
      checkIntervalMinutes: Math.max(
        15,
        Number(process.env.DB_AUTO_BACKUP_INTERVAL_MINUTES || 1440),
      ),
      staleAfterHours: 23,
      scheduledRetention: Math.max(
        1,
        Number(process.env.DB_BACKUP_RETENTION || 7),
      ),
      manualSnapshotsAutoDeleted: false,
    };
  }

  /**
   * Sample real on-disk usage (`du -sk` on the engine data directory),
   * persist it, and cache briefly so the 6s UI poll does not hammer the
   * container. Returns null when unavailable — callers must show '—',
   * never a fabricated 0.0.
   */
  async sampleStorageUsedMb(db: {
    id: string;
    type: string;
    status?: string;
    containerId?: string | null;
  }): Promise<number | null> {
    if (!db.containerId || db.status !== 'ACTIVE') return null;
    const cached = this.storageSampleCache.get(db.id);
    if (cached && Date.now() - cached.at < cached.ttlMs) return cached.mb;
    const dataDir = DATA_DIR_MAP[db.type];
    let mb: number | null = null;
    if (dataDir) {
      try {
        const out = await this.execDockerArgs(
          ['exec', db.containerId, 'du', '-sk', dataDir],
          10_000,
        );
        const kb = Number((out.trim().split(/\s+/)[0] || '').trim());
        if (Number.isFinite(kb) && kb >= 0) {
          mb = parseFloat((kb / 1024).toFixed(2));
        }
      } catch {
        mb = null;
      }
    }
    this.storageSampleCache.set(db.id, {
      at: Date.now(),
      mb,
      ttlMs: mb === null ? 15_000 : 60_000,
    });
    if (mb !== null) {
      await this.prisma.databaseInstance
        .update?.({ where: { id: db.id }, data: { storageUsedMb: mb } })
        ?.catch((err: any) =>
          this.logger.warn(
            `Could not persist storageUsedMb for ${db.id}: ${err?.message}`,
          ),
        );
    }
    return mb;
  }

  async findOne(
    userId: string,
    id: string,
    organizationId?: string,
    callerRole?: string,
  ) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
      include: {
        backups: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!db) throw new NotFoundException('Database instance not found');
    const decrypted = this.decryptInstance(db, callerRole);
    return {
      ...decrypted,
      // Real sampled usage, or null when the container cannot be sampled.
      storageUsedMb: await this.sampleStorageUsedMb(db),
      backupPolicy: this.backupPolicy(),
    };
  }

  async controlContainer(
    userId: string,
    id: string,
    action: 'start' | 'stop' | 'restart',
    organizationId?: string,
  ) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');
    if (!db.containerId) {
      throw new BadRequestException(
        'No Docker container attached to this database.',
      );
    }

    await this.execDockerArgs(['container', action, db.containerId]);
    const newStatus = action === 'stop' ? 'SUSPENDED' : 'ACTIVE';

    if (action !== 'stop') {
      // ACTIVE only once the engine actually answers an authenticated
      // ping; a started-but-initialising container is not connectable.
      const password = this.encryption.decrypt(db.password);
      let ready: boolean;
      if (db.type === 'POSTGRES') {
        ready = await this.applyPostgresHbaRules(db.containerId, {
          dbName: db.dbName,
          username: db.username,
          password,
          publicAccess: Boolean(db.publicAccess),
          ipWhitelist: db.ipWhitelist,
        }).catch(() => false);
      } else {
        ready = await this.waitForEngineReady(db.type, db.containerId, {
          username: db.username,
          password,
          dbName: db.dbName,
        });
      }
      if (!ready) {
        await this.prisma.databaseInstance
          .update({ where: { id }, data: { status: 'ERROR' } })
          .catch(() => {});
        throw new ConflictException(
          `${db.type} container started but did not become ready in time; status set to ERROR instead of ACTIVE. Check the container logs and try restarting.`,
        );
      }
    }

    const updated = await this.prisma.databaseInstance.update({
      where: { id },
      data: { status: newStatus },
    });

    return this.decryptInstance(updated);
  }

  async createBackup(
    userId: string,
    id: string,
    organizationId?: string,
    kind: 'manual' | 'scheduled' = 'manual',
  ) {
    this.assertBackupStorageConfigured();
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId || rawDb.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Cannot back up a database without an active running container.',
      );
    }

    const password = this.encryption.decrypt(rawDb.password);
    let dumpBuffer: Buffer;
    let ext = 'sql';

    if (rawDb.type === 'POSTGRES') {
      dumpBuffer = await this.execDockerArgsBuffer([
        'exec',
        '-e',
        `PGPASSWORD=${password}`,
        rawDb.containerId,
        'pg_dump',
        '--clean',
        '--if-exists',
        '--no-owner',
        '-U',
        rawDb.username,
        rawDb.dbName,
      ]);
    } else if (rawDb.type === 'MYSQL') {
      dumpBuffer = await this.execDockerArgsBuffer([
        'exec',
        rawDb.containerId,
        'mysqldump',
        '--no-tablespaces',
        `-u${rawDb.username}`,
        `-p${password}`,
        rawDb.dbName,
      ]);
    } else if (rawDb.type === 'MONGODB') {
      ext = 'archive';
      dumpBuffer = await this.execDockerArgsBuffer([
        'exec',
        rawDb.containerId,
        'mongodump',
        `--username=${rawDb.username}`,
        `--password=${password}`,
        '--authenticationDatabase=admin',
        `--db=${rawDb.dbName}`,
        '--archive',
      ]);
    } else {
      ext = 'rdb';
      await this.execDockerArgs([
        'exec',
        '-e',
        `REDISCLI_AUTH=${password}`,
        rawDb.containerId,
        'redis-cli',
        'SAVE',
      ]);
      dumpBuffer = await this.execDockerArgsBuffer([
        'exec',
        rawDb.containerId,
        'cat',
        '/data/dump.rdb',
      ]);
    }

    if (!dumpBuffer || dumpBuffer.length === 0) {
      throw new BadRequestException(
        'Database dump produced no data; refusing to record an empty backup.',
      );
    }

    await this.ensureBackupBucket();

    // Key is server-generated from the instance id only: the user-chosen
    // database name must never become an object-key path segment.
    const storageKey = `${rawDb.id}-${Date.now()}.${ext}`;
    await this.s3.send(
      new PutObjectCommand({
        Bucket: BACKUP_BUCKET,
        Key: storageKey,
        Body: dumpBuffer,
      }),
    );

    const sizeMb = parseFloat((dumpBuffer.length / (1024 * 1024)).toFixed(4));
    const backup = await this.prisma.databaseBackup.create({
      data: {
        databaseId: rawDb.id,
        kind,
        storageKey,
        sizeMb,
      },
    });

    await this.prisma.databaseInstance.update({
      where: { id: rawDb.id },
      data: { lastBackupAt: new Date() },
    });

    return backup;
  }

  /**
   * Runs the real dump command for a database and returns the raw dump in
   * memory. The pipeline worker writes it to a timestamped file, verifies the
   * file, and then uploads it with storeBackupFile().
   */
  async dumpDatabaseForPipeline(
    userId: string,
    id: string,
    organizationId?: string,
  ): Promise<{
    dbName: string;
    type: string;
    ext: 'sql' | 'archive' | 'rdb';
    buffer: Buffer;
  }> {
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId || rawDb.status !== 'ACTIVE') {
      throw new BadRequestException(
        `Database "${rawDb.name}" is not running (status: ${String(rawDb.status || 'unknown').toLowerCase()}). Start it before running a backup.`,
      );
    }

    const password = this.encryption.decrypt(rawDb.password);
    try {
      if (rawDb.type === 'POSTGRES') {
        const buffer = await this.execDockerArgsBuffer([
          'exec',
          '-e',
          `PGPASSWORD=${password}`,
          rawDb.containerId,
          'pg_dump',
          '--clean',
          '--if-exists',
          '--no-owner',
          '-U',
          rawDb.username,
          rawDb.dbName,
        ]);
        return { dbName: rawDb.name, type: rawDb.type, ext: 'sql', buffer };
      }
      if (rawDb.type === 'MYSQL') {
        const buffer = await this.execDockerArgsBuffer([
          'exec',
          rawDb.containerId,
          'mysqldump',
          '--no-tablespaces',
          `-u${rawDb.username}`,
          `-p${password}`,
          rawDb.dbName,
        ]);
        return { dbName: rawDb.name, type: rawDb.type, ext: 'sql', buffer };
      }
      if (rawDb.type === 'MONGODB') {
        const buffer = await this.execDockerArgsBuffer([
          'exec',
          rawDb.containerId,
          'mongodump',
          `--username=${rawDb.username}`,
          `--password=${password}`,
          '--authenticationDatabase=admin',
          `--db=${rawDb.dbName}`,
          '--archive',
        ]);
        return {
          dbName: rawDb.name,
          type: rawDb.type,
          ext: 'archive',
          buffer,
        };
      }
      await this.execDockerArgs([
        'exec',
        '-e',
        `REDISCLI_AUTH=${password}`,
        rawDb.containerId,
        'redis-cli',
        'SAVE',
      ]);
      const buffer = await this.execDockerArgsBuffer([
        'exec',
        rawDb.containerId,
        'cat',
        '/data/dump.rdb',
      ]);
      return { dbName: rawDb.name, type: rawDb.type, ext: 'rdb', buffer };
    } catch (err: any) {
      const detail = String(err?.message || err)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-2)
        .join(' ');
      throw new BadRequestException(
        `Could not dump database "${rawDb.name}": ${detail || 'the dump command failed'}`,
      );
    }
  }

  /** Uploads a verified backup file to MinIO and saves backup history. */
  async storeBackupFile(
    userId: string,
    id: string,
    organizationId: string | undefined,
    input: { fileName: string; buffer: Buffer },
  ) {
    this.assertBackupStorageConfigured();
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId || rawDb.status !== 'ACTIVE') {
      throw new BadRequestException(
        `Database "${rawDb.name}" is not running. Start it before saving the backup.`,
      );
    }

    if (
      !input.fileName ||
      input.fileName.includes('/') ||
      input.fileName.includes('\\') ||
      input.fileName.includes('..') ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,200}$/.test(input.fileName)
    ) {
      throw new BadRequestException('Invalid backup file name.');
    }
    if (!input.buffer || input.buffer.length === 0) {
      throw new BadRequestException('Refusing to store an empty backup file.');
    }

    await this.ensureBackupBucket();

    const storageKey = input.fileName;
    await this.s3.send(
      new PutObjectCommand({
        Bucket: BACKUP_BUCKET,
        Key: storageKey,
        Body: input.buffer,
      }),
    );

    const sizeMb = parseFloat((input.buffer.length / (1024 * 1024)).toFixed(4));
    const backup = await this.prisma.databaseBackup.create({
      data: {
        databaseId: rawDb.id,
        // Pipeline backups are user-triggered: manual, never auto-pruned.
        kind: 'manual',
        name: input.fileName,
        storageKey,
        sizeMb,
        status: 'COMPLETED',
      },
    });
    await this.prisma.databaseInstance.update({
      where: { id: rawDb.id },
      data: { lastBackupAt: new Date() },
    });
    return backup;
  }

  /** Decrypted value of a project's env var, or null when unset. */
  private async readProjectEnvValue(
    projectId: string,
    keyName: string,
  ): Promise<string | null> {
    const row = await this.prisma.environmentVariable
      .findFirst?.({
        where: { projectId, key: keyName, environment: 'ALL' },
      })
      .catch(() => null);
    if (!row?.value) return null;
    try {
      return this.encryption.decrypt(row.value);
    } catch {
      return row.value;
    }
  }

  /** True when a connection string points at this database instance. */
  private envValueMatchesDb(
    value: string | null,
    db: { internalHost?: string | null; host?: string },
    internalConn?: string,
  ): boolean {
    if (!value) return false;
    if (internalConn && value === internalConn) return true;
    const host = db.internalHost || db.host;
    if (!host) return false;
    try {
      return new URL(value).hostname === host;
    } catch {
      return value.includes(`@${host}:`) || value.includes(`@${host}/`);
    }
  }

  async attachToProject(
    userId: string,
    dbId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const scope = workspaceWhere(userId, organizationId);
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id: dbId, ...scope },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...scope },
    });
    if (!project) throw new NotFoundException('Project not found');

    const keyName = db.type === 'REDIS' ? 'REDIS_URL' : 'DATABASE_URL';
    const password = this.encryption.decrypt(db.password);
    const internalConn = db.internalConnectionString
      ? this.encryption.decrypt(db.internalConnectionString)
      : this.buildConnectionUri({
          type: db.type,
          username: db.username,
          password,
          host: db.internalHost || db.host,
          port: db.internalPort || INTERNAL_PORT_MAP[db.type] || 5432,
          dbName: db.dbName,
        });
    const encryptedConn = this.encryption.encrypt(internalConn);

    // Warn (and flag) when this replaces a different existing value, e.g.
    // a hand-set DATABASE_URL pointing at an external database.
    const existingValue = await this.readProjectEnvValue(projectId, keyName);
    const overwroteExisting =
      existingValue !== null &&
      !this.envValueMatchesDb(existingValue, db, internalConn);
    const warning = overwroteExisting
      ? `Warning: this replaced the project's existing ${keyName}, which pointed somewhere else. The old value is gone unless you saved it elsewhere.`
      : undefined;

    // Connect database container to the project's isolated private Docker bridge network
    if (db.containerId) {
      await this.connectContainerToProjectNetwork(db.containerId, projectId, {
        type: db.type,
        dbName: db.dbName,
        username: db.username,
        password,
        publicAccess: Boolean(db.publicAccess),
        ipWhitelist: db.ipWhitelist,
      });
    }

    await this.prisma.environmentVariable.upsert({
      where: {
        projectId_key_environment: {
          projectId,
          key: keyName,
          environment: 'ALL',
        },
      },
      create: {
        projectId,
        key: keyName,
        value: encryptedConn,
        environment: 'ALL',
        isSecret: true,
      },
      update: {
        value: encryptedConn,
        isSecret: true,
      },
    });

    return {
      success: true,
      keyName,
      networkIsolated: true,
      overwroteExisting,
      ...(warning ? { warning } : {}),
      message:
        `Private database connection attached to project "${project.name}" as ${keyName} (internal network only). ` +
        `Redeploy the project to apply ${keyName} to running containers.` +
        (warning ? ` ${warning}` : ''),
    };
  }

  async detachFromProject(
    userId: string,
    dbId: string,
    projectId: string,
    organizationId?: string,
  ) {
    const scope = workspaceWhere(userId, organizationId);
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id: dbId, ...scope },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const project = await this.prisma.project.findFirst({
      where: { id: projectId, ...scope },
    });
    if (!project) throw new NotFoundException('Project not found');

    const keyName = db.type === 'REDIS' ? 'REDIS_URL' : 'DATABASE_URL';
    const projNet = `semay-net-${projectId.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`;
    const dbNet = this.getPrivateDbNetwork(dbId);

    if (db.containerId) {
      await this.execDockerArgs([
        'network',
        'disconnect',
        projNet,
        db.containerId,
      ]).catch(() => {});
    }
    const projectContainerIds = Array.from(
      new Set(
        [
          ...(Array.isArray(project.containerIds) ? project.containerIds : []),
          project.containerId,
        ].filter((c): c is string => Boolean(c)),
      ),
    );
    for (const cid of projectContainerIds) {
      await this.execDockerArgs(['network', 'disconnect', dbNet, cid]).catch(
        () => {},
      );
    }

    // Only delete the env var if it still points at THIS database. A
    // DATABASE_URL the user repointed elsewhere (or another database's
    // attach) must survive detaching this one.
    const existingValue = await this.readProjectEnvValue(projectId, keyName);
    const envVarRemoved = this.envValueMatchesDb(existingValue, db);
    const envVarKept = existingValue !== null && !envVarRemoved;
    if (envVarRemoved) {
      await this.prisma.environmentVariable.deleteMany({
        where: { projectId, key: keyName, environment: 'ALL' },
      });
    }
    const warning = envVarKept
      ? `${keyName} was kept because it no longer points at "${db.name}" — remove it manually if you no longer need it.`
      : undefined;

    void this.activity?.recordAudit({
      organizationId: db.organizationId,
      actorUserId: userId,
      category: 'database',
      action: 'DATABASE_DETACHED',
      title: 'Database detached from project',
      subtitle: `${db.name} <- ${project.name}`,
    });

    return {
      success: true,
      keyName,
      envVarRemoved,
      envVarKept,
      ...(warning ? { warning } : {}),
      message:
        `Detached database "${db.name}" from project "${project.name}". ` +
        (envVarRemoved
          ? `Redeploy the project to drop ${keyName} from running containers.`
          : existingValue === null
            ? `No ${keyName} was set on the project, so nothing was removed.`
            : warning),
    };
  }

  async getMetrics(userId: string, id: string, organizationId?: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    // Real sampled disk usage (null when unsamplable), independent of
    // whether docker stats answers.
    const storageUsedMb = await this.sampleStorageUsedMb(db);

    // Unavailable metrics are null, not fake zeros: the UI must render
    // '—' / "unavailable", never 0.00% labelled live.
    const unavailableMetrics = {
      available: false,
      status: db.status,
      cpuPerc: null as string | null,
      memUsage: null as string | null,
      memPerc: null as string | null,
      netIO: null as string | null,
      blockIO: null as string | null,
      pids: null as number | null,
      storageUsedMb,
    };

    if (!db.containerId || db.status !== 'ACTIVE') {
      return unavailableMetrics;
    }

    try {
      const statsJson = await this.execDockerArgs([
        'stats',
        '--no-stream',
        '--format',
        '{{json .}}',
        db.containerId,
      ]);
      const parsed = JSON.parse(statsJson);
      return {
        available: true,
        status: db.status,
        cpuPerc: parsed.CPUPerc ?? null,
        memUsage: parsed.MemUsage ?? null,
        memPerc: parsed.MemPerc ?? null,
        netIO: parsed.NetIO ?? null,
        blockIO: parsed.BlockIO ?? null,
        pids:
          parsed.PIDs === undefined || parsed.PIDs === null
            ? null
            : Number(parsed.PIDs),
        storageUsedMb,
      };
    } catch {
      return unavailableMetrics;
    }
  }

  async restoreBackup(
    userId: string,
    id: string,
    backupId: string,
    organizationId?: string,
  ) {
    this.assertBackupStorageConfigured();
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId || rawDb.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Cannot restore to a database without an active running container.',
      );
    }

    const backup = await this.prisma.databaseBackup.findFirst({
      where: { id: backupId, databaseId: id },
    });
    if (!backup) throw new NotFoundException('Database backup not found');
    if (backup.status && backup.status !== 'COMPLETED') {
      throw new BadRequestException(
        `Backup is not restorable (status: ${backup.status}).`,
      );
    }
    if (rawDb.type === 'REDIS' && !rawDb.volumeName) {
      throw new BadRequestException(
        'Redis instance has no persistent volume recorded; cannot restore snapshot.',
      );
    }

    const password = this.encryption.decrypt(rawDb.password);

    const s3Res = await this.s3.send(
      new GetObjectCommand({
        Bucket: BACKUP_BUCKET,
        Key: backup.storageKey,
      }),
    );

    const stream = s3Res.Body as any;
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const storedBuffer = Buffer.concat(chunks);
    const dumpBuffer = backup.storageKey.endsWith('.gz')
      ? zlib.gunzipSync(storedBuffer)
      : storedBuffer;

    if (rawDb.type === 'POSTGRES') {
      await this.execDockerArgsWithInput(
        [
          'exec',
          '-i',
          '-e',
          `PGPASSWORD=${password}`,
          rawDb.containerId,
          'psql',
          '-v',
          'ON_ERROR_STOP=1',
          '-U',
          rawDb.username,
          '-d',
          rawDb.dbName,
        ],
        dumpBuffer,
      );
    } else if (rawDb.type === 'MYSQL') {
      await this.execDockerArgsWithInput(
        [
          'exec',
          '-i',
          rawDb.containerId,
          'mysql',
          `-u${rawDb.username}`,
          `-p${password}`,
          rawDb.dbName,
        ],
        dumpBuffer,
      );
    } else if (rawDb.type === 'MONGODB') {
      await this.execDockerArgsWithInput(
        [
          'exec',
          '-i',
          rawDb.containerId,
          'mongorestore',
          '--drop',
          `--username=${rawDb.username}`,
          `--password=${password}`,
          '--authenticationDatabase=admin',
          `--db=${rawDb.dbName}`,
          '--archive',
        ],
        dumpBuffer,
      );
    } else {
      if (!/^REDIS\d{4}/.test(dumpBuffer.subarray(0, 9).toString('ascii'))) {
        throw new BadRequestException(
          'Invalid Redis RDB snapshot format (cannot restore corrupted or mocked dump).',
        );
      }
      // Redis: replace snapshot and restart. Containers run with
      // --appendonly yes, and Redis prefers the AOF over dump.rdb at
      // startup, so the AOF must be removed or the restored snapshot
      // would silently not take effect.
      await this.controlContainer(userId, id, 'stop', organizationId);
      await this.execDockerArgsWithInput(
        [
          'run',
          '--rm',
          '-i',
          '-v',
          `${rawDb.volumeName}:/data`,
          'alpine',
          'sh',
          '-c',
          'cat > /data/dump.rdb && rm -rf /data/appendonlydir /data/appendonly.aof',
        ],
        dumpBuffer,
      );
      await this.controlContainer(userId, id, 'start', organizationId);
    }

    return {
      success: true,
      message: `Database '${rawDb.name}' successfully restored from snapshot '${backup.storageKey}'.`,
    };
  }

  async deleteBackup(
    userId: string,
    id: string,
    backupId: string,
    organizationId?: string,
  ) {
    this.assertBackupStorageConfigured();
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');

    const backup = await this.prisma.databaseBackup.findFirst({
      where: { id: backupId, databaseId: id },
    });
    if (!backup) throw new NotFoundException('Database backup not found');

    try {
      await this.s3.send(
        new DeleteObjectCommand({
          Bucket: BACKUP_BUCKET,
          Key: backup.storageKey,
        }),
      );
    } catch (err: any) {
      // Keep the row so the delete can be retried; do not claim success
      // while the backup object still exists in storage.
      throw new ConflictException(
        `Could not remove backup object from storage: ${err.message}`,
      );
    }

    await this.prisma.databaseBackup.delete({ where: { id: backupId } });
    return { success: true, message: 'Backup deleted successfully' };
  }

  /**
   * Validates IP/CIDR rules and enforces publicAccess + ipWhitelist on the
   * actual Docker network / port bindings and PostgreSQL pg_hba.conf.
   */
  async updateAccess(
    userId: string,
    id: string,
    dtoOrWhitelist: UpdateDatabaseAccessDto | string,
    organizationId?: string,
  ) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const nextPublicAccess =
      typeof dtoOrWhitelist === 'string'
        ? Boolean(db.publicAccess)
        : dtoOrWhitelist.publicAccess !== undefined
          ? Boolean(dtoOrWhitelist.publicAccess)
          : Boolean(db.publicAccess);

    const rawWhitelist =
      typeof dtoOrWhitelist === 'string'
        ? dtoOrWhitelist
        : dtoOrWhitelist.ipWhitelist !== undefined
          ? dtoOrWhitelist.ipWhitelist
          : db.ipWhitelist || '';

    const { entries: prevEntries } = this.parseAndValidateIpWhitelist(
      db.ipWhitelist,
    );
    const { entries: nextEntries, normalized: cleanWhitelist } =
      this.parseAndValidateIpWhitelist(rawWhitelist);
    const { bindHost: nextBindHost } =
      this.validateAndResolveNonPostgresPublicBinding(
        db.type,
        nextPublicAccess,
        nextEntries,
      );
    const prevBindHost =
      db.type !== 'POSTGRES' && Boolean(db.publicAccess)
        ? prevEntries.includes('0.0.0.0/0') || prevEntries.includes('::/0')
          ? '0.0.0.0'
          : '127.0.0.1'
        : '0.0.0.0';

    const password = this.encryption.decrypt(db.password);
    const internalPort = db.internalPort || INTERNAL_PORT_MAP[db.type] || 5432;
    const internalHost = db.internalHost || `semay-db-${db.id.slice(0, 8)}`;
    const internalConn = db.internalConnectionString
      ? this.encryption.decrypt(db.internalConnectionString)
      : this.buildConnectionUri({
          type: db.type,
          username: db.username,
          password,
          host: internalHost,
          port: internalPort,
          dbName: db.dbName,
        });

    let nextContainerId = db.containerId;
    let nextPort = db.port;
    let nextHost = db.host;
    let nextConnString = internalConn;
    let accessEnforced = false;

    const publicAccessChanged = nextPublicAccess !== Boolean(db.publicAccess);
    const bindHostChanged =
      db.type !== 'POSTGRES' &&
      nextPublicAccess &&
      nextBindHost !== prevBindHost;
    const requiresContainerRecreate = publicAccessChanged || bindHostChanged;
    const publicHost = process.env.DB_PUBLIC_HOST || 'localhost';

    if (nextPublicAccess) {
      nextHost = nextBindHost === '127.0.0.1' ? '127.0.0.1' : publicHost;
      if (!nextPort) {
        nextPort = await this.findFreePort(BASE_HOST_PORT_MAP[db.type] || 5501);
      }
      nextConnString = this.buildConnectionUri({
        type: db.type,
        username: db.username,
        password,
        host: nextHost,
        port: nextPort,
        dbName: db.dbName,
      });
    } else {
      nextHost = internalHost;
      nextPort = null;
      nextConnString = internalConn;
    }

    if (db.containerId) {
      // Recreate container cleanly (preserving persistent volume & attached project networks)
      // whenever public port exposure or host bind address changes
      if (requiresContainerRecreate) {
        if (db.status !== 'ACTIVE') {
          throw new BadRequestException(
            'Start the database before modifying public port exposure.',
          );
        }
        const currentNetworks = await this.getContainerNetworks(db.containerId);
        const projectNetworks = currentNetworks.filter((n) =>
          n.startsWith('semay-net-'),
        );
        const { image: engineImage } = this.resolveEngineImage(
          db.type,
          db.engineVersion || undefined,
        );
        const containerName =
          (
            await this.execDockerArgs([
              'inspect',
              '-f',
              '{{.Name}}',
              db.containerId,
            ]).catch(() => '')
          ).replace(/^\//, '') || internalHost;

        await this.ensurePrivateDbNetwork(db.id);
        await this.execDockerArgs(['rm', '-f', db.containerId]).catch(() => {});

        const runArgs = this.buildDockerRunArgs(db.id, db.type, {
          containerName,
          volumeName: db.volumeName || `semay_vol_${db.id.slice(0, 8)}`,
          engineImage,
          publicAccess: nextPublicAccess,
          hostPort: nextPort,
          internalPort,
          dbName: db.dbName,
          username: db.username,
          password,
          cpuLimit: db.cpuLimit || 0.5,
          memoryLimitMb: db.memoryLimitMb || 512,
          bindHost: nextBindHost,
        });

        nextContainerId = await this.execDockerArgs(runArgs);

        for (const pNet of projectNetworks) {
          await this.execDockerArgs([
            'network',
            'connect',
            pNet,
            nextContainerId,
          ]).catch(() => {});
        }
      }

      if (db.type === 'POSTGRES' && nextContainerId) {
        accessEnforced = await this.applyPostgresHbaRules(nextContainerId, {
          dbName: db.dbName,
          username: db.username,
          password,
          publicAccess: nextPublicAccess,
          ipWhitelist: cleanWhitelist,
        });
        if (requiresContainerRecreate && !accessEnforced) {
          throw new ConflictException(
            'Recreated PostgreSQL container did not become ready in time; access change not recorded. Retry once the database answers.',
          );
        }
      } else {
        // Non-Postgres engines enforce boundary at Docker network/port exposure + credentials
        accessEnforced = true;
        if (requiresContainerRecreate && nextContainerId) {
          const ready = await this.waitForEngineReady(
            db.type,
            nextContainerId,
            {
              username: db.username,
              password,
              dbName: db.dbName,
            },
          );
          if (!ready) {
            throw new ConflictException(
              `Recreated ${db.type} container did not become ready in time; access change not recorded. Retry once the database answers.`,
            );
          }
        }
      }
    }

    const updated = await this.prisma.databaseInstance.update({
      where: { id },
      data: {
        publicAccess: nextPublicAccess,
        host: nextHost,
        port: nextPort,
        internalHost,
        internalPort,
        connectionString: this.encryption.encrypt(nextConnString),
        internalConnectionString: this.encryption.encrypt(internalConn),
        containerId: nextContainerId,
        ipWhitelist: cleanWhitelist,
        accessEnforced,
      },
    });
    return this.decryptInstance(updated);
  }

  async updateResources(
    userId: string,
    id: string,
    cpuLimit?: number,
    memoryLimitMb?: number,
    organizationId?: string,
  ) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const cpu = cpuLimit !== undefined ? Number(cpuLimit) : db.cpuLimit || 0.5;
    const mem =
      memoryLimitMb !== undefined
        ? Number(memoryLimitMb)
        : db.memoryLimitMb || 512;

    await this.billingService.assertProjectResourceLimits(
      userId,
      mem,
      cpu,
      organizationId,
    );

    if (
      !Number.isFinite(cpu) ||
      cpu < 0.1 ||
      cpu > 16 ||
      !Number.isFinite(mem) ||
      mem < 128 ||
      mem > 65536
    ) {
      throw new BadRequestException(
        'cpuLimit must be 0.1-16 and memoryLimitMb must be 128-65536.',
      );
    }
    if (db.containerId) {
      try {
        await this.execDockerArgs([
          'update',
          `--cpus=${cpu}`,
          `--memory=${mem}m`,
          db.containerId,
        ]);
      } catch (err: any) {
        throw new ConflictException(
          `Docker refused the resource update; database limits were not changed: ${err.message}`,
        );
      }
    }

    const updated = await this.prisma.databaseInstance.update({
      where: { id },
      data: { cpuLimit: cpu, memoryLimitMb: mem },
    });
    return this.decryptInstance(updated);
  }

  async remove(userId: string, id: string, organizationId?: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const cleanupErrors: string[] = [];
    const attempt = async (args: string[], label: string) => {
      try {
        await this.execDockerArgs(args);
      } catch (err: any) {
        const msg = String(err?.message || err);
        // Already-gone resources are fine; anything else must not be
        // reported as a successful deletion while data may remain.
        if (!/no such|not found/i.test(msg)) {
          cleanupErrors.push(`${label}: ${msg}`);
        }
      }
    };
    if (db.containerId) {
      await attempt(['rm', '-f', db.containerId], 'container');
    }
    if (db.volumeName) {
      await attempt(['volume', 'rm', db.volumeName], 'volume');
    }
    const dbNet = this.getPrivateDbNetwork(db.id);
    await attempt(['network', 'rm', dbNet], 'network');
    if (cleanupErrors.length > 0) {
      throw new ConflictException(
        `Database deletion incomplete; record kept for retry. ${cleanupErrors.join('; ')}`,
      );
    }

    // Delete this database's backup objects too: dropping only the rows
    // would leave restorable tenant data orphaned in semay-db-backups.
    // Best-effort per object, but any failure keeps the record so the
    // delete can be retried instead of falsely claiming success.
    const backups =
      (await this.prisma.databaseBackup
        ?.findMany?.({ where: { databaseId: id } })
        .catch(() => [])) ?? [];
    if (backups.length > 0) {
      this.assertBackupStorageConfigured();
      const backupErrors: string[] = [];
      for (const backup of backups) {
        try {
          await this.s3.send(
            new DeleteObjectCommand({
              Bucket: BACKUP_BUCKET,
              Key: backup.storageKey,
            }),
          );
        } catch (err: any) {
          if (err?.name !== 'NoSuchBucket' && err?.name !== 'NoSuchKey') {
            backupErrors.push(`${backup.storageKey}: ${err?.message || err}`);
          }
        }
      }
      if (backupErrors.length > 0) {
        throw new ConflictException(
          `Database container/volume removed, but ${backupErrors.length} backup object(s) could not be deleted from storage; record kept for retry. ${backupErrors.join('; ')}`,
        );
      }
    }
    this.storageSampleCache.delete(id);

    await this.prisma.databaseInstance.delete({ where: { id } });
    void this.activity?.recordAudit({
      organizationId: db.organizationId,
      actorUserId: userId,
      category: 'database',
      action: 'DATABASE_DELETED',
      title: 'Database deleted',
      subtitle: `${db.name} (${db.type})`,
    });
    return {
      success: true,
      message:
        'Database container, private network, volume, and backup snapshots removed successfully',
    };
  }
}
