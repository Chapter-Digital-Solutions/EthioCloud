jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
  Processor: () => () => {},
  WorkerHost: class {},
}));
jest.mock('bullmq', () => ({ Queue: class {}, Job: class {} }));

import {
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { ProjectsService } from './projects.service';
import { ProjectInsightsController } from './project-insights.controller';
import { GithubService } from '../github/github.service';

function buildProjects(projectRow: any) {
  const prisma: any = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', role: 'USER' }) },
    project: {
      findFirst: jest.fn().mockResolvedValue(projectRow),
      findMany: jest.fn().mockResolvedValue([projectRow]),
      findUnique: jest.fn().mockResolvedValue(null),
      update: jest.fn(async ({ data }: any) => ({ ...projectRow, ...data })),
    },
    environmentVariable: {
      count: jest.fn().mockResolvedValue(0),
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(async ({ create }: any) => ({ id: 'ev1', ...create })),
    },
  };
  const encryption: any = {
    encrypt: (v: string) => `enc:v1:${v}`,
    decrypt: (v: string) => v.replace('enc:v1:', ''),
  };
  const billing: any = {
    assertCanCreateProject: jest.fn().mockResolvedValue(undefined),
    assertProjectResourceLimits: jest.fn().mockResolvedValue(undefined),
  };
  const service = new ProjectsService(
    prisma,
    encryption,
    {} as any,
    {} as any,
    billing,
  );
  return { service, prisma };
}

const baseProject = {
  id: 'p1',
  name: 'shop-api',
  ownerId: 'u1',
  organizationId: 'org-1',
  webhookSecret: 'super-secret-webhook',
  deployments: [],
  domains: [{ domain: 'shop.example.et', verificationToken: 'dns-token' }],
  envVars: [
    { key: 'DATABASE_URL', value: 'enc:v1:postgres://secret', isSecret: true, environment: 'ALL' },
    { key: 'PUBLIC_FLAG', value: 'enc:v1:enabled', isSecret: false, environment: 'ALL' },
  ],
};

