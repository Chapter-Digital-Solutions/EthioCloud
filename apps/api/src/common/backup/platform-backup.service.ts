import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { spawn } from 'child_process';
import * as crypto from 'crypto';
import { redactSecrets } from '../util/redact.util';

const PLATFORM_BACKUP_BUCKET = 'semay-platform-backups';
const BACKUP_KEY_PATTERN = /^platform-db-[A-Za-z0-9._-]+\.sql$/;
const DEFAULT_RETENTION = 14;

/**
 * Platform database backups to MinIO.
 *
 * Honest scope: this backs up the platform Postgres database only, into
 * the same MinIO deployment. It does NOT protect against losing the host
 * or the MinIO volume itself — operators must copy the
 * `semay-platform-backups` bucket off-host (see docker-compose.prod.yml).
 *
 * Safety properties:
 * - pg_dump/psql run argv-only; the DB password travels via PGPASSWORD
 *   env, never argv (visible in `ps`) or logs.
 * - A dump that is empty or does not look like pg_dump output is refused,
 *   not uploaded as a "successful" backup.
 * - Each backup carries a sha256 checksum in object metadata; restore
 *   verifies it when present and refuses corrupt/truncated objects.
 * - Restore validates the key, takes a fresh pre-restore backup first
 *   (aborting if that fails), and applies with ON_ERROR_STOP so a partial
 *   restore cannot report success.
 * - The docker-exec fallback is used only when the local binary is
 *   missing (ENOENT), never to re-run a half-applied restore.
 * - Old backups are pruned to PLATFORM_BACKUP_RETENTION (default 14).
 */
