jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AppRunnerService } from './app-runner.service';
import { DeploymentsService } from './deployments.service';

describe('Deployment Reliability, Auto-Detection & Rollback', () => {
  const mockProxy = {
    getPreviewSubdomainHost: jest.fn(
      (n: string, t: string) => `${n}-${t}.localhost`,
    ),
    getSubdomainHost: jest.fn((n: string) => `${n}.localhost`),
    registerRoute: jest.fn().mockResolvedValue(true),
    getPreviewPublicUrl: jest.fn(
      (n: string, t: string) => `http://${n}-${t}.localhost:8080`,
    ),
    getPublicUrl: jest.fn((n: string) => `http://${n}.localhost:8080`),
  } as any;

  it('auto-detects Node, Next.js, Static, and Python projects and generates tailored Dockerfiles', () => {
    const runner = new AppRunnerService(mockProxy);
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-detect-'));

    try {
      // 1. Python (FastAPI)
      const pyDir = path.join(tmpRoot, 'py-app');
      fs.mkdirSync(pyDir);
      fs.writeFileSync(
        path.join(pyDir, 'requirements.txt'),
        'fastapi\nuvicorn\n',
      );
      fs.writeFileSync(
        path.join(pyDir, 'main.py'),
        'from fastapi import FastAPI\napp = FastAPI()\n',
      );
      expect(runner.detectRuntime({ framework: 'fastapi' }, pyDir)).toBe(
        'python',
      );
      const pyDf = (runner as any).generateDockerfile(
        { framework: 'fastapi' },
        pyDir,
        8000,
      );
      expect(pyDf).toContain('FROM python:3.11-slim');
      expect(pyDf).toContain('uvicorn main:app');
      expect(pyDf).toContain('USER 1000:1000');

      // 2. Next.js
      const nextDir = path.join(tmpRoot, 'next-app');
      fs.mkdirSync(nextDir);
      fs.writeFileSync(
        path.join(nextDir, 'next.config.mjs'),
        'export default {};',
      );
      fs.writeFileSync(
        path.join(nextDir, 'package.json'),
        JSON.stringify({
          scripts: { build: 'next build', start: 'next start' },
        }),
      );
      expect(runner.detectRuntime({ framework: 'nextjs' }, nextDir)).toBe(
        'nextjs',
      );
      const nextDf = (runner as any).generateDockerfile(
        { framework: 'nextjs' },
        nextDir,
        3000,
      );
      expect(nextDf).toContain('FROM node:20-alpine');
      expect(nextDf).toContain('USER 1000:1000');

      // 3. Static site
      const staticDir = path.join(tmpRoot, 'static-app');
      fs.mkdirSync(staticDir);
      fs.writeFileSync(path.join(staticDir, 'index.html'), '<h1>Semay</h1>');
      expect(
        runner.detectRuntime({ appType: 'FRONTEND_STATIC' }, staticDir),
      ).toBe('static');
      const staticDf = (runner as any).generateStaticDockerfile(
        'dist',
        '.nginx.semay.conf',
      );
      expect(staticDf).toContain('FROM nginx:1.27-alpine');

      // 4. Node.js
      const nodeDir = path.join(tmpRoot, 'node-app');
      fs.mkdirSync(nodeDir);
      fs.writeFileSync(
        path.join(nodeDir, 'package.json'),
        JSON.stringify({
          main: 'server.js',
          scripts: { start: 'node server.js' },
        }),
      );
      expect(runner.detectRuntime({ framework: 'node' }, nodeDir)).toBe('node');
      const nodeDf = (runner as any).generateDockerfile(
        { framework: 'node' },
        nodeDir,
        3000,
      );
      expect(nodeDf).toContain('FROM node:20-alpine');
      expect(nodeDf).toContain('USER 1000:1000');
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it('failed builds never replace or stop the running container', async () => {
    const runner = new AppRunnerService(mockProxy);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-fail-'));
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ scripts: { start: 'node index.js' } }),
    );

    jest.spyOn(runner, 'prepareProjectWorkspace').mockResolvedValue(tmpDir);
    jest
      .spyOn(runner, 'ensureProjectNetwork')
      .mockResolvedValue('semay-net-p1');
    jest
      .spyOn(runner, 'ensureBuildNetwork')
      .mockResolvedValue('semay-build-net-p1');
    jest
      .spyOn(runner as any, 'execCommand')
      .mockRejectedValue(new Error('Simulated build failure'));
    const stopSpy = jest.spyOn(runner, 'stopApp').mockResolvedValue();

    try {
      await expect(
        runner.deployApp(
          {
            id: 'p1',
            name: 'demo',
            containerId: 'running-container-123',
            appType: 'BACKEND',
          },
          'main',
          null,
          () => {},
          { deploymentId: 'dep-fail-001' },
        ),
      ).rejects.toThrow('Simulated build failure');

      expect(stopSpy).not.toHaveBeenCalled();
      expect(mockProxy.registerRoute).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('enqueues builds with exponential retry policy and rolls back to immutable imageName', async () => {
    const mockQueue = {
      add: jest.fn().mockResolvedValue({ id: 'job-1' }),
    } as any;
    const mockGateway = { emitLog: jest.fn(), emitStatus: jest.fn() } as any;
    const mockPrisma = {
      project: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'p1',
          name: 'demo',
          branch: 'main',
          owner: { accounts: [] },
        }),
        update: jest.fn().mockResolvedValue({}),
      },
      deployment: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({ id: 'dep-new-1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'dep-old-1',
          projectId: 'p1',
          branch: 'main',
          commitHash: 'abc1234',
          environment: 'PRODUCTION',
          status: 'READY',
          imageName: 'semay/demo:dep-old-1',
          project: {
            id: 'p1',
            name: 'demo',
            ownerId: 'user-1',
            containerId: 'bad-container',
          },
        }),
        update: jest.fn().mockResolvedValue({
          id: 'dep-new-1',
          status: 'READY',
          imageName: 'semay/demo:dep-old-1',
        }),
      },
    } as any;
    const mockRunner = {
      rollbackToImage: jest.fn().mockResolvedValue({
        url: 'http://demo.localhost:8080',
        containerId: 'restored-container',
        imageName: 'semay/demo:dep-old-1',
      }),
    } as any;

    const svc = new DeploymentsService(
      mockPrisma,
      {} as any,
      mockRunner,
      mockGateway,
      mockQueue,
    );

    // 1. Verify queue retry options
    await svc.triggerDeployment('p1', { branch: 'main' });
    expect(mockQueue.add).toHaveBeenCalledWith(
      'build',
      expect.objectContaining({ projectId: 'p1' }),
      expect.objectContaining({
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
      }),
    );

    // 2. Verify rollback uses immutable imageName
    const rb = await svc.rollback('user-1', 'dep-old-1');
    expect(mockRunner.rollbackToImage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'p1' }),
      'semay/demo:dep-old-1',
      expect.any(Function),
    );
    expect(rb.status).toBe('READY');
    expect(mockPrisma.project.update).toHaveBeenCalledWith({
      where: { id: 'p1' },
      data: {
        containerId: 'restored-container',
        containerIds: ['restored-container'],
      },
    });
  });

  it('rollbackToImage injects --env-file, cleans temp env file, and syncs custom domains; concurrent builds isolate workspaces', async () => {
    const proxyMock = {
      ...mockProxy,
      registerRoute: jest.fn().mockResolvedValue(true),
      registerRedirect: jest.fn().mockResolvedValue(true),
    };
    const runner = new AppRunnerService(proxyMock);
    jest
      .spyOn(runner, 'ensureProjectNetwork')
      .mockResolvedValue('semay-net-p2');
    jest.spyOn(runner as any, 'findFreePort').mockResolvedValue(4222);
    jest.spyOn(runner as any, 'checkPortHealthy').mockResolvedValue(true);
    jest.spyOn(runner, 'stopApp').mockResolvedValue();

    let capturedArgs: string[] = [];
    let envFileContentDuringRun = '';
    jest
      .spyOn(runner as any, 'execCapture')
      .mockImplementation(async (args: string[]) => {
        if (args[1] === 'run') {
          capturedArgs = args;
          const envIdx = args.indexOf('--env-file');
          const envPath = envIdx >= 0 ? args[envIdx + 1] : null;
          if (envPath && fs.existsSync(envPath)) {
            envFileContentDuringRun = fs.readFileSync(envPath, 'utf8');
          }
          return 'ctr-rb-1';
        }
        return '172.20.0.1'; // network gateway lookup
      });

    await runner.rollbackToImage(
      {
        id: 'p2',
        name: 'shop',
        appType: 'BACKEND',
        port: 3000,
        containerId: 'ctr-old',
        envVars: [
          {
            key: 'DATABASE_URL',
            value: 'postgresql://u:p@semay-db-shop:5432/db',
          },
        ],
        domains: [
          { domain: 'shop.et', redirectTo: null },
          {
            domain: 'www.shop.et',
            redirectTo: 'shop.et',
            redirectStatusCode: 301,
          },
        ],
      },
      'semay/shop:dep123',
    );

    expect(capturedArgs).toContain('--env-file');
    expect(capturedArgs).toContain('--cap-drop=ALL');
    expect(capturedArgs.join(' ')).toContain('172.20.0.1:4222:3000');
    expect(envFileContentDuringRun).toContain(
      'DATABASE_URL=postgresql://u:p@semay-db-shop:5432/db',
    );
    expect(envFileContentDuringRun).toContain('PORT=3000');
    expect(proxyMock.registerRoute).toHaveBeenCalledWith(
      'shop.localhost',
      4222,
    );
    expect(proxyMock.registerRoute).toHaveBeenCalledWith('shop.et', 4222);
    expect(proxyMock.registerRedirect).toHaveBeenCalledWith(
      'www.shop.et',
      'shop.et',
      301,
    );

    // Verify concurrent builds get isolated build directories
    const dirA = await runner.prepareProjectWorkspace(
      { name: 'shop' },
      'main',
      null,
      () => {},
      'dep-aaa111',
    );
    const dirB = await runner.prepareProjectWorkspace(
      { name: 'shop' },
      'pr-12',
      null,
      () => {},
      'dep-bbb222',
    );
    try {
      expect(dirA).not.toBe(dirB);
      expect(path.basename(dirA)).toBe('shop-dep-aaa111');
      expect(path.basename(dirB)).toBe('shop-dep-bbb222');
    } finally {
      fs.rmSync(dirA, { recursive: true, force: true });
      fs.rmSync(dirB, { recursive: true, force: true });
    }
  });

  it('uses container running check instead of HTTP port probe for WORKER and CRON_JOB services', async () => {
    const runner = new AppRunnerService(mockProxy);
    const httpSpy = jest.spyOn(runner as any, 'checkPortHealthy');
    const execCaptureSpy = jest
      .spyOn(runner as any, 'execCapture')
      .mockResolvedValue('true\n');

    const ok = await (runner as any).verifyContainerHealthy(
      'worker-ctr-1',
      4555,
      '/',
      'WORKER',
      () => {},
    );
    expect(ok).toBe(true);
    expect(httpSpy).not.toHaveBeenCalled();
    expect(execCaptureSpy).toHaveBeenCalledWith(
      ['docker', 'inspect', '-f', '{{.State.Running}}', 'worker-ctr-1'],
      expect.any(String),
    );

    execCaptureSpy.mockResolvedValueOnce('false\n');
    const crashed = await (runner as any).verifyContainerHealthy(
      'cron-ctr-1',
      4556,
      '/',
      'CRON_JOB',
      () => {},
    );
    expect(crashed).toBe(false);
  });

  it('rejects rollback on archived projects (BR-PROJ-003)', async () => {
    const mockPrisma = {
      deployment: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'dep-arch-1',
          projectId: 'p-arch',
          imageName: 'semay/archived:old',
          project: {
            id: 'p-arch',
            name: 'archived-app',
            ownerId: 'user-1',
            status: 'ARCHIVED',
            archivedAt: new Date(),
          },
        }),
      },
    } as any;
    const svc = new DeploymentsService(
      mockPrisma,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(svc.rollback('user-1', 'dep-arch-1')).rejects.toThrow(
      /archived/i,
    );
  });
});
