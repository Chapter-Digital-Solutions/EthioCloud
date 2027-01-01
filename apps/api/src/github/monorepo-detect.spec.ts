import { detectMonorepoServices, isMonorepo } from './monorepo-detect';

describe('detectMonorepoServices', () => {
  it('detects frontend + backend in apps/* and drops the workspace root shell', () => {
    const services = detectMonorepoServices([
      'package.json',
      'pnpm-workspace.yaml',
      'apps/web/package.json',
      'apps/web/next.config.ts',
      'apps/web/app/page.tsx',
      'apps/api/package.json',
      'apps/api/nest-cli.json',
      'apps/api/src/main.ts',
      'packages/ui/package.json',
      'packages/ui/src/index.ts',
    ]);
    // packages/ui is a bare package.json library — still listed so the
    // user can deselect it; web/api must be classified correctly.
    const web = services.find((s) => s.rootDirectory === 'apps/web');
    const api = services.find((s) => s.rootDirectory === 'apps/api');
    expect(web).toMatchObject({ framework: 'nextjs', appType: 'FULLSTACK_SSR', suggestedName: 'web' });
    expect(api).toMatchObject({ framework: 'nestjs', appType: 'BACKEND', suggestedName: 'api' });
    expect(services.some((s) => s.rootDirectory === '')).toBe(false);
    expect(isMonorepo(services)).toBe(true);
  });

  it('detects a classic frontend/ + backend/ split', () => {
    const services = detectMonorepoServices([
      'frontend/package.json',
      'frontend/vite.config.ts',
      'backend/requirements.txt',
      'backend/main.py',
    ]);
    expect(services).toHaveLength(2);
    expect(services[0]).toMatchObject({ rootDirectory: 'backend', framework: 'fastapi' });
    expect(services[1]).toMatchObject({ rootDirectory: 'frontend', framework: 'vite', appType: 'FRONTEND_STATIC' });
  });

  it('single app at root is not a monorepo', () => {
    const services = detectMonorepoServices([
      'package.json',
      'next.config.js',
      'app/page.tsx',
    ]);
    expect(services).toHaveLength(1);
    expect(services[0].rootDirectory).toBe('');
    expect(isMonorepo(services)).toBe(false);
  });

  it('ignores node_modules, tests and nested services inside a service', () => {
    const services = detectMonorepoServices([
      'apps/web/package.json',
      'apps/web/vite.config.ts',
      'apps/web/node_modules/react/package.json',
      'apps/web/tests/fixtures/package.json',
      'apps/web/admin/package.json',
      'apps/web/admin/vite.config.ts',
    ]);
    expect(services.map((s) => s.rootDirectory)).toEqual(['apps/web']);
  });

  it('returns nothing for a repo with no deployable markers', () => {
    expect(detectMonorepoServices(['README.md', 'docs/guide.md'])).toEqual([]);
  });
});
