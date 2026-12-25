import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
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
  PutObjectCommand,
  DeleteObjectCommand,
  PutBucketPolicyCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import * as crypto from 'crypto';

const execFileAsync = promisify(execFile);

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private s3: S3Client;
  private readonly endpoint: string;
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
    const existing = await (this.prisma as any).storageBucket.findFirst({
      where: { name: dto.name },
    });
    if (existing) {
      throw new ConflictException(`Bucket '${dto.name}' already exists.`);
    }

    const isPublic = dto.visibility !== 'private';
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

    // Record in database
    const created = await (this.prisma as any).storageBucket.create({
      data: {
        ownerId: userId,
        ...(organizationId ? { organizationId } : {}),
        name: dto.name,
        tier: dto.tier,
        sizeMb,
        usedMb: 0.0,
        accessKey: generatedAccessKey,
        secretKey: this.encryption.encrypt(generatedSecretKey),
        endpointUrl: this.endpoint,
        isPublic,
      },
    });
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
    return buckets.map(({ secretKey: _secretKey, ...rest }: any) => ({
      ...rest,
      endpointUrl: this.normalizeEndpointUrl(rest.endpointUrl, rest.name),
    }));
  }

  private normalizeEndpointUrl(
    endpointUrl: string,
    bucketName: string,
  ): string {
    if (!endpointUrl) return this.endpoint;
    const suffix = `/${bucketName}`;
    return endpointUrl.endsWith(suffix)
      ? endpointUrl.slice(0, -suffix.length)
      : endpointUrl;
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
    try {
      const objects = await this.listAllObjects(bucket.name);
      files = objects.map((obj) => ({
        key: obj.Key,
        size: obj.Size || 0,
        lastModified: obj.LastModified,
        url: `${this.endpoint}/${bucket.name}/${obj.Key}`,
      }));

      // Update used size
      const totalBytes = files.reduce((acc, f) => acc + f.size, 0);
      const usedMb = parseFloat((totalBytes / (1024 * 1024)).toFixed(2));
      if (usedMb !== bucket.usedMb) {
        await (this.prisma as any).storageBucket.update({
          where: { id: bucket.id },
          data: { usedMb },
        });
        bucket.usedMb = usedMb;
      }
    } catch (err: any) {
      this.logger.warn(
        `Could not list files for bucket ${bucket.name}: ${err.message}`,
      );
    }

    const canRevealCredentials = callerRole !== 'VIEWER';
    const { secretKey, ...safeBucket } = bucket;

    return {
      ...safeBucket,
      endpointUrl: this.normalizeEndpointUrl(bucket.endpointUrl, bucket.name),
      ...(canRevealCredentials
        ? { secretKey: this.encryption.decrypt(secretKey) }
        : {}),
      files,
    };
  }

  async uploadFile(
    userId: string,
    bucketId: string,
    file: Express.Multer.File,
    organizationId?: string,
  ) {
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

    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `${Date.now()}_${safeName}`;

    await this.s3.send(
      new PutObjectCommand({
        Bucket: bucket.name,
        Key: objectKey,
        Body: file.buffer,
        ContentType: file.mimetype,
      }),
    );

    const fileUrl = `${this.endpoint}/${bucket.name}/${objectKey}`;

    // Recalculate usage
    const newUsedMb = parseFloat(
      (bucket.usedMb + file.size / (1024 * 1024)).toFixed(2),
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
    const bucket = await this.findOne(userId, bucketId, organizationId);
    if (bucket.isPublic) {
      return { url: `${this.endpoint}/${bucket.name}/${objectKey}` };
    }

    // Generate 1-hour pre-signed URL for private objects
    const command = new GetObjectCommand({
      Bucket: bucket.name,
      Key: objectKey,
    });
    const presignedUrl = await getSignedUrl(this.s3, command, {
      expiresIn: 3600,
    });
    return { url: presignedUrl };
  }

  async deleteFile(
    userId: string,
    bucketId: string,
    objectKey: string,
    organizationId?: string,
  ) {
    const bucket = await this.findOne(userId, bucketId, organizationId);

    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: bucket.name,
        Key: objectKey,
      }),
    );

    try {
      const objects = await this.listAllObjects(bucket.name);
      const totalBytes = objects.reduce((acc, o) => acc + (o.Size || 0), 0);
      const usedMb = parseFloat((totalBytes / (1024 * 1024)).toFixed(2));
      await (this.prisma as any).storageBucket.update({
        where: { id: bucket.id },
        data: { usedMb },
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed to update bucket size after deleting ${objectKey}: ${err.message}`,
      );
    }

    return {
      success: true,
      message: `File '${objectKey}' deleted successfully.`,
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
