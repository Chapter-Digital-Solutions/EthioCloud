import {
  BadRequestException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { EdgeCacheService } from './edge-cache.service';
import { PlatformService, evaluateFeatureToggle } from './platform.service';
import {
  assertSafeBranchName,
  assertSafeRepositoryUrl,
} from './repo-workspace.util';

/**
 * Hostile-input tests for the platform module: tenant isolation, image /
 * mount / path allowlists, SSRF guards, AI quotas, and rate limits.
 */
describe('Platform security hardening', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;
  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.WEBHOOK_SIGNING_SECRET;
    jest.restoreAllMocks();
  });
  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('rejects arbitrary pod images and flag-like runtimes', async () => {
    const svc = new PlatformService({} as any, {} as any);
    for (const runtime of [
      'evilcorp/miner:latest',
      'docker.io/library/node:20',
      '--privileged',
      '-v/:/host',
      'node:20; rm -rf /',
      '169.254.169.254:5000/node',
    ]) {
      await expect(
        svc.createPod('org-1', { name: 'x', runtime }),
      ).rejects.toThrow(BadRequestException);
    }
    expect((svc as any).assertAllowedPodImage('node:20-alpine')).toBe(
      'node:20-alpine',
    );
    expect((svc as any).assertAllowedPodImage('ubuntu:24.04')).toBe(
      'ubuntu:24.04',
    );
  });

  it('rejects protected and traversal mount paths everywhere', async () => {
    const svc = new PlatformService({} as any, {} as any);
    for (const mountPath of [
      '/etc',
      '/etc/shadow',
      '/usr/local/lib',
      '/var/lib/data',
      '/home/user',
      '/data/../etc',
      '/',
      'relative/path',
      '/data:rw',
      '/data path',
    ]) {
      await expect(
        svc.createVolume('org-1', { name: 'v', mountPath }),
      ).rejects.toThrow(BadRequestException);
    }
    expect((svc as any).normalizeSafeMountPath('/data')).toBe('/data');
    expect((svc as any).normalizeSafeMountPath('/app/uploads')).toBe(
      '/app/uploads',
    );
  });

  it('never mounts or deletes a hostPath outside the volumes root', async () => {
    const svc = new PlatformService(
      {
        persistentVolume: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'vol-1',
            organizationId: 'org-1',
            name: 'v',
            mountPath: '/data',
            hostPath: '/etc',
            attachedTo: null,
          }),
          delete: jest.fn().mockResolvedValue({}),
        },
      } as any,
      {} as any,
    );
    await expect(svc.deleteCompute('volume', 'vol-1', 'org-1')).rejects.toThrow(
      BadRequestException,
    );
    expect(fs.existsSync('/etc/passwd')).toBe(true);
    expect(() =>
      (svc as any).ensureVolumeHostPath({ id: 'vol-1', hostPath: '/etc' }),
    ).toThrow(BadRequestException);
  });

  it('strips hostPath from volume responses', async () => {
    const probe = new PlatformService({} as any, {} as any);
    const hostPath = path.join((probe as any).computeRoot, 'volumes', 'vol-9');
    const svc = new PlatformService(
      {
        persistentVolume: {
          count: jest.fn().mockResolvedValue(0),
          aggregate: jest.fn().mockResolvedValue({ _sum: { sizeGb: 0 } }),
          create: jest.fn().mockResolvedValue({
            id: 'vol-9',
            name: 'v',
            sizeGb: 1,
            mountPath: '/data',
            hostPath: null,
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'vol-9',
            name: 'v',
            sizeGb: 1,
            mountPath: '/data',
            ...data,
          })),
        },
      } as any,
      {} as any,
    );
    try {
      const res: any = await svc.createVolume('org-1', {
        name: 'v',
        sizeGb: 1,
        mountPath: '/data',
      });
      expect(res.hostPath).toBeUndefined();
      expect(JSON.stringify(res)).not.toContain(hostPath);
    } finally {
      fs.rmSync(hostPath, { recursive: true, force: true });
    }
  });

  it('enforces model-router plan quota and prompt cap before calling a provider', async () => {
    process.env.GEMINI_API_KEY = 'k';
    global.fetch = jest.fn();
    const svc = new PlatformService(
      {
        subscription: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ planId: 'free', status: 'ACTIVE' }),
        },
        modelRouterLog: {
          count: jest.fn().mockResolvedValue(20),
          create: jest.fn(),
        },
      } as any,
      {} as any,
    );
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi', userId: 'u1' }),
    ).rejects.toThrow(HttpException);
    await expect(
      svc.testModelRouter('org-1', { prompt: 'x'.repeat(4001) }),
    ).rejects.toThrow(BadRequestException);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('rejects expensive flagship models on the platform key', async () => {
    process.env.GEMINI_API_KEY = 'k';
    const svc = new PlatformService(
      {
        subscription: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ planId: 'pro', status: 'ACTIVE' }),
        },
        modelRouterLog: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn(),
        },
      } as any,
      {} as any,
    );
    await expect(
      svc.testModelRouter('org-1', { prompt: 'hi', model: 'gemini-2.5-pro' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('blocks git argument injection and dangerous transports', () => {
    for (const url of [
      '--upload-pack=touch /tmp/pwn',
      'ext::sh -c id',
      'file:///etc/passwd',
      'ssh://git@github.com/x/y.git',
      'https://user:pass@github.com/x/y.git',
      'http://github.com/x/y.git',
    ]) {
      expect(() => assertSafeRepositoryUrl(url)).toThrow();
    }
    expect(assertSafeRepositoryUrl('https://github.com/x/y.git')).toBe(
      'https://github.com/x/y.git',
    );
    for (const branch of ['-x', '--upload-pack=id', 'a..b', 'a b', '']) {
      if (branch === '') continue; // empty defaults to main
      expect(() => assertSafeBranchName(branch)).toThrow();
    }
    expect(assertSafeBranchName('feature/x-1')).toBe('feature/x-1');
  });

  it('edge cache only dials loopback app upstreams', () => {
    const svc = new EdgeCacheService({} as any, {} as any);
    const parse = (svc as any).parseUpstream.bind(svc);
    expect(parse('host.docker.internal:3000')).toEqual({
      host: '127.0.0.1',
      port: 3000,
    });
    for (const bad of [
      '169.254.169.254:80',
      '10.0.0.5:2375',
      'example.com:443',
      'host.docker.internal:22',
      'host.docker.internal:4319',
      'host.docker.internal:3000:extra',
      'host.docker.internal',
    ]) {
      expect(parse(bad)).toBeNull();
    }
  });

  it('public and authenticated toggle evaluation agree', () => {
    const toggle = {
      id: 'tog-1',
      enabled: true,
      rolloutPercent: 50,
      targetEmails: ['vip@example.com'],
    };
    expect(evaluateFeatureToggle(toggle, 'vip@example.com')).toBe(true);
    expect(evaluateFeatureToggle(toggle, null)).toBe(false);
    expect(
      evaluateFeatureToggle({ ...toggle, enabled: false }, 'vip@example.com'),
    ).toBe(false);
    const a = evaluateFeatureToggle(toggle, 'user@example.com');
    expect(evaluateFeatureToggle(toggle, 'user@example.com')).toBe(a);
  });

  it('rejects pipeline alert email to someone else (spam relay)', async () => {
    const svc = new PlatformService({} as any, {} as any);
    await expect(
      svc.createPipeline(
        'org-1',
        {
          jobType: 'report_export',
          source: 'projects',
          format: 'csv',
          notifyByEmail: true,
          recipientEmail: 'victim@example.com',
        },
        'owner@example.com',
        'user-1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects private webhook targets at creation', async () => {
    const svc = new PlatformService({} as any, {} as any);
    for (const targetUrl of [
      'https://127.0.0.1/hook',
      'https://169.254.169.254/latest/meta-data',
      'https://localhost/hook',
      'http://example.com/hook',
      'https://10.0.0.1/hook',
    ]) {
      await expect(
        svc.createPipeline(
          'org-1',
          { jobType: 'webhook_dispatch', targetUrl, payloadJson: '{}' },
          'owner@example.com',
          'user-1',
        ),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('cross-tenant pipeline artifact/backup/result access is 404', async () => {
    const svc = new PlatformService(
      {
        durablePipeline: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'pipe-1',
            organizationId: 'org-a',
            steps: [],
          }),
        },
      } as any,
      {} as any,
    );
    await expect(svc.getPipelineResultFile('pipe-1', 'org-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      svc.getPipelineArtifactFile('pipe-1', 'org-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(svc.deletePipeline('pipe-1', 'org-b')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rate limits copilot diagnoses per workspace', async () => {
    process.env.COPILOT_RATE_LIMIT_PER_HOUR = '2';
    const svc = new PlatformService(
      {
        deployment: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'dep-1',
            failureReason: 'TS2322',
            buildLogs: 'error TS2322',
            project: { name: 'api', framework: 'nestjs', branch: 'main' },
          }),
        },
      } as any,
      {} as any,
    );
    await svc.diagnoseFailure('u1', 'org-rl', 'dep-1');
    await svc.diagnoseFailure('u1', 'org-rl', 'dep-1');
    await expect(svc.diagnoseFailure('u1', 'org-rl', 'dep-1')).rejects.toThrow(
      HttpException,
    );
    // A different workspace is unaffected.
    await expect(
      svc.diagnoseFailure('u2', 'org-other', 'dep-1'),
    ).resolves.toMatchObject({ provider: 'heuristic-fallback' });
  });
});