describe('Project security hardening', () => {
  it('VIEWER cannot read webhook secret, env values, or domain tokens', async () => {
    const { service } = buildProjects({ ...baseProject });
    const viewer: any = await service.findOne('u1', 'p1', 'org-1', 'VIEWER');
    expect(viewer.webhookSecret).toBeNull();
    expect(viewer.envVars.every((v: any) => v.value === '••••••••')).toBe(true);
    expect(viewer.domains[0].verificationToken).toBeUndefined();

    const dev: any = await service.findOne('u1', 'p1', 'org-1', 'DEVELOPER');
    expect(dev.webhookSecret).toBe('super-secret-webhook');
    expect(dev.envVars[0].value).toBe('••••••••');
    expect(dev.envVars[1].value).toBe('enabled');

    const list: any[] = await service.findAll('u1', 'org-1');
    expect(list[0].webhookSecret).toBeNull();
  });

  it('rejects shell/hostile project name, branch, and repository URL', async () => {
    const { service } = buildProjects({ ...baseProject });
    const dto: any = { name: 'ok-app', framework: 'nestjs' };
    await expect(
      service.create('u1', { ...dto, name: 'Bad Name; rm -rf /' }, 'org-1'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create('u1', { ...dto, branch: 'main"; curl evil #' }, 'org-1'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(
        'u1',
        { ...dto, repositoryUrl: 'https://169.254.169.254/repo.git' },
        'org-1',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(
        'u1',
        { ...dto, repositoryUrl: 'https://token@github.com/acme/api' },
        'org-1',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.create(
        'u1',
        { ...dto, repositoryUrl: 'file:///etc/passwd' },
        'org-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('env var keys cannot inject and values are encrypted at rest', async () => {
    const { service, prisma } = buildProjects({ ...baseProject });
    await expect(
      service.addOrUpdateEnvVar('u1', 'p1', 'BAD\nKEY=evil', 'x', true, 'ALL', 'org-1'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.addOrUpdateEnvVar('u1', 'p1', '1BAD', 'x', true, 'ALL', 'org-1'),
    ).rejects.toThrow(BadRequestException);

    const saved: any = await service.addOrUpdateEnvVar(
      'u1',
      'p1',
      'PUBLIC_FLAG',
      'enabled',
      false,
      'ALL',
      'org-1',
    );
    const stored = prisma.environmentVariable.upsert.mock.calls[0][0].create;
    expect(stored.value).toBe('enc:v1:enabled');
    expect(saved.value).toBe('enabled');
  });

  it('webhook secret rotation replaces the secret and audits', async () => {
    const { service, prisma } = buildProjects({ ...baseProject });
    const res: any = await service.rotateWebhookSecret('u1', 'p1', 'org-1');
    expect(res.webhookSecret).toMatch(/^[0-9a-f]{48}$/);
    expect(prisma.project.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { webhookSecret: res.webhookSecret },
      }),
    );
  });

  it('analytics test-event demo endpoint is removed', () => {
    expect(
      (ProjectInsightsController.prototype as any).recordTestEvent,
    ).toBeUndefined();
  });
});

describe('GitHub security hardening', () => {
  function buildGithub(projects: any[]) {
    const prisma: any = {
      project: {
        findMany: jest.fn().mockResolvedValue(projects),
        findFirst: jest.fn().mockResolvedValue(projects[0] || null),
      },
      oAuthAccount: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const deployments: any = {
      triggerDeployment: jest.fn().mockResolvedValue({ id: 'dep-1' }),
      cleanupPrPreviewDeployments: jest.fn().mockResolvedValue({
        cleanedCount: 0,
        stoppedDeploymentIds: [],
        cancelledDeploymentIds: [],
      }),
    };
    return { service: new GithubService(prisma, deployments), deployments };
  }

  const pushPayload = {
    ref: 'refs/heads/main',
    repository: {
      full_name: 'acme/shop-api',
      name: 'shop-api',
      html_url: 'https://github.com/acme/shop-api',
    },
    head_commit: { id: 'a'.repeat(40), message: 'ship' },
  };

  it('unsigned webhook never deploys, even when no secret is configured', async () => {
    const { service, deployments } = buildGithub([
      {
        id: 'p1',
        name: 'shop-api',
        repositoryUrl: 'https://github.com/acme/shop-api',
        webhookSecret: null,
        branch: 'main',
      },
    ]);
    const raw = Buffer.from(JSON.stringify(pushPayload));
    await expect(
      service.handleWebhook('push', pushPayload, undefined, raw),
    ).rejects.toThrow(ForbiddenException);
    expect(deployments.triggerDeployment).not.toHaveBeenCalled();
  });

  it('project-name-only matches never route a webhook', async () => {
    const { service, deployments } = buildGithub([
      {
        id: 'p1',
        name: 'shop-api',
        repositoryUrl: 'https://evil.example.com/acme/shop-api',
        webhookSecret: 's3cret',
        branch: 'main',
      },
    ]);
    const raw = Buffer.from(JSON.stringify(pushPayload));
    const sig =
      'sha256=' + crypto.createHmac('sha256', 's3cret').update(raw).digest('hex');
    const res: any = await service.handleWebhook('push', pushPayload, sig, raw);
    expect(res.success).toBe(false);
    expect(deployments.triggerDeployment).not.toHaveBeenCalled();
  });

  it('fork PRs are not auto-deployed', async () => {
    const { service, deployments } = buildGithub([
      {
        id: 'p1',
        name: 'shop-api',
        repositoryUrl: 'https://github.com/acme/shop-api',
        webhookSecret: 's3cret',
        branch: 'main',
      },
    ]);
    const payload = {
      action: 'opened',
      repository: pushPayload.repository,
      pull_request: {
        number: 7,
        title: 'evil',
        head: {
          ref: 'feat',
          sha: 'b'.repeat(40),
          repo: { full_name: 'attacker/shop-api' },
        },
        base: { repo: { full_name: 'acme/shop-api' } },
        user: { login: 'attacker' },
      },
    };
    const raw = Buffer.from(JSON.stringify(payload));
    const sig =
      'sha256=' + crypto.createHmac('sha256', 's3cret').update(raw).digest('hex');
    const res: any = await service.handleWebhook(
      'pull_request',
      payload,
      sig,
      raw,
    );
    expect(res.message).toMatch(/Fork/);
    expect(deployments.triggerDeployment).not.toHaveBeenCalled();
  });

  it('repo parameter traversal is rejected for branches/framework', async () => {
    const { service } = buildGithub([]);
    await expect(service.getBranches('u1', '../../user/repos')).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      service.detectFramework('u1', 'acme/shop-api/contents/../../user'),
    ).rejects.toThrow(BadRequestException);
  });
});
