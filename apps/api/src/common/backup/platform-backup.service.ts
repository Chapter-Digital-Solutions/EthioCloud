import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { spawn } from 'child_process';
import * as crypto from 'crypto';

const PLATFORM_BACKUP_BUCKET = 'semay-platform-backups';

@Injectable()
export class PlatformBackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlatformBackupService.name);
  private s3: S3Client;
  private timer: NodeJS.Timeout | null = null;

  constructor() {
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
        accessKeyId: process.env.MINIO_ACCESS_KEY || 'admin',
        secretAccessKey: process.env.MINIO_SECRET_KEY || 'password',
      },
      forcePathStyle: true,
    });
  }

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.JEST_WORKER_ID !== undefined ||
      process.env.PLATFORM_BACKUP_ENABLED === 'false'
    ) {
      return;
    }
    const intervalMs = Number(
      process.env.PLATFORM_BACKUP_INTERVAL_MS || 24 * 60 * 60 * 1000,
    );
    this.timer = setInterval(() => {
      this.backupNow().catch((err) =>
        this.logger.warn(
          `Scheduled platform DB backup failed: ${err?.message || err}`,
        ),
      );
    }, intervalMs);
    this.timer.unref?.();
    this.logger.log(
      `Scheduled platform DB backups every ${Math.round(intervalMs / 60000)}m to MinIO (${PLATFORM_BACKUP_BUCKET}).`,
    );
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async ensureBucket() {
    try {
      await this.s3.send(
        new HeadBucketCommand({ Bucket: PLATFORM_BACKUP_BUCKET }),
      );
    } catch {
      await this.s3.send(
        new CreateBucketCommand({ Bucket: PLATFORM_BACKUP_BUCKET }),
      );
    }
  }

  private runCapture(
    cmd: string,
    args: string[],
    input?: Buffer,
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout.on('data', (c) => stdout.push(Buffer.from(c)));
      child.stderr.on('data', (c) => stderr.push(Buffer.from(c)));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          return reject(
            new Error(
              `${cmd} exited with code ${code}: ${Buffer.concat(stderr).toString('utf8')}`,
            ),
          );
        }
        resolve(Buffer.concat(stdout));
      });
      if (input) {
        child.stdin.write(input);
      }
      child.stdin.end();
    });
  }

  private async dumpDatabase(): Promise<Buffer> {
    const dbUrl = process.env.DATABASE_URL;
    if (dbUrl) {
      try {
        return await this.runCapture('pg_dump', [
          '--clean',
          '--if-exists',
          dbUrl,
        ]);
      } catch {
        // Fallback to docker exec when pg_dump is not installed on host
      }
    }
    const user = process.env.POSTGRES_USER || 'ethiocloud';
    const db = process.env.POSTGRES_DB || 'ethiocloud_db';
    const container = process.env.POSTGRES_CONTAINER || 'ethiocloud-postgres-1';
    return this.runCapture('docker', [
      'exec',
      container,
      'pg_dump',
      '--clean',
      '--if-exists',
      '-U',
      user,
      db,
    ]);
  }

  private async applyRestore(sqlBuffer: Buffer): Promise<void> {
    const dbUrl = process.env.DATABASE_URL;
    if (dbUrl) {
      try {
        await this.runCapture('psql', [dbUrl], sqlBuffer);
        return;
      } catch {
        // Fallback to docker exec when psql is not installed on host
      }
    }
    const user = process.env.POSTGRES_USER || 'ethiocloud';
    const db = process.env.POSTGRES_DB || 'ethiocloud_db';
    const container = process.env.POSTGRES_CONTAINER || 'ethiocloud-postgres-1';
    await this.runCapture(
      'docker',
      ['exec', '-i', container, 'psql', '-U', user, db],
      sqlBuffer,
    );
  }

  private computeSha256(buf: Buffer): string {
    return crypto.createHash('sha256').update(buf).digest('hex');
  }

  private validateSqlDump(buf: Buffer): { valid: boolean; reason?: string } {
    if (!buf || buf.length === 0) {
      return { valid: false, reason: 'Backup snapshot is empty (0 bytes).' };
    }
    const sample = buf.subarray(0, Math.min(buf.length, 4096));
    if (sample.includes(0)) {
      return {
        valid: false,
        reason: 'Backup snapshot appears binary or corrupted (unexpected NUL byte).',
      };
    }
    const text = sample.toString('utf8');
    const looksLikeSql =
      /--\s*PostgreSQL database dump/i.test(text) ||
      /^\s*(?:--|SET\s+|CREATE\s+|DROP\s+|ALTER\s+|COPY\s+|INSERT\s+|BEGIN;|SELECT\s+)/im.test(
        text,
      );
    if (!looksLikeSql) {
      return {
        valid: false,
        reason: 'Backup snapshot does not contain valid PostgreSQL SQL statements.',
      };
    }
    return { valid: true };
  }

  async backupNow() {
    await this.ensureBucket();
    const dumpBuffer = await this.dumpDatabase();
    const sqlCheck = this.validateSqlDump(dumpBuffer);
    if (!sqlCheck.valid) {
      throw new BadRequestException(sqlCheck.reason || 'Generated backup is invalid.');
    }
    const sha256 = this.computeSha256(dumpBuffer);
    const key = `platform-db-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;
    await this.s3.send(
      new PutObjectCommand({
        Bucket: PLATFORM_BACKUP_BUCKET,
        Key: key,
        Body: dumpBuffer,
        ContentType: 'application/sql',
        Metadata: { sha256 },
      }),
    );
    const sizeMb = parseFloat((dumpBuffer.length / (1024 * 1024)).toFixed(4));
    this.logger.log(
      `Platform DB backup uploaded: ${key} (${sizeMb} MB, sha256=${sha256.slice(0, 12)}...)`,
    );
    return {
      bucket: PLATFORM_BACKUP_BUCKET,
      key,
      sizeMb,
      sha256,
      createdAt: new Date().toISOString(),
    };
  }

  async listBackups() {
    await this.ensureBucket();
    const res = await this.s3.send(
      new ListObjectsV2Command({ Bucket: PLATFORM_BACKUP_BUCKET }),
    );
    return (res.Contents || [])
      .map((obj) => ({
        key: obj.Key || '',
        sizeBytes: obj.Size || 0,
        lastModified: obj.LastModified?.toISOString() || '',
      }))
      .sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1));
  }

  private async fetchAndVerifyBackup(key: string) {
    if (!key || !key.trim()) {
      throw new BadRequestException('Backup key is required.');
    }
    await this.ensureBucket();
    const res = await this.s3.send(
      new GetObjectCommand({ Bucket: PLATFORM_BACKUP_BUCKET, Key: key }),
    );
    const chunks: Buffer[] = [];
    for await (const chunk of res.Body as any) {
      chunks.push(Buffer.from(chunk));
    }
    const sqlBuffer = Buffer.concat(chunks);
    const actualSha256 = this.computeSha256(sqlBuffer);

    let metadata = (res as any).Metadata as Record<string, string> | undefined;
    if (!metadata || !metadata.sha256) {
      try {
        const head = await this.s3.send(
          new HeadObjectCommand({ Bucket: PLATFORM_BACKUP_BUCKET, Key: key }),
        );
        metadata = head.Metadata;
      } catch {
        // Ignore HeadObject fallback failures when metadata is unavailable
      }
    }

    const expectedSha256 =
      typeof metadata?.sha256 === 'string' && metadata.sha256.trim()
        ? metadata.sha256.trim().toLowerCase()
        : null;
    const sqlCheck = this.validateSqlDump(sqlBuffer);

    let valid = true;
    let reason = expectedSha256
      ? 'SHA-256 checksum and SQL structure verified.'
      : 'SQL structure verified (legacy backup without SHA-256 metadata).';

    if (expectedSha256 && expectedSha256 !== actualSha256) {
      valid = false;
      reason = `Backup integrity check failed: SHA-256 mismatch (expected ${expectedSha256.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}...).`;
    } else if (!sqlCheck.valid) {
      valid = false;
      reason = sqlCheck.reason || 'Backup SQL validation failed.';
    }

    return {
      sqlBuffer,
      verification: {
        valid,
        key,
        bytes: sqlBuffer.length,
        sha256: actualSha256,
        expectedSha256,
        hasChecksumMetadata: Boolean(expectedSha256),
        reason,
      },
    };
  }

  async verifyBackup(key: string) {
    const { verification } = await this.fetchAndVerifyBackup(key);
    return verification;
  }

  async restoreBackup(key: string) {
    const { sqlBuffer, verification } = await this.fetchAndVerifyBackup(key);
    if (!verification.valid) {
      throw new BadRequestException(verification.reason);
    }
    await this.applyRestore(sqlBuffer);
    this.logger.log(
      `Platform DB restored from MinIO backup: ${key} (sha256=${verification.sha256.slice(0, 12)}...)`,
    );
    return {
      restored: true,
      key,
      bytes: sqlBuffer.length,
      sha256: verification.sha256,
      verified: true,
    };
  }
}