@Injectable()
export class PlatformBackupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlatformBackupService.name);
  private s3: S3Client | null = null;
  private timer: NodeJS.Timeout | null = null;

  private getS3(): S3Client {
    if (this.s3) return this.s3;
    const accessKeyId = process.env.MINIO_ACCESS_KEY;
    const secretAccessKey = process.env.MINIO_SECRET_KEY;
    if (
      process.env.NODE_ENV === 'production' &&
      (!accessKeyId || !secretAccessKey)
    ) {
      throw new Error(
        'MINIO_ACCESS_KEY and MINIO_SECRET_KEY must be set in production; refusing to use default MinIO credentials for platform backups.',
      );
    }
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
        accessKeyId: accessKeyId || 'admin',
        secretAccessKey: secretAccessKey || 'password',
      },
      forcePathStyle: true,
    });
    return this.s3;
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
    if (!Number.isFinite(intervalMs) || intervalMs < 60_000) {
      this.logger.warn(
        'PLATFORM_BACKUP_INTERVAL_MS is invalid; scheduled backups disabled.',
      );
      return;
    }
    this.timer = setInterval(() => {
      this.backupNow().catch((err) =>
        this.logger.warn(
          `Scheduled platform DB backup failed: ${redactSecrets(err?.message || err)}`,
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
    const s3 = this.getS3();
    try {
      await s3.send(new HeadBucketCommand({ Bucket: PLATFORM_BACKUP_BUCKET }));
    } catch {
      await s3.send(
        new CreateBucketCommand({ Bucket: PLATFORM_BACKUP_BUCKET }),
      );
    }
  }

  private runCapture(
    cmd: string,
    args: string[],
    input?: Buffer,
    env?: NodeJS.ProcessEnv,
  ): Promise<Buffer> {
    const timeoutMs = Number(
      process.env.PLATFORM_BACKUP_TIMEOUT_MS || 10 * 60 * 1000,
    );
    const maxBytes = Number(
      process.env.PLATFORM_BACKUP_MAX_BYTES || 2 * 1024 * 1024 * 1024,
    );
    return new Promise((resolve, reject) => {
      const child = spawn(cmd, args, {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: env ?? process.env,
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`${cmd} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();
      child.stdout.on('data', (c) => {
        stdoutBytes += c.length;
        if (stdoutBytes > maxBytes) {
          child.kill('SIGKILL');
          clearTimeout(timer);
          reject(
            new Error(
              `${cmd} output exceeded the ${Math.round(maxBytes / (1024 * 1024))} MB backup size limit.`,
            ),
          );
          return;
        }
        stdout.push(Buffer.from(c));
      });
      child.stderr.on('data', (c) => {
        if (Buffer.concat(stderr).length < 1024 * 1024) {
          stderr.push(Buffer.from(c));
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          return reject(
            new Error(
              redactSecrets(
                `${cmd} exited with code ${code}: ${Buffer.concat(stderr).toString('utf8').slice(0, 2000)}`,
              ),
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

  /**
   * Connection settings for pg_dump/psql with the password in env only.
   * Returns null when DATABASE_URL is absent/unparseable.
   */
  private pgEnv(): { env: NodeJS.ProcessEnv; dbName: string } | null {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) return null;
    try {
      const url = new URL(dbUrl);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        PGHOST: url.hostname,
        PGPORT: url.port || '5432',
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGSSLMODE: url.searchParams.get('sslmode') || process.env.PGSSLMODE,
      };
      return { env, dbName: url.pathname.replace(/^\//, '') };
    } catch {
      return null;
    }
  }

  private isMissingBinary(err: any): boolean {
    return err?.code === 'ENOENT';
  }

  private async dumpDatabase(): Promise<Buffer> {
    const pg = this.pgEnv();
    if (pg) {
      try {
        return await this.runCapture(
          'pg_dump',
          ['--clean', '--if-exists', '--no-owner', pg.dbName],
          undefined,
          pg.env,
        );
      } catch (err) {
        if (!this.isMissingBinary(err)) throw err;
        // pg_dump not installed on this host: docker exec fallback below.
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
      '--no-owner',
      '-U',
      user,
      db,
    ]);
  }

  private async applyRestore(sqlBuffer: Buffer): Promise<void> {
    const pg = this.pgEnv();
    if (pg) {
      try {
        await this.runCapture(
          'psql',
          ['-v', 'ON_ERROR_STOP=1', '--single-transaction', pg.dbName],
          sqlBuffer,
          pg.env,
        );
        return;
      } catch (err) {
        // Never re-run a restore that may have partially applied; only a
        // missing local binary justifies the docker-exec fallback.
        if (!this.isMissingBinary(err)) throw err;
      }
    }
    const user = process.env.POSTGRES_USER || 'ethiocloud';
    const db = process.env.POSTGRES_DB || 'ethiocloud_db';
    const container = process.env.POSTGRES_CONTAINER || 'ethiocloud-postgres-1';
    await this.runCapture(
      'docker',
      [
        'exec',
        '-i',
        container,
        'psql',
        '-v',
        'ON_ERROR_STOP=1',
        '--single-transaction',
        '-U',
        user,
        db,
      ],
      sqlBuffer,
    );
  }

  private assertLooksLikePgDump(buf: Buffer): void {
    if (buf.length === 0) {
      throw new Error('Database dump is empty; refusing to store it as a backup.');
    }
    const head = buf.subarray(0, 8192).toString('utf8');
    if (
      !/PostgreSQL database dump|CREATE TABLE|COPY .* FROM stdin|INSERT INTO/i.test(
        head,
      ) &&
      !/CREATE TABLE|COPY .* FROM stdin/i.test(buf.toString('utf8', 0, Math.min(buf.length, 1024 * 1024)))
    ) {
      throw new Error(
        'Database dump does not look like pg_dump output; refusing to store or restore it.',
      );
    }
  }

  async backupNow() {
    await this.ensureBucket();
    const dumpBuffer = await this.dumpDatabase();
    this.assertLooksLikePgDump(dumpBuffer);
    const sha256 = crypto.createHash('sha256').update(dumpBuffer).digest('hex');
    const key = `platform-db-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`;
    await this.getS3().send(
      new PutObjectCommand({
        Bucket: PLATFORM_BACKUP_BUCKET,
        Key: key,
        Body: dumpBuffer,
        ContentType: 'application/sql',
        Metadata: { sha256 },
      }),
    );
    const sizeMb = parseFloat((dumpBuffer.length / (1024 * 1024)).toFixed(4));
    this.logger.log(`Platform DB backup uploaded: ${key} (${sizeMb} MB)`);
    await this.pruneOldBackups().catch((err) =>
      this.logger.warn(
        `Backup retention prune failed: ${redactSecrets(err?.message || err)}`,
      ),
    );
    return {
      bucket: PLATFORM_BACKUP_BUCKET,
      key,
      sizeMb,
      sha256,
      createdAt: new Date().toISOString(),
    };
  }

  private async pruneOldBackups(): Promise<void> {
    const retention = Number(
      process.env.PLATFORM_BACKUP_RETENTION || DEFAULT_RETENTION,
    );
    if (!Number.isFinite(retention) || retention <= 0) return;
    const backups = await this.listBackups();
    const excess = backups.slice(Math.floor(retention));
    for (const old of excess) {
      await this.getS3().send(
        new DeleteObjectCommand({
          Bucket: PLATFORM_BACKUP_BUCKET,
          Key: old.key,
        }),
      );
      this.logger.log(`Pruned old platform DB backup: ${old.key}`);
    }
  }

  async listBackups() {
    await this.ensureBucket();
    const items: Array<{ key: string; sizeBytes: number; lastModified: string }> =
      [];
    let continuationToken: string | undefined;
    do {
      const res = await this.getS3().send(
        new ListObjectsV2Command({
          Bucket: PLATFORM_BACKUP_BUCKET,
          ContinuationToken: continuationToken,
        }),
      );
      for (const obj of res.Contents || []) {
        if (obj.Key && BACKUP_KEY_PATTERN.test(obj.Key)) {
          items.push({
            key: obj.Key,
            sizeBytes: obj.Size || 0,
            lastModified: obj.LastModified?.toISOString() || '',
          });
        }
      }
      continuationToken = res.IsTruncated
        ? res.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return items.sort((a, b) => (a.lastModified < b.lastModified ? 1 : -1));
  }

  async restoreBackup(key: string) {
    if (!BACKUP_KEY_PATTERN.test(key || '')) {
      throw new Error(
        'Invalid backup key. Choose a platform-db-*.sql backup from the list.',
      );
    }
    await this.ensureBucket();

    const head = await this.getS3().send(
      new HeadObjectCommand({ Bucket: PLATFORM_BACKUP_BUCKET, Key: key }),
    );
    const expectedSha256 = head.Metadata?.sha256;

    const res = await this.getS3().send(
      new GetObjectCommand({ Bucket: PLATFORM_BACKUP_BUCKET, Key: key }),
    );
    const chunks: Buffer[] = [];
    let total = 0;
    const maxBytes = Number(
      process.env.PLATFORM_BACKUP_MAX_BYTES || 2 * 1024 * 1024 * 1024,
    );
    for await (const chunk of res.Body as any) {
      total += chunk.length;
      if (total > maxBytes) {
        throw new Error('Backup object exceeds the maximum restore size.');
      }
      chunks.push(Buffer.from(chunk));
    }
    const sqlBuffer = Buffer.concat(chunks);
    this.assertLooksLikePgDump(sqlBuffer);

    if (expectedSha256) {
      const actual = crypto
        .createHash('sha256')
        .update(sqlBuffer)
        .digest('hex');
      if (actual !== expectedSha256) {
        throw new Error(
          'Backup integrity check failed (sha256 mismatch). The stored backup is corrupt; restore refused.',
        );
      }
    } else {
      this.logger.warn(
        `Backup ${key} has no stored checksum (created before integrity checks); restoring without verification.`,
      );
    }

    // Safety net: snapshot the current database first. If that fails, do
    // not destroy the only copy of current state.
    const safety = await this.backupNow();
    this.logger.warn(
      `Pre-restore safety backup created: ${safety.key}. Now restoring ${key}.`,
    );

    await this.applyRestore(sqlBuffer);
    this.logger.log(`Platform DB restored from MinIO backup: ${key}`);
    return {
      restored: true,
      key,
      bytes: sqlBuffer.length,
      safetyBackupKey: safety.key,
      checksumVerified: Boolean(expectedSha256),
    };
  }
}
