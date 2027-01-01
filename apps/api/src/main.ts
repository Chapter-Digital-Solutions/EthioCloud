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
  // Production must use reviewed migrations (prisma migrate deploy), never
  // an implicit db push at boot: db push can drop/alter columns silently.
  if (process.env.NODE_ENV === 'production') {
    console.log(
      '[schema] Production: skipping auto schema sync. Run `prisma migrate deploy` before starting.',
    );
    return;
  }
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
  app.enableShutdownHooks();
  // Hard shutdown deadline: a hanging Redis/BullMQ/Prisma close must not
  // make SIGTERM look ignored (observed in clean-extract run without Redis).
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    const timeoutMs = Math.max(
      1000,
      parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '10000', 10) || 10000,
    );
    console.log(`[shutdown] ${signal} received, closing (deadline ${timeoutMs}ms)`);
    const force = setTimeout(() => {
      console.error('[shutdown] deadline exceeded, forcing exit');
      process.exit(0);
    }, timeoutMs);
    force.unref?.();
    app
      .close()
      .catch(() => undefined)
      .finally(() => {
        clearTimeout(force);
        process.exit(0);
      });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  // Security headers on every API response (no helmet dependency needed).
  app.use((_req: any, res: any, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains',
      );
    }
    // API responses may contain tenant data/secrets metadata: never cache.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Enable CORS for frontend
  const allowedOrigins = (process.env.FRONTEND_URL ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  // In development the console can be opened as localhost or 127.0.0.1.
  // Both are the same machine, so allow either host on any local port.
  const isLocalDevOrigin = (origin: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  // Public beacons embedded in customers' own sites (analytics/vitals
  // telemetry, public toggle evaluation) must work from any origin. They
  // carry no session: answer them with a wildcard origin and NO
  // credentials, so a cross-site page can never read authenticated data.
  app.use((req: any, res: any, next: () => void) => {
    const url = String(req.originalUrl || req.url || '');
    if (
      url.startsWith('/api/v1/telemetry/') ||
      url.startsWith('/api/v1/public/toggles')
    ) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      res.setHeader('Access-Control-Max-Age', '86400');
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
    }
    next();
  });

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
      : 3001;
  await app.listen(port);
  console.log(`🚀 Semay API is running on: http://localhost:${port}/api/v1`);
}
bootstrap();
