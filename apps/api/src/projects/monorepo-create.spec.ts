jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import { ProjectsService } from './projects.service';

function makeService(takenNames: string[] = []) {
  const created: any[] = [];
  const prisma: any = {
    project: {
      findUnique: jest.fn(async ({ where }: any) =>
        takenNames.includes(where.name) ? { id: 'existing' } : null,
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { id: `proj-${created.length + 1}`, ...data, envVars: [] };
        created.push(row);
        return row;
      }),
    },
    systemSetting: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const svc = new ProjectsService(
    prisma,
    { encrypt: (v: string) => `enc(${v})`, decrypt: (v: string) => v } as any,
    { triggerDeployment: jest.fn().mockResolvedValue({ id: 'dep-1' }) } as any,
    {} as any,
    { assertCanCreateProject: jest.fn().mockResolvedValue(undefined) } as any,
  );
  return { svc, created };
}

describe('ProjectsService.createMonorepo', () => {
  it('creates one project per service with its rootDirectory, sharing the repo', async () => {
    const { svc, created } = makeService();
    const res = await svc.createMonorepo('user-1', {
      repositoryUrl: 'https://github.com/semay/shop',
      branch: 'main',
      services: [
        { name: 'shop-web', framework: 'nextjs', appType: 'FULLSTACK_SSR', rootDirectory: 'apps/web' },
        { name: 'shop-api', framework: 'nestjs', appType: 'BACKEND', rootDirectory: 'apps/api' },
      ],
    });
    expect(res.created).toHaveLength(2);
    expect(res.failures).toEqual([]);
    expect(created.map((c) => c.rootDirectory)).toEqual(['apps/web', 'apps/api']);
    expect(created.every((c) => c.repositoryUrl === 'https://github.com/semay/shop')).toBe(true);
    // Each service gets its own webhook secret (returned to the creating
    // OWNER/DEVELOPER only, same as single-project create).
    expect(created[0].webhookSecret).toBeTruthy();
    expect(created[0].webhookSecret).not.toBe(created[1].webhookSecret);
  });

  it('keeps created services and reports failures instead of rolling back', async () => {
    const { svc } = makeService(['shop-api']);
    const res = await svc.createMonorepo('user-1', {
      repositoryUrl: 'https://github.com/semay/shop',
      services: [
        { name: 'shop-web', framework: 'nextjs', rootDirectory: 'apps/web' },
        { name: 'shop-api', framework: 'nestjs', rootDirectory: 'apps/api' },
      ],
    });
    expect(res.created).toHaveLength(1);
    expect(res.failures).toHaveLength(1);
    expect(res.failures[0].name).toBe('shop-api');
    expect(res.message).toMatch(/1 failed/);
  });

  it('rejects non-GitHub repos, duplicate names and traversal root directories', async () => {
    const { svc } = makeService();
    await expect(
      svc.createMonorepo('user-1', {
        repositoryUrl: 'https://evil.com/a/b',
        services: [{ name: 'x-app', framework: 'nodejs' }],
      }),
    ).rejects.toThrow(/github\.com/);
    await expect(
      svc.createMonorepo('user-1', {
        repositoryUrl: 'https://github.com/semay/shop',
        services: [
          { name: 'same-name', framework: 'nodejs', rootDirectory: 'a' },
          { name: 'same-name', framework: 'nodejs', rootDirectory: 'b' },
        ],
      }),
    ).rejects.toThrow(/different project name/);
    await expect(
      svc.createMonorepo('user-1', {
        repositoryUrl: 'https://github.com/semay/shop',
        services: [{ name: 'x-app', framework: 'nodejs', rootDirectory: '../etc' }],
      }),
    ).rejects.toThrow(/root directory/i);
  });
});
