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
      expect(staticDf).toContain('FROM nginx:alpine');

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
        create: jest.fn().mockResolvedValue({ id: 'dep-new-1' }),
        findUnique: jest.fn().mockResolvedValue({
          id: 'dep-old-1',
          projectId: 'p1',
          branch: 'main',
          commitHash: 'abc1234',
          environment: 'PRODUCTION',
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
      data: { containerId: 'restored-container' },
    });
  });
});
