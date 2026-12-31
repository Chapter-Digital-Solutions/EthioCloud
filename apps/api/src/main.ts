import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from './app.module';

function loadEnvFiles() {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
    '/etc/secrets/.env',
  ];
  for (const file of candidates) {
    try {
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        if (process.env[key] !== undefined) continue;
        let value = trimmed.slice(eq + 1).trim();
        if (
          (value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))
        ) {
          value = value.slice(1, -1);
        }
        process.env[key] = value;
      }
    } catch {
      // Ignore unreadable env files.
    }
  }
}

/**
 * Syncs the database schema with the Prisma schema before the API starts, so
 * a new column cannot cause a missing-column 500 error after a deploy.
 */
function syncDatabaseSchema() {
  if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) return;
  if (process.env.AUTO_DB_SYNC === 'false') return;
  if (!process.env.DATABASE_URL) return;
  const candidates = [
    path.resolve(process.cwd(), 'packages/database'),
    path.resolve(process.cwd(), '../../packages/database'),
    path.resolve(__dirname, '../../../packages/database'),
    path.resolve(__dirname, '../../../../packages/database'),
  ];
  const pkgDir = candidates.find((p) =>
    fs.existsSync(path.join(p, 'prisma', 'schema.prisma')),
  );
  if (!pkgDir) {
    console.warn('[schema] packages/database not found; skipping schema sync.');
    return;
  }
  let prismaCli: string;
  try {
    prismaCli = require.resolve('prisma/build/index.js', {
      paths: [pkgDir, process.cwd()],
    });
  } catch {
    console.warn('[schema] Prisma CLI not found; skipping schema sync.');
    return;
  }
  const result = spawnSync(
    process.execPath,
    [prismaCli, 'db', 'push', '--skip-generate'],
    {
      cwd: pkgDir,
      env: process.env,
      encoding: 'utf8',
      timeout: 120000,
    },
  );
  if (result.status === 0) {
    console.log('[schema] Database schema is in sync.');
  } else {
    console.error(result.stdout || '');
    console.error(result.stderr || '');
    throw new Error(
      'Database schema sync failed. Check DATABASE_URL and the database connection.',
    );
  }
}

async function bootstrap() {
  loadEnvFiles();
  syncDatabaseSchema();
  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.use(cookieParser());

  // Enable CORS for frontend
  const allowedOrigins = (process.env.FRONTEND_URL ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  // In development the console can be opened as localhost or 127.0.0.1.
  // Both are the same machine, so allow either host on any local port.
  const isLocalDevOrigin = (origin: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      if (process.env.NODE_ENV !== 'production' && isLocalDevOrigin(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
  });

  // Global API prefix as per SDD (Section 8.1)
  app.setGlobalPrefix('api/v1');

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
    }),
  );

  const rawPort = process.env.PORT;
  const port =
    rawPort && rawPort !== '0' && !Number.isNaN(Number(rawPort))
      ? Number(rawPort)
      : 3011;
  await app.listen(port);
  console.log(`🚀 Semay API is running on: http://localhost:${port}/api/v1`);
}
bootstrap();
