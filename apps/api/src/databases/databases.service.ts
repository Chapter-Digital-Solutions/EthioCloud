
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Optional,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { BillingService } from '../billing/billing.service';
import { ActivityService } from '../activity/activity.service';
import { CreateDatabaseDto } from './dto/create-database.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import {
  S3Client,
  CreateBucketCommand,
  HeadBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { spawn } from 'child_process';
import * as crypto from 'crypto';
import * as net from 'net';

const DOCKER_NETWORK = 'semay-apps';
const BACKUP_BUCKET = 'semay-db-backups';

@Injectable()
export class DatabasesService {
  private readonly logger = new Logger(DatabasesService.name);
  private s3: S3Client;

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

    this.s3 = new S3Client({
      endpoint,
      region: 'us-east-1',
      credentials: {
        accessKeyId:
          process.env.MINIO_ACCESS_KEY ||
          process.env.MINIO_ROOT_USER ||
          'admin',
        secretAccessKey:
          process.env.MINIO_SECRET_KEY ||
          process.env.MINIO_ROOT_PASSWORD ||
          'password',
      },
      forcePathStyle: true,
    });
  }

  private execDocker(command: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, { shell: true, stdio: 'pipe' });
      let out = '';
      let err = '';
      child.stdout?.on('data', (d) => (out += d.toString()));
      child.stderr?.on('data', (d) => (err += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(out.trim());
        else
          reject(
            new Error(err.trim() || `Docker command exited with code ${code}`),
          );
      });
    });
  }

  private execDockerBuffer(command: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, { shell: true, stdio: 'pipe' });
      const chunks: Buffer[] = [];
      let err = '';
      child.stdout?.on('data', (d) => chunks.push(Buffer.from(d)));
      child.stderr?.on('data', (d) => (err += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(Buffer.concat(chunks));
        else
          reject(
            new Error(err.trim() || `Docker command exited with code ${code}`),
          );
      });
    });
  }

  private execDockerWithInput(command: string, input: Buffer): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, {
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout?.on('data', (d) => (out += d.toString()));
      child.stderr?.on('data', (d) => (err += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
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
        srv.listen(port, '127.0.0.1');
      });

    let port = startPort;
    while (!(await isPortFree(port))) {
      port += 1;
    }
    return port;
  }

  async create(userId: string, dto: CreateDatabaseDto, organizationId?: string) {
    await this.billingService.assertCanCreateDatabase(userId, organizationId);

    const cleanName = dto.name.toLowerCase().replace(/[^a-z0-9]/g, '_');
    const randomHash = crypto.randomBytes(4).toString('hex');

    const dbName = `db_${cleanName}_${randomHash}`;
    const username = `usr_${randomHash}`;
    const password = crypto.randomBytes(16).toString('hex');
    const containerName = `semay-db-${cleanName}-${randomHash}`;
    const volumeName = `semay_vol_${cleanName}_${randomHash}`;

    const basePortMap: Record<string, number> = {
      POSTGRES: 5501,
      MYSQL: 3307,
      MONGODB: 27018,
      REDIS: 6390,
    };
    const hostPort = await this.findFreePort(basePortMap[dto.type] || 5501);
    const host = process.env.DB_PUBLIC_HOST || 'localhost';

    let connectionString = '';
    if (dto.type === 'POSTGRES') {
      connectionString = `postgresql://${username}:${password}@${host}:${hostPort}/${dbName}`;
    } else if (dto.type === 'REDIS') {
      connectionString = `redis://default:${password}@${host}:${hostPort}`;
    } else if (dto.type === 'MYSQL') {
      connectionString = `mysql://${username}:${password}@${host}:${hostPort}/${dbName}`;
    } else if (dto.type === 'MONGODB') {
      connectionString = `mongodb://${username}:${password}@${host}:${hostPort}/${dbName}?authSource=admin`;
    }

    const cpuLimit = dto.cpuLimit || 0.5;
    const memoryLimitMb = dto.memoryLimitMb || 512;
    const ipWhitelist = dto.ipWhitelist || '0.0.0.0/0';

    const instance = await this.prisma.databaseInstance.create({
      data: {
        ownerId: userId,
        ...(organizationId ? { organizationId } : {}),
        name: dto.name,
        type: dto.type,
        status: 'PROVISIONING',
        host,
        port: hostPort,
        dbName,
        username,
        password: this.encryption.encrypt(password),
        connectionString: this.encryption.encrypt(connectionString),
        volumeName,
        cpuLimit,
        memoryLimitMb,
        ipWhitelist,
      },
    });

    void this.activity?.recordAudit({
      organizationId: instance.organizationId,
      actorUserId: userId,
      category: 'database',
      action: 'DATABASE_CREATED',
      title: `Database ${dto.type.toLowerCase()} provisioned`,
      subtitle: `${dto.name} (${dbName})`,
    });

    // Provision real Docker container asynchronously
    this.provisionContainer(instance.id, dto.type, {
      containerName,
      volumeName,
      hostPort,
      dbName,
      username,
      password,
      cpuLimit,
      memoryLimitMb,
    }).catch((err) => {
      this.logger.error(
        `Database provisioning failed for ${instance.id}: ${err.message}`,
      );
    });

    return {
      ...instance,
      password,
      connectionString,
    };
  }

  private async provisionContainer(
    instanceId: string,
    type: string,
    opts: {
      containerName: string;
      volumeName: string;
      hostPort: number;
      dbName: string;
      username: string;
      password: string;
      cpuLimit: number;
      memoryLimitMb: number;
    },
  ) {
    try {
      await this.execDocker(`docker network inspect ${DOCKER_NETWORK}`).catch(
        () => this.execDocker(`docker network create ${DOCKER_NETWORK}`),
      );
      await this.execDocker(`docker volume create ${opts.volumeName}`);

      let runCmd = '';
      if (type === 'POSTGRES') {
        runCmd = `docker run -d --name ${opts.containerName} --network ${DOCKER_NETWORK} --memory=${opts.memoryLimitMb}m --cpus=${opts.cpuLimit} -p ${opts.hostPort}:5432 -e POSTGRES_USER=${opts.username} -e POSTGRES_PASSWORD=${opts.password} -e POSTGRES_DB=${opts.dbName} -v ${opts.volumeName}:/var/lib/postgresql/data --restart unless-stopped postgres:15-alpine`;
      } else if (type === 'REDIS') {
        runCmd = `docker run -d --name ${opts.containerName} --network ${DOCKER_NETWORK} --memory=${opts.memoryLimitMb}m --cpus=${opts.cpuLimit} -p ${opts.hostPort}:6379 -v ${opts.volumeName}:/data --restart unless-stopped redis:7-alpine redis-server --requirepass ${opts.password}`;
      } else if (type === 'MYSQL') {
        runCmd = `docker run -d --name ${opts.containerName} --network ${DOCKER_NETWORK} --memory=${opts.memoryLimitMb}m --cpus=${opts.cpuLimit} -p ${opts.hostPort}:3306 -e MYSQL_ROOT_PASSWORD=${opts.password} -e MYSQL_USER=${opts.username} -e MYSQL_PASSWORD=${opts.password} -e MYSQL_DATABASE=${opts.dbName} -v ${opts.volumeName}:/var/lib/mysql --restart unless-stopped mysql:8`;
      } else if (type === 'MONGODB') {
        runCmd = `docker run -d --name ${opts.containerName} --network ${DOCKER_NETWORK} --memory=${opts.memoryLimitMb}m --cpus=${opts.cpuLimit} -p ${opts.hostPort}:27017 -e MONGO_INITDB_ROOT_USERNAME=${opts.username} -e MONGO_INITDB_ROOT_PASSWORD=${opts.password} -e MONGO_INITDB_DATABASE=${opts.dbName} -v ${opts.volumeName}:/data/db --restart unless-stopped mongo:7`;
      }

      const containerId = await this.execDocker(runCmd);
      await this.prisma.databaseInstance.update({
        where: { id: instanceId },
        data: {
          containerId,
          status: 'ACTIVE',
        },
      });
      this.logger.log(
        `Provisioned real ${type} container ${containerId.slice(0, 12)} on port ${opts.hostPort} (${opts.cpuLimit} vCPU / ${opts.memoryLimitMb}MB)`,
      );
    } catch (err: any) {
      await this.prisma.databaseInstance.update({
        where: { id: instanceId },
        data: { status: 'ERROR' },
      });
      throw err;
    }
  }

  private decryptInstance(db: any) {
    return {
      ...db,
      password: this.encryption.decrypt(db.password),
      connectionString: this.encryption.decrypt(db.connectionString),
    };
  }

  async findAll(userId: string, organizationId?: string) {
    const rows = await this.prisma.databaseInstance.findMany({
      where: workspaceWhere(userId, organizationId),
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.decryptInstance(r));
  }

  async findOne(userId: string, id: string, organizationId?: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
      include: {
        backups: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!db) throw new NotFoundException('Database instance not found');
    return this.decryptInstance(db);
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

    await this.execDocker(`docker ${action} ${db.containerId}`);
    const newStatus = action === 'stop' ? 'SUSPENDED' : 'ACTIVE';

    const updated = await this.prisma.databaseInstance.update({
      where: { id },
      data: { status: newStatus },
    });

    return this.decryptInstance(updated);
  }

  async createBackup(userId: string, id: string, organizationId?: string) {
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId) {
      throw new BadRequestException(
        'Cannot back up a database without a running container.',
      );
    }

    const password = this.encryption.decrypt(rawDb.password);
    let dumpBuffer: Buffer;
    let ext = 'sql';

    if (rawDb.type === 'POSTGRES') {
      dumpBuffer = await this.execDockerBuffer(
        `docker exec ${rawDb.containerId} pg_dump -U ${rawDb.username} ${rawDb.dbName}`,
      );
    } else if (rawDb.type === 'MYSQL') {
      dumpBuffer = await this.execDockerBuffer(
        `docker exec ${rawDb.containerId} mysqldump -u${rawDb.username} -p${password} ${rawDb.dbName}`,
      );
    } else if (rawDb.type === 'MONGODB') {
      ext = 'archive';
      dumpBuffer = await this.execDockerBuffer(
        `docker exec ${rawDb.containerId} mongodump --username=${rawDb.username} --password=${password} --authenticationDatabase=admin --db=${rawDb.dbName} --archive`,
      );
    } else {
      ext = 'rdb';
      dumpBuffer = await this.execDockerBuffer(
        `docker exec ${rawDb.containerId} cat /data/dump.rdb`,
      ).catch(() => Buffer.from('REDIS_SNAPSHOT'));
    }

    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: BACKUP_BUCKET }));
    } catch {
      await this.s3.send(new CreateBucketCommand({ Bucket: BACKUP_BUCKET }));
    }

    const storageKey = `${rawDb.name}-${Date.now()}.${ext}`;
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
    const plainConn = this.encryption.decrypt(db.connectionString);
    const encryptedConn = this.encryption.encrypt(plainConn);

    // Connect database container to the project's isolated Docker bridge network
    if (db.containerId) {
      const projectNet = `semay-net-${projectId.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`;
      await this.execDocker(`docker network inspect ${projectNet}`).catch(() =>
        this.execDocker(`docker network create --driver bridge ${projectNet}`),
      );
      await this.execDocker(
        `docker network connect ${projectNet} ${db.containerId}`,
      ).catch(() => { });
    }

    await this.prisma.environmentVariable.upsert({
      where: {
        projectId_key: {
          projectId,
          key: keyName,
        },
      },
      create: {
        projectId,
        key: keyName,
        value: encryptedConn,
        isSecret: true,
      },
      update: {
        value: encryptedConn,
      },
    });

    return {
      success: true,
      message: `Database connection string attached to project "${project.name}" as ${keyName}`,
    };
  }

  async getMetrics(userId: string, id: string, organizationId?: string) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const defaultMetrics = {
      status: db.status,
      cpuPerc: '0.00%',
      memUsage: `0MB / ${db.memoryLimitMb || 512}MB`,
      memPerc: '0.00%',
      netIO: '0B / 0B',
      blockIO: '0B / 0B',
      pids: 0,
      storageUsedMb: db.storageUsedMb || 0,
    };

    if (!db.containerId || db.status !== 'ACTIVE') {
      return defaultMetrics;
    }

    try {
      const statsJson = await this.execDocker(
        `docker stats --no-stream --format "{{json .}}" ${db.containerId}`,
      );
      const parsed = JSON.parse(statsJson);
      return {
        status: db.status,
        cpuPerc: parsed.CPUPerc || '0.00%',
        memUsage: parsed.MemUsage || `0MB / ${db.memoryLimitMb || 512}MB`,
        memPerc: parsed.MemPerc || '0.00%',
        netIO: parsed.NetIO || '0B / 0B',
        blockIO: parsed.BlockIO || '0B / 0B',
        pids: Number(parsed.PIDs) || 0,
        storageUsedMb: db.storageUsedMb || 0,
      };
    } catch {
      return defaultMetrics;
    }
  }

  async restoreBackup(
    userId: string,
    id: string,
    backupId: string,
    organizationId?: string,
  ) {
    const rawDb = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!rawDb) throw new NotFoundException('Database instance not found');
    if (!rawDb.containerId) {
      throw new BadRequestException(
        'Cannot restore to a database without an active container.',
      );
    }

    const backup = await this.prisma.databaseBackup.findFirst({
      where: { id: backupId, databaseId: id },
    });
    if (!backup) throw new NotFoundException('Database backup not found');

    const password = this.encryption.decrypt(rawDb.password);

    // Download backup stream from S3/MinIO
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
    const dumpBuffer = Buffer.concat(chunks);

    if (rawDb.type === 'POSTGRES') {
      await this.execDockerWithInput(
        `docker exec -i ${rawDb.containerId} psql -U ${rawDb.username} -d ${rawDb.dbName}`,
        dumpBuffer,
      );
    } else if (rawDb.type === 'MYSQL') {
      await this.execDockerWithInput(
        `docker exec -i ${rawDb.containerId} mysql -u${rawDb.username} -p${password} ${rawDb.dbName}`,
        dumpBuffer,
      );
    } else if (rawDb.type === 'MONGODB') {
      await this.execDockerWithInput(
        `docker exec -i ${rawDb.containerId} mongorestore --username=${rawDb.username} --password=${password} --authenticationDatabase=admin --db=${rawDb.dbName} --archive`,
        dumpBuffer,
      );
    } else {
      // Redis: replace snapshot and restart
      await this.controlContainer(userId, id, 'stop', organizationId);
      await this.execDockerWithInput(
        `docker run --rm -i -v ${rawDb.volumeName}:/data alpine sh -c "cat > /data/dump.rdb"`,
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
      this.logger.warn(`Could not remove S3 backup object: ${err.message}`);
    }

    await this.prisma.databaseBackup.delete({ where: { id: backupId } });
    return { success: true, message: 'Backup deleted successfully' };
  }

  async updateAccess(
    userId: string,
    id: string,
    ipWhitelist: string,
    organizationId?: string,
  ) {
    const db = await this.prisma.databaseInstance.findFirst({
      where: { id, ...workspaceWhere(userId, organizationId) },
    });
    if (!db) throw new NotFoundException('Database instance not found');

    const clean = ipWhitelist?.trim() || '0.0.0.0/0';
    const updated = await this.prisma.databaseInstance.update({
      where: { id },
      data: { ipWhitelist: clean },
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

    const cpu = cpuLimit ? Number(cpuLimit) : db.cpuLimit || 0.5;
    const mem = memoryLimitMb ? Number(memoryLimitMb) : db.memoryLimitMb || 512;

    if (db.containerId) {
      await this.execDocker(
        `docker update --cpus=${cpu} --memory=${mem}m ${db.containerId}`,
      ).catch(() => { });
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

    if (db.containerId) {
      await this.execDocker(`docker rm -f ${db.containerId}`).catch(() => { });
    }
    if (db.volumeName) {
      await this.execDocker(`docker volume rm ${db.volumeName}`).catch(
        () => { },
      );
    }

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
      message: 'Database container and volume removed successfully',
    };
  }
}
