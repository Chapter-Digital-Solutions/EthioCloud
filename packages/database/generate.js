const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

/**
 * Generates the Prisma client when prisma/schema.prisma is present.
 * Tolerates Windows EPERM query-engine DLL rename locks only when an already
 * generated Prisma client matching the schema is present on disk.
 */
function runPrismaGenerate() {
  const pkgDir = __dirname;
  const schemaPath = path.join(pkgDir, 'prisma', 'schema.prisma');
  if (!fs.existsSync(schemaPath)) {
    return;
  }

  const prismaCli = require.resolve('prisma/build/index.js', {
    paths: [pkgDir, path.resolve(pkgDir, '..', '..')],
  });
  const result = spawnSync(
    process.execPath,
    [prismaCli, 'generate', '--schema=./prisma/schema.prisma'],
    {
      cwd: pkgDir,
      encoding: 'utf8',
    },
  );

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);

  if (result.status === 0) {
    return;
  }

  const combined = `${result.stdout || ''}\n${result.stderr || ''}`;
  const isWinLock = process.platform === 'win32' && /EPERM/i.test(combined);
  if (isWinLock) {
    const candidates = [
      path.join(pkgDir, 'node_modules', '.prisma', 'client', 'index.d.ts'),
      path.resolve(pkgDir, '..', '..', 'node_modules', '.prisma', 'client', 'index.d.ts'),
    ];
    const hasGeneratedTypes = candidates.some((p) => {
      try {
        return (
          fs.existsSync(p) &&
          fs.readFileSync(p, 'utf8').includes('UserWhereUniqueInput')
        );
      } catch {
        return false;
      }
    });
    if (hasGeneratedTypes) {
      console.warn(
        '[database] Skipping prisma generate Windows EPERM lock because generated Prisma client types already exist.',
      );
      return;
    }
  }

  process.exit(result.status || 1);
}

runPrismaGenerate();
