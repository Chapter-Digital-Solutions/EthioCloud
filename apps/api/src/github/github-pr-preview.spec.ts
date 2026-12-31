jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import * as crypto from 'crypto';
import { ForbiddenException } from '@nestjs/common';
import { AppRunnerService } from '../deployments/app-runner.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { GithubService } from './github.service';

describe('GitHub PR Preview Lifecycle & Cleanup', () => {
  it('verifies X-Hub-Signature-256 against rawBody and cleans up preview deployments when PR closes', async () => {
    const cleanupSpy = jest.fn().mockResolvedValue({
      cleanedCount: 2,
      stoppedDeploymentIds: ['dep-ready-1'],
      cancelledDeploymentIds: ['dep-queued-2'],
    });
    const triggerSpy = jest.fn().mockResolvedValue({ id: 'dep-open-1' });

    const mockPrisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'proj-1',
          name: 'sheger-api',
          branch: 'main',
          repositoryUrl: 'https://github.com/semay/sheger-api',
          webhookSecret: 'super-secret-key',
        }),
      },
    } as any;

    const githubService = new GithubService(mockPrisma, {
      cleanupPrPreviewDeployments: cleanupSpy,
      triggerDeployment: triggerSpy,
    } as any);

    const payload = {
      action: 'closed',
      repository: {
        name: 'sheger-api',
        full_name: 'semay/sheger-api',
        html_url: 'https://github.com/semay/sheger-api',
      },
      pull_request: {
        number: 42,
        title: 'Add Telebirr callback',
        head: { ref: 'feat/telebirr', sha: 'abcdef123456' },
        user: { login: 'sara' },
      },
    };

    // Formatted raw body intentionally differs from JSON.stringify(payload)
    const rawBody = Buffer.from(JSON.stringify(payload, null, 2));
    const validRawSig =
      'sha256=' +
      crypto
        .createHmac('sha256', 'super-secret-key')
        .update(rawBody)
        .digest('hex');

    await expect(
      githubService.handleWebhook(
        'pull_request',
        payload,
        'sha256=bad',
        rawBody,
      ),
    ).rejects.toThrow(ForbiddenException);

    const closeRes = await githubService.handleWebhook(
      'pull_request',
      payload,
      validRawSig,
      rawBody,
    );

    expect(cleanupSpy).toHaveBeenCalledWith('proj-1', 42, 'feat/telebirr');
    expect(triggerSpy).not.toHaveBeenCalled();
    expect(closeRes).toEqual({
      success: true,
      message:
        'PR #42 closed. Cleaned up 2 preview deployment(s) and removed preview proxy route.',
      cleanedDeployments: 2,
      stoppedDeploymentIds: ['dep-ready-1'],
      cancelledDeploymentIds: ['dep-queued-2'],
    });
  });

  it('stops preview containers, cancels queued builds, deletes Caddy routes, and preserves production tracking', async () => {
    const removeRouteMock = jest.fn().mockResolvedValue(undefined);
    const mockProxy = {
      getPreviewSubdomainHost: jest.fn(
        (name: string, tag: string) => `${name}-${tag}.localhost`,
      ),
      removeRoute: removeRouteMock,
    } as any;

    const appRunner = new AppRunnerService(mockProxy);
    const execSpy = jest
      .spyOn(appRunner as any, 'execCapture')
      .mockResolvedValue('');

    // Simulate active production container tracked in runningApps
    (appRunner as any).runningApps.set('proj-1', {
      projectId: 'proj-1',
      projectName: 'sheger-api',
      port: 4001,
      containerId: 'prod-container-999',
      imageName: 'semay/sheger-api:prod',
      publicUrl: 'http://sheger-api.localhost:8080',
    });

    // Stopping an old container ID must not wipe live production entry
    await appRunner.stopApp('proj-1', 'old-prod-container');
    expect((appRunner as any).runningApps.has('proj-1')).toBe(true);

    const mockQueueJobRemove = jest.fn().mockResolvedValue(undefined);
    const mockQueue = {
      getJob: jest.fn().mockResolvedValue({ remove: mockQueueJobRemove }),
    } as any;
    const mockGateway = { emitLog: jest.fn(), emitStatus: jest.fn() } as any;

    const mockPrisma = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'proj-1',
          name: 'sheger-api',
          branch: 'main',
        }),
      },
      deployment: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'dep-ready-1',
            status: 'READY',
            containerId: 'preview-ctr-1',
            url: 'http://sheger-api-pr-42.localhost:8080',
            buildLogs: '[INFO] Live\n',
          },
          {
            id: 'dep-queued-2',
            status: 'QUEUED',
            containerId: null,
            url: null,
            buildLogs: '[INFO] Queued\n',
          },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    } as any;

    const deploymentsService = new DeploymentsService(
      mockPrisma,
      {} as any,
      appRunner,
      mockGateway,
      mockQueue,
    );

    const result = await deploymentsService.cleanupPrPreviewDeployments(
      'proj-1',
      42,
      'feat/telebirr',
    );

    expect(result).toEqual({
      cleanedCount: 2,
      stoppedDeploymentIds: ['dep-ready-1'],
      cancelledDeploymentIds: ['dep-queued-2'],
    });
    expect(mockQueue.getJob).toHaveBeenCalledWith('dep-queued-2');
    expect(mockQueueJobRemove).toHaveBeenCalledTimes(1);
    expect(execSpy).toHaveBeenCalledWith(
      ['docker', 'rm', '-f', 'preview-ctr-1'],
      expect.any(String),
    );
    expect(removeRouteMock).toHaveBeenCalledWith('sheger-api-pr-42.localhost');
    expect(removeRouteMock).toHaveBeenCalledWith(
      'sheger-api-feat-telebirr.localhost',
    );
    expect(mockPrisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-ready-1' },
        data: expect.objectContaining({
          status: 'STOPPED',
          containerId: null,
          url: null,
        }),
      }),
    );
    expect(mockPrisma.deployment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'dep-queued-2' },
        data: expect.objectContaining({
          status: 'CANCELLED',
          containerId: null,
          url: null,
        }),
      }),
    );
    // Production app entry stays intact
    expect((appRunner as any).runningApps.get('proj-1')?.containerId).toBe(
      'prod-container-999',
    );
  });

  it('triggers deployments for all matching services in a monorepo on GitHub push webhook', async () => {
    const triggerSpy = jest
      .fn()
      .mockResolvedValueOnce({ id: 'dep-api-1' })
      .mockResolvedValueOnce({ id: 'dep-web-1' });

    const monorepoProjects = [
      {
        id: 'proj-api',
        name: 'shop-api',
        branch: 'main',
        repositoryUrl: 'https://github.com/semay/shop-monorepo.git',
        webhookSecret: 'mono-secret',
      },
      {
        id: 'proj-web',
        name: 'shop-web',
        branch: 'main',
        repositoryUrl: 'https://github.com/semay/shop-monorepo',
        webhookSecret: 'mono-secret',
      },
    ];

    const mockPrisma = {
      project: {
        findMany: jest.fn().mockResolvedValue(monorepoProjects),
      },
    } as any;

    const githubService = new GithubService(mockPrisma, {
      triggerDeployment: triggerSpy,
    } as any);

    const payload = {
      ref: 'refs/heads/main',
      repository: {
        name: 'shop-monorepo',
        full_name: 'semay/shop-monorepo',
        html_url: 'https://github.com/semay/shop-monorepo',
      },
      head_commit: {
        id: 'deadbeef1234567890',
        message: 'Release v2',
        author: { name: 'Abebe' },
      },
    };
    const rawBody = Buffer.from(JSON.stringify(payload));
    const sig =
      'sha256=' +
      crypto.createHmac('sha256', 'mono-secret').update(rawBody).digest('hex');

    const res: any = await githubService.handleWebhook(
      'push',
      payload,
      sig,
      rawBody,
    );

    expect(triggerSpy).toHaveBeenCalledTimes(2);
    expect(triggerSpy).toHaveBeenNthCalledWith(
      1,
      'proj-api',
      expect.objectContaining({
        branch: 'main',
        commitHash: 'deadbeef1234567890',
        environment: 'PRODUCTION',
      }),
    );
    expect(triggerSpy).toHaveBeenNthCalledWith(
      2,
      'proj-web',
      expect.objectContaining({
        branch: 'main',
        commitHash: 'deadbeef1234567890',
        environment: 'PRODUCTION',
      }),
    );
    expect(res.deployments).toHaveLength(2);
  });
});
