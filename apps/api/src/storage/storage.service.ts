import {
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
  Optional,
  Logger,
} from '@nestjs/common';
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

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private s3: S3Client;
  private readonly endpoint: string;
  private readonly accessKey: string;
  private readonly secretKey: string;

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
        endpointUrl: `${this.endpoint}/${dto.name}`,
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
    return created;
  }

  async findAll(userId: string, organizationId?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const where =
      user?.role === 'ADMIN' && !organizationId
        ? {}
        : workspaceWhere(userId, organizationId);

    return (this.prisma as any).storageBucket.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(userId: string, id: string, organizationId?: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    const where =
      user?.role === 'ADMIN' && !organizationId
        ? { id }
        : { id, ...workspaceWhere(userId, organizationId) };

    const bucket = await (this.prisma as any).storageBucket.findFirst({
      where,
    });
    if (!bucket) {
      throw new NotFoundException('Storage bucket not found');
    }

    // Fetch live files list from MinIO
    let files: any[] = [];
    try {
      const objects = await this.s3.send(
        new ListObjectsV2Command({ Bucket: bucket.name }),
      );
      files = (objects.Contents || []).map((obj) => ({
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

    return {
      ...bucket,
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

    return {
      success: true,
      message: `File '${objectKey}' deleted successfully.`,
    };
  }

  async deleteBucket(userId: string, bucketId: string, organizationId?: string) {
    const bucket = await this.findOne(userId, bucketId, organizationId);

    // Delete all objects inside bucket first
    try {
      const objects = await this.s3.send(
        new ListObjectsV2Command({ Bucket: bucket.name }),
      );
      for (const obj of objects.Contents || []) {
        if (obj.Key) {
          await this.s3.send(
            new DeleteObjectCommand({ Bucket: bucket.name, Key: obj.Key }),
          );
        }
      }
      await this.s3.send(new DeleteBucketCommand({ Bucket: bucket.name }));
    } catch (e: any) {
      this.logger.warn(`MinIO bucket delete error: ${e.message}`);
    }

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
