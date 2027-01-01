import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  Optional,
  Logger,
} from '@nestjs/common';
import { execFile, spawn } from 'child_process';
import { promisify } from 'util';
import { PrismaService } from '../common/prisma/prisma.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import { BillingService } from '../billing/billing.service';
import { ActivityService } from '../activity/activity.service';
import { CreateBucketDto } from './dto/create-bucket.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import {
  S3Client,
  CreateBucketCommand,
  DeleteBucketCommand,
  ListObjectsV2Command,
  ListBucketsCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  PutBucketPolicyCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import * as crypto from 'crypto';

const execFileAsync = promisify(execFile);

/**
 * Bucket names owned by the platform itself. `semay-db-backups` holds every
 * tenant's database backups and `semay-platform-backups` holds platform
 * backups; if a tenant could claim either name (or any `semay-*` name) as
 * their own bucket they would get S3 credentials scoped to it and could
 * read/delete other tenants' backups. The whole prefix is reserved.
 */
export const RESERVED_BUCKET_NAMES = [
  'semay-db-backups',
  'semay-platform-backups',
] as const;

export function isReservedBucketName(name: string): boolean {
  const normalized = (name || '').trim().toLowerCase();
  return (
    normalized.startsWith('semay-') ||
    (RESERVED_BUCKET_NAMES as readonly string[]).includes(normalized)
  );
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private s3: S3Client;
  /** Client pointed at the public endpoint, used only to sign URLs. */
  private publicS3: S3Client;
  private readonly endpoint: string;
  /**
   * Browser/app-reachable S3 endpoint (MINIO_PUBLIC_ENDPOINT). The internal
   * endpoint (e.g. http://minio:9000) is unreachable outside the compose
   * network, so endpointUrl, object URLs and presigned URLs must use this
   * when set; API calls to MinIO keep using the internal endpoint.
   */
  private readonly publicEndpoint: string;
  private readonly accessKey: string;
  private readonly secretKey: string;
  private readonly minioPort: string;
  private readonly minioUseSsl: boolean;
  private readonly minioContainerName: string;

  constructor(
    private prisma: PrismaService,
    private encryption: EncryptionService,
    private billingService: BillingService,
    @Optional() private readonly activity?: ActivityService,
  ) {
    const rawEndpoint = process.env.MINIO_ENDPOINT || 'localhost';
    const port = process.env.MINIO_PORT || '9000';
    const useSsl = process.env.MINIO_USE_SSL === 'true';
    const protocol = useSsl ? 'https' : 'http';
    this.minioPort = port;
    this.minioUseSsl = useSsl;
    this.minioContainerName =
      process.env.MINIO_CONTAINER_NAME || 'ethiocloud-minio-1';
    this.endpoint = rawEndpoint.startsWith('http')
      ? rawEndpoint
      : `${protocol}://${rawEndpoint}:${port}`;
    const rawPublic = (process.env.MINIO_PUBLIC_ENDPOINT || '')
      .trim()
      .replace(/\/+$/, '');
    this.publicEndpoint = rawPublic
      ? rawPublic.startsWith('http')
        ? rawPublic
        : `https://${rawPublic}`
      : this.endpoint;
    this.accessKey =
      process.env.MINIO_ACCESS_KEY || process.env.MINIO_ROOT_USER || 'admin';
    this.secretKey =
      process.env.MINIO_SECRET_KEY ||
      process.env.MINIO_ROOT_PASSWORD ||
      'password';

    this.s3 = new S3Client({
      endpoint: this.endpoint,
      region: 'us-east-1',
      credentials: {
        accessKeyId: this.accessKey,
        secretAccessKey: this.secretKey,
      },
      forcePathStyle: true,
    });
    this.publicS3 =
      this.publicEndpoint === this.endpoint
        ? this.s3
        : new S3Client({
            endpoint: this.publicEndpoint,
            region: 'us-east-1',
            credentials: {
              accessKeyId: this.accessKey,
              secretAccessKey: this.secretKey,
            },
            forcePathStyle: true,
          });
  }

  /** Endpoint safe to hand to browsers/apps (public when configured). */
  getPublicEndpoint(): string {
    return this.publicEndpoint;
  }

  /** Fail closed in production on default/placeholder MinIO root credentials. */
  private assertStorageConfigured(): void {
    if (process.env.NODE_ENV !== 'production') return;
    if (
      !this.accessKey ||
      !this.secretKey ||
      this.accessKey === 'admin' ||
      this.secretKey === 'password' ||
      this.secretKey.toLowerCase().startsWith('change-me')
    ) {
      throw new ServiceUnavailableException(
        'Object storage is not configured with production credentials on this server.',
      );
    }
  }

  /**
   * Object keys are bucket-scoped in S3, but they also flow into public
   * URLs where '../' segments could traverse into another bucket when a
   * browser/CDN normalizes the path. Reject traversal/control segments.
   */
  private assertValidObjectKey(objectKey: string): string {
    const key = objectKey || '';
    if (
      !key ||
      key.length > 1024 ||
      key.startsWith('/') ||
      key.includes('\\') ||
      /[\u0000-\u001f\u007f]/.test(key) ||
      key.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')
    ) {
      throw new BadRequestException(`Invalid object key '${objectKey}'.`);
    }
    return key;
  }

  private objectUrl(bucketName: string, objectKey: string): string {
    const encoded = objectKey
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `${this.publicEndpoint}/${bucketName}/${encoded}`;
  }

  private getMcHostEnv(): string {
    const protocol = this.minioUseSsl ? 'https' : 'http';
    return `${protocol}://${encodeURIComponent(this.accessKey)}:${encodeURIComponent(this.secretKey)}@127.0.0.1:${this.minioPort}`;
  }

  private async runMinioMc(
    args: string[],
    stdinContent?: string,
  ): Promise<string> {
    const dockerArgs = [
      'exec',
      ...(stdinContent !== undefined ? ['-i'] : []),
      '-e',
      `MC_HOST_semay=${this.getMcHostEnv()}`,
      this.minioContainerName,
      ...args,
    ];

    if (stdinContent === undefined) {
      const { stdout } = await execFileAsync('docker', dockerArgs, {
        timeout: 15000,
      });
      return stdout;
    }

    return new Promise((resolve, reject) => {
      const child = spawn('docker', dockerArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MinIO mc command timed out'));
      }, 15000);
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new Error(stderr.trim() || `mc exited with code ${code}`));
      });
      child.stdin.write(stdinContent);
      child.stdin.end();
    });
  }

  private async runMcFallbackContainer(
    args: string[],
    stdinContent?: string,
  ): Promise<string> {
    const helperImage = process.env.MINIO_MC_IMAGE || 'minio/mc:latest';
    const dockerArgs = [
      'run',
      '--rm',
      ...(stdinContent !== undefined ? ['-i'] : []),
      '--network',
      `container:${this.minioContainerName}`,
      '--entrypoint',
      'sh',
      '-e',
      `MC_HOST_semay=${this.getMcHostEnv()}`,
      helperImage,
      '-c',
      args.join(' '),
    ];
    if (stdinContent === undefined) {
      const directArgs = [
        'run',
        '--rm',
        '--network',
        `container:${this.minioContainerName}`,
        '-e',
        `MC_HOST_semay=${this.getMcHostEnv()}`,
        helperImage,
        ...args,
      ];
      const { stdout } = await execFileAsync('docker', directArgs, {
        timeout: 30000,
      });
      return stdout;
    }

    return new Promise((resolve, reject) => {
      const child = spawn('docker', dockerArgs, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('MinIO mc helper container timed out'));
      }, 30000);
      child.stdout.on('data', (c) => {
        stdout += c.toString();
      });
      child.stderr.on('data', (c) => {
        stderr += c.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else
          reject(
            new Error(stderr.trim() || `mc helper exited with code ${code}`),
          );
      });
      child.stdin.write(stdinContent);
      child.stdin.end();
    });
  }

  private async provisionBucketCredentials(
    bucketName: string,
    accessKey: string,
    secretKey: string,
  ): Promise<void> {
    const policyName = `semay-bucket-${bucketName}`;
    const tmpPolicyPath = `/tmp/${policyName}.json`;
    const policyDoc = JSON.stringify({
      Version: '2012-10-17',
      Statement: [
        {
          Effect: 'Allow',
          Action: ['s3:GetBucketLocation', 's3:ListBucket'],
          Resource: [`arn:aws:s3:::${bucketName}`],
        },
        {
          Effect: 'Allow',
          Action: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
          Resource: [`arn:aws:s3:::${bucketName}/*`],
        },
      ],
    });

    try {
      await this.runMinioMc(['tee', tmpPolicyPath], policyDoc);
      try {
        await this.runMinioMc([
          'mc',
          '--config-dir',
          '/tmp/semay-mc',
          'admin',
          'user',
          'add',
          'semay',
          accessKey,
          secretKey,
        ]);
        await this.runMinioMc([
          'mc',
          '--config-dir',
          '/tmp/semay-mc',
          'admin',
          'policy',
          'create',
          'semay',
          policyName,
          tmpPolicyPath,
        ]);
        await this.runMinioMc([
          'mc',
          '--config-dir',
          '/tmp/semay-mc',
          'admin',
          'policy',
          'attach',
          'semay',
          policyName,
          '--user',
          accessKey,
        ]);
      } finally {
        await this.runMinioMc(['rm', '-f', tmpPolicyPath]).catch(() => {});
      }
    } catch {
      // Fallback for distroless / Chainguard MinIO images lacking mc/tee/rm inside the container
      const script = [
        `cat > ${tmpPolicyPath}`,
        `mc --config-dir /tmp/semay-mc admin user add semay '${accessKey}' '${secretKey}'`,
        `mc --config-dir /tmp/semay-mc admin policy create semay '${policyName}' ${tmpPolicyPath}`,
        `mc --config-dir /tmp/semay-mc admin policy attach semay '${policyName}' --user '${accessKey}'`,
      ].join(' && ');
      await this.runMcFallbackContainer([script], policyDoc);
    }
  }

  /**
   * Best-effort MinIO bucket quota so the tier size is a real cap for
   * tenant S3 credentials too, not only for console uploads. Failure is
   * reported (quotaSync: 'unconfirmed'), never silently claimed.
   */
  private async applyBucketQuota(
    bucketName: string,
    sizeMb: number,
  ): Promise<boolean> {
    try {
      await this.runMinioMc([
        'mc',
        '--config-dir',
        '/tmp/semay-mc',
        'quota',
        'set',
        `semay/${bucketName}`,
        '--size',
        `${Math.max(1, Math.round(sizeMb / 1024))}GB`,
      ]);
      return true;
    } catch (err: any) {
      this.logger.warn(
        `Could not set MinIO quota for bucket ${bucketName}: ${err.message}. Tier size is enforced for console uploads only until this succeeds.`,
      );
      return false;
    }
  }

  /** Is MinIO reachable right now? Bounded so list views never hang. */
  private async probeStorageAvailable(): Promise<boolean> {
    try {
      await Promise.race([
        this.s3.send(new ListBucketsCommand({})),
        new Promise((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error('probe timeout')),
            2500,
          );
          timer.unref?.();
        }),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  private async cleanupBucketCredentials(
    bucketName: string,
    accessKey: string,
  ): Promise<void> {
    const policyName = `semay-bucket-${bucketName}`;
    try {
      await this.runMinioMc([
        'mc',
        '--config-dir',
        '/tmp/semay-mc',
        'admin',
        'user',
        'rm',
        'semay',
        accessKey,
      ]);
      await this.runMinioMc([
        'mc',
        '--config-dir',
        '/tmp/semay-mc',
        'admin',
        'policy',
        'rm',
        'semay',
        policyName,
      ]);
    } catch {
      await this.runMcFallbackContainer([
        '--config-dir',
        '/tmp/semay-mc',
        'admin',
        'user',
        'rm',
        'semay',
        accessKey,
      ]).catch((err) =>
        this.logger.warn(
          `Failed to remove MinIO user ${accessKey}: ${err.message}`,
        ),
      );
      await this.runMcFallbackContainer([
        '--config-dir',
        '/tmp/semay-mc',
        'admin',
        'policy',
        'rm',
        'semay',
        policyName,
      ]).catch((err) =>
        this.logger.warn(
          `Failed to remove MinIO policy ${policyName}: ${err.message}`,
        ),
      );
    }
  }

  private async listAllObjects(bucketName: string) {
    const allContents: Array<{
      Key?: string;
      Size?: number;
      LastModified?: Date;
    }> = [];
    let continuationToken: string | undefined;

    do {
      const page = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: bucketName,
          ContinuationToken: continuationToken,
        }),
      );
      if (page.Contents?.length) {
        allContents.push(...page.Contents);
      }
      continuationToken = page.IsTruncated
        ? page.NextContinuationToken
        : undefined;
    } while (continuationToken);

    return allContents;
  }

  private getTierSizeMb(tier: string): number {
    switch (tier) {
      case 'STARTER_1GB':
        return 1024;
      case 'PRO_20GB':
        return 20480;
      case 'SCALE_100GB':
        return 102400;
      default:
        return 1024;
    }
  }

  async createBucket(
    userId: string,
    dto: CreateBucketDto,
    organizationId?: string,
  ) {
    this.assertStorageConfigured();
    if (isReservedBucketName(dto.name || '')) {
      throw new BadRequestException(
        `Bucket name '${dto.name}' is reserved for Semay platform storage. Choose a name that does not start with 'semay-'.`,
      );
    }
    if (
      !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(dto.name || '') ||
      dto.name.includes('..') ||
      dto.name.startsWith('xn--') ||
      /^\d+\.\d+\.\d+\.\d+$/.test(dto.name)
    ) {
      throw new BadRequestException(
        'Bucket name must be 3-63 characters, lowercase letters, numbers, hyphens or single dots, and not an IP address.',
      );
    }
    const existing = await (this.prisma as any).storageBucket.findFirst({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException(`Bucket '${dto.name}' already exists.`);
    }

    // Private by default: a bucket is public only when explicitly requested.
    const isPublic = dto.visibility === 'public';
    const sizeMb = this.getTierSizeMb(dto.tier);
    await this.billingService.assertCanAllocateStorage(
      userId,
      sizeMb,
      organizationId,
    );
    const generatedAccessKey = `ak_${crypto.randomBytes(8).toString('hex')}`;
    const generatedSecretKey = crypto.randomBytes(24).toString('hex');

    // Create bucket in MinIO
    try {
      await this.s3.send(new CreateBucketCommand({ Bucket: dto.name }));

      if (isPublic) {
        // Set public read policy for CDN / public asset hosting
        const publicPolicy = {
          Version: '2012-10-17',
          Statement: [
            {
              Sid: 'PublicRead',
              Effect: 'Allow',
              Principal: '*',
              Action: ['s3:GetObject'],
              Resource: [`arn:aws:s3:::${dto.name}/*`],
            },
          ],
        };
        await this.s3.send(
          new PutBucketPolicyCommand({
            Bucket: dto.name,
            Policy: JSON.stringify(publicPolicy),
          }),
        );
      }

      try {
        await this.provisionBucketCredentials(
          dto.name,
          generatedAccessKey,
          generatedSecretKey,
        );
      } catch (iamErr: any) {
        await this.s3
          .send(new DeleteBucketCommand({ Bucket: dto.name }))
          .catch(() => {});
        throw iamErr;
      }
    } catch (e: any) {
      this.logger.error(`Failed to create bucket in MinIO: ${e.message}`);
      throw new ConflictException(
        `Failed to initialize bucket on storage cluster: ${e.message}`,
      );
    }

    // Record in database; on failure remove the MinIO bucket + tenant user
    // so no orphaned, untracked bucket/credentials remain.
    let created: any;
    try {
      created = await (this.prisma as any).storageBucket.create({
        data: {
          ownerId: userId,
          ...(organizationId ? { organizationId } : {}),
          name: dto.name,
          tier: dto.tier,
          sizeMb,
          usedMb: 0.0,
          accessKey: generatedAccessKey,
          secretKey: this.encryption.encrypt(generatedSecretKey),
          endpointUrl: this.publicEndpoint,
          isPublic,
        },
      });
    } catch (dbErr: any) {
      await this.cleanupBucketCredentials(dto.name, generatedAccessKey).catch(
        () => {},
      );
      await this.s3
        .send(new DeleteBucketCommand({ Bucket: dto.name }))
        .catch(() => {});
      throw dbErr;
    }
    const quotaApplied = await this.applyBucketQuota(dto.name, sizeMb);
    void this.activity?.recordAudit({
      organizationId: created.organizationId,
      actorUserId: userId,
      category: 'storage',
      action: 'BUCKET_CREATED',
      title: 'Storage bucket created',
      subtitle: `${dto.name} (${dto.tier})`,
    });
    return {
      ...created,
      secretKey: generatedSecretKey,
      quotaSync: quotaApplied ? 'applied' : 'unconfirmed',
    };
  }

  async findAll(userId: string, organizationId?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const where =
      user?.role === 'SUPER_ADMIN' && !organizationId
        ? {}
        : workspaceWhere(userId, organizationId);

    const buckets = await (this.prisma as any).storageBucket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    // usedMb here is the last recorded value (refreshed when a bucket is
    // opened/uploaded to), not a live MinIO measurement; storageAvailable
    // says whether MinIO answered at all, so an outage is never shown as
    // "0 MB used / empty".
    const storageAvailable = await this.probeStorageAvailable();
    return buckets.map(({ secretKey: _secretKey, ...rest }: any) => ({
      ...rest,
      endpointUrl: this.publicEndpointUrl(rest.endpointUrl, rest.name),
      storageAvailable,
      usageSource: 'recorded' as const,
    }));
  }

  private normalizeEndpointUrl(
    endpointUrl: string,
    bucketName: string,
  ): string {
    if (!endpointUrl) return this.publicEndpoint;
    const suffix = `/${bucketName}`;
    return endpointUrl.endsWith(suffix)
      ? endpointUrl.slice(0, -suffix.length)
      : endpointUrl;
  }

  /**
   * Stored endpointUrl may be the internal MinIO address from before
   * MINIO_PUBLIC_ENDPOINT was configured; never hand that to clients when a
   * public endpoint is set.
   */
  private publicEndpointUrl(endpointUrl: string, bucketName: string): string {
    if (this.publicEndpoint !== this.endpoint) return this.publicEndpoint;
    return this.normalizeEndpointUrl(endpointUrl, bucketName);
  }

  async findOne(
    userId: string,
    id: string,
    organizationId?: string,
    callerRole?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const where =
      user?.role === 'SUPER_ADMIN' && !organizationId
        ? { id }
        : { id, ...workspaceWhere(userId, organizationId) };

    const bucket = await (this.prisma as any).storageBucket.findFirst({
      where,
    });
    if (!bucket) {
      throw new NotFoundException('Storage bucket not found');
    }

    // Fetch live files list from MinIO (paginated)
    let files: any[] = [];
    let filesAvailable = true;
    try {
      const objects = await this.listAllObjects(bucket.name);
      files = objects.map((obj) => ({
        key: obj.Key,
        size: obj.Size || 0,
        lastModified: obj.LastModified,
        // No unsigned direct URL for private buckets: it would 403 (or,
        // worse, work if the bucket policy ever loosened). Clients must
        // request a presigned URL via getDownloadUrl instead.
        url: bucket.isPublic
          ? this.objectUrl(bucket.name, obj.Key || '')
          : null,
      }));

      // Update used size
      const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
      const usedMb = parseFloat((totalBytes / (1024 * 1024)).toFixed(4));
      if (usedMb !== bucket.usedMb) {
        await (this.prisma as any).storageBucket.update({
          where: { id: bucket.id },
          data: { usedMb },
        });
        bucket.usedMb = usedMb;
      }
    } catch (err: any) {
      // MinIO unreachable: files=[] would look like an empty bucket and
      // usedMb is stale. Flag it so the UI says so instead.
      filesAvailable = false;
      this.logger.warn(
        `Could not list files for bucket ${bucket.name}: ${err.message}`,
      );
    }

    const canRevealCredentials = callerRole !== 'VIEWER';
    const { secretKey, ...safeBucket } = bucket;

    return {
      ...safeBucket,
      endpointUrl: this.publicEndpointUrl(bucket.endpointUrl, bucket.name),
      ...(canRevealCredentials
        ? { secretKey: this.encryption.decrypt(secretKey) }
        : {}),
      files,
      filesAvailable,
      usageLive: filesAvailable,
    };
  }

  async uploadFile(
    userId: string,
    bucketId: string,
    file: Express.Multer.File,
    organizationId?: string,
  ) {
    this.assertStorageConfigured();
    const bucket = await this.findOne(userId, bucketId, organizationId);
    const fileSizeMb = file.size / (1024 * 1024);

    await this.billingService.assertCanUploadFile(
      userId,
      fileSizeMb,
      organizationId,
    );
    if (bucket.usedMb + fileSizeMb > bucket.sizeMb) {
      throw new ForbiddenException(
        `Bucket '${bucket.name}' capacity exceeded (${(bucket.usedMb + fileSizeMb).toFixed(2)} MB / ${bucket.sizeMb} MB).`,
      );
    }

    const safeName =
      file.originalname
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '_')
        .replace(/^[._]+/, '')
        .slice(0, 180) || 'file';
    const objectKey = `${Date.now()}_${safeName}`;
    this.assertValidObjectKey(objectKey);

    // Client-supplied MIME types must not turn the storage origin into an
    // HTML/SVG script host.
    const dangerousType = ['text/html', 'image/svg+xml'].includes(
      (file.mimetype || '').toLowerCase(),
    );
    await this.s3.send(
      new PutObjectCommand({
        Bucket: bucket.name,
        Key: objectKey,
        Body: file.buffer,
        ContentType: dangerousType
          ? 'application/octet-stream'
          : file.mimetype || 'application/octet-stream',
        ...(dangerousType ? { ContentDisposition: 'attachment' } : {}),
      }),
    );

    const fileUrl = bucket.isPublic
      ? this.objectUrl(bucket.name, objectKey)
      : null;

    // Recalculate usage
    const newUsedMb = parseFloat(
      (bucket.usedMb + file.size / (1024 * 1024)).toFixed(4),
    );
    await (this.prisma as any).storageBucket.update({
      where: { id: bucket.id },
      data: { usedMb: newUsedMb },
    });

    return {
      success: true,
      key: objectKey,
      name: file.originalname,
      size: file.size,
      contentType: file.mimetype,
      url: fileUrl,
    };
  }

  async getDownloadUrl(
    userId: string,
    bucketId: string,
    objectKey: string,
    organizationId?: string,
  ) {
    const key = this.assertValidObjectKey(objectKey);
    const bucket = await this.findOne(userId, bucketId, organizationId);
    // Honest existence check: never hand out a URL for a missing object.
    try {
      await this.s3.send(
        new HeadObjectCommand({ Bucket: bucket.name, Key: key }),
      );
    } catch {
      throw new NotFoundException(
        `File '${key}' not found in bucket '${bucket.name}'.`,
      );
    }
    if (bucket.isPublic) {
      return { url: this.objectUrl(bucket.name, key), expiresInSeconds: null };
    }

    // 1-hour pre-signed URL, scoped to exactly this bucket + key.
    const command = new GetObjectCommand({
      Bucket: bucket.name,
      Key: key,
    });
    const signingClient =
      this.publicEndpoint === this.endpoint ? this.s3 : this.publicS3;
    const presignedUrl = await getSignedUrl(signingClient, command, {
      expiresIn: 3600,
    });
    return { url: presignedUrl, expiresInSeconds: 3600 };
  }

  async deleteFile(
    userId: string,
    bucketId: string,
    objectKey: string,
    organizationId?: string,
  ) {
    const key = this.assertValidObjectKey(objectKey);
    const bucket = await this.findOne(userId, bucketId, organizationId);
    try {
      await this.s3.send(
        new HeadObjectCommand({ Bucket: bucket.name, Key: key }),
      );
    } catch {
      throw new NotFoundException(
        `File '${key}' not found in bucket '${bucket.name}'.`,
      );
    }

    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: bucket.name,
        Key: key,
      }),
    );

    try {
      const objects = await this.listAllObjects(bucket.name);
      const totalBytes = objects.reduce((acc, o) => acc + (o.Size || 0), 0);
      const usedMb = parseFloat((totalBytes / (1024 * 1024)).toFixed(4));
      await (this.prisma as any).storageBucket.update({
        where: { id: bucket.id },
        data: { usedMb },
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to update bucket size after deleting ${key}: ${err.message}`,
      );
    }

    return {
      success: true,
      message: `File '${key}' deleted successfully.`,
    };
  }

  async deleteBucket(
    userId: string,
    bucketId: string,
    organizationId?: string,
  ) {
    const bucket = await this.findOne(userId, bucketId, organizationId);

    // Delete all objects inside bucket first (paginated)
    try {
      const objects = await this.listAllObjects(bucket.name);
      for (const obj of objects) {
        if (obj.Key) {
          await this.s3.send(
            new DeleteObjectCommand({ Bucket: bucket.name, Key: obj.Key }),
          );
        }
      }
      await this.s3.send(new DeleteBucketCommand({ Bucket: bucket.name }));
    } catch (e: any) {
      if (e?.name !== 'NoSuchBucket') {
        this.logger.error(`MinIO bucket delete error: ${e.message}`);
        throw new ConflictException(
          `Failed to delete bucket from MinIO cluster: ${e.message}`,
        );
      }
    }

    await this.cleanupBucketCredentials(bucket.name, bucket.accessKey);

    await (this.prisma as any).storageBucket.delete({
      where: { id: bucket.id },
    });
    void this.activity?.recordAudit({
      organizationId: bucket.organizationId,
      actorUserId: userId,
      category: 'storage',
      action: 'BUCKET_DELETED',
      title: 'Storage bucket deleted',
      subtitle: `${bucket.name}`,
    });
    return {
      success: true,
      message: `Bucket '${bucket.name}' deleted successfully.`,
    };
  }
}
