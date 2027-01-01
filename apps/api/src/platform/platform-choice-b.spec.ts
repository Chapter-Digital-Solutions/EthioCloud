import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EncryptionService } from '../common/crypto/encryption.service';
import { GeminiClientError, generateGeminiContent } from './gemini-client.util';
import { PlatformService } from './platform.service';
import { QualityCheckService } from './quality-check.service';
import { SecurityScanService } from './security-scan.service';

describe('Platform Choice B Integrations (Gemini, CVE Scanner, Docker -v Volumes)', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.GEMINI_API_KEY;
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  describe('gemini-client.util', () => {
    it('throws MISSING_API_KEY when GEMINI_API_KEY is absent', async () => {
      await expect(
        generateGeminiContent({ prompt: 'Hello' }),
      ).rejects.toMatchObject({
        name: 'GeminiClientError',
        statusCode: 503,
        providerStatus: 'MISSING_API_KEY',
      });
    });

    it('calls Gemini generateContent API with x-goog-api-key and returns real usage metrics', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Router healthy.' }] } }],
          usageMetadata: {
            promptTokenCount: 12,
            candidatesTokenCount: 4,
            totalTokenCount: 16,
          },
        }),
      } as any);

      const res = await generateGeminiContent({
        model: 'gemini-2.5-flash',
        prompt: 'Health check',
      });

      expect(global.fetch).toHaveBeenCalledWith(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'x-goog-api-key': 'test-gemini-key',
          }),
        }),
      );
      expect(res.text).toBe('Router healthy.');
      expect(res.tokensUsed).toBe(16);
      expect(res.provider).toBe('google-gemini');
      expect(res.costUsd).toBeGreaterThan(0);
    });

    it('surfaces HTTP 429 errors via GeminiClientError', async () => {
      process.env.GEMINI_API_KEY = 'test-gemini-key';
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: 'Too Many Requests',
        json: async () => ({ error: { message: 'Quota exceeded' } }),
      } as any);

      await expect(generateGeminiContent({ prompt: 'Hello' })).rejects.toThrow(
        GeminiClientError,
      );
    });
  });

  describe('Copilot & Model Router', () => {
    function buildPlatformService(overrides: Record<string, any> = {}) {
      const prisma: any = {
        deployment: { findFirst: jest.fn() },
        subscription: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ planId: 'free', status: 'ACTIVE' }),
        },
        modelRouterLog: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'log-1',
            ...data,
          })),
        },
        project: { findFirst: jest.fn() },
        securityAuditReport: {
          create: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'rep-1',
            ...data,
          })),
        },
        persistentVolume: {
          findUnique: jest.fn(),
          findMany: jest.fn().mockResolvedValue([]),
          create: jest.fn(),
          update: jest.fn().mockImplementation(async ({ where, data }) => ({
            id: where.id,
            name: 'vol-1',
            mountPath: '/data',
            hostPath: '/tmp/vol-1',
            ...data,
          })),
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
          delete: jest.fn(),
        },
        cloudPod: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn().mockImplementation(async ({ where, data }) => ({
            id: where.id,
            ...data,
          })),
          delete: jest.fn(),
        },
        backgroundWorker: {
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn().mockImplementation(async ({ where, data }) => ({
            id: where.id,
            ...data,
          })),
          delete: jest.fn(),
        },
        ...overrides,
      };
      const qualityChecks = {} as QualityCheckService;
      const securityScan = {
        scanProjectDependenciesAndImage: jest.fn().mockResolvedValue([]),
      } as unknown as SecurityScanService;

      return {
        service: new PlatformService(
          prisma,
          qualityChecks,
          undefined,
          securityScan,
        ),
        prisma,
        securityScan,
      };
    }

    it('testModelRouter records real Gemini tokens and outputText on success', async () => {
      process.env.GEMINI_API_KEY = 'real-key';
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Operational.' }] } }],
          usageMetadata: {
            promptTokenCount: 20,
            candidatesTokenCount: 10,
            totalTokenCount: 30,
          },
        }),
      } as any);

      const { service, prisma } = buildPlatformService();
      const result = await service.testModelRouter('org-1', {
        model: 'gemini-2.5-flash',
        prompt: 'Status?',
      });

      expect(result.status).toBe('200 OK');
      expect(result.tokensUsed).toBe(30);
      expect(result.outputText).toBe('Operational.');
      expect(prisma.modelRouterLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            provider: 'google-gemini',
            model: 'gemini-2.5-flash',
            tokensUsed: 30,
            status: '200 OK',
          }),
        }),
      );
    });

    it('testModelRouter logs real failure status and throws ServiceUnavailableException when unconfigured', async () => {
      const { service, prisma } = buildPlatformService();

      await expect(
        service.testModelRouter('org-1', { model: 'gemini-2.5-flash' }),
      ).rejects.toThrow(ServiceUnavailableException);

      expect(prisma.modelRouterLog.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            tokensUsed: 0,
            costUsd: 0,
            status: 'MISSING_API_KEY',
          }),
        }),
      );
    });

    it('diagnoseFailure uses Gemini JSON output when configured and heuristic fallback otherwise', async () => {
      const { service, prisma } = buildPlatformService();
      prisma.deployment.findFirst.mockResolvedValue({
        id: 'dep-1',
        failureReason: 'TS2322 type mismatch',
        buildLogs: 'src/app.ts(10,2): error TS2322',
        project: {
          id: 'proj-1',
          name: 'api',
          framework: 'nestjs',
          branch: 'main',
        },
      });

      // Without key -> honest heuristic fallback
      const heuristic = await service.diagnoseFailure('u1', 'org-1', 'dep-1');
      expect(heuristic.provider).toBe('heuristic-fallback');
      expect(heuristic.rootCause).toContain('TypeScript');

      // With key -> Gemini
      process.env.GEMINI_API_KEY = 'real-key';
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      rootCause: 'Invalid assignment to string in app.ts:10',
                      suggestedFix: 'Cast or update return type in app.ts:10',
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { totalTokenCount: 44 },
        }),
      } as any);

      const ai = await service.diagnoseFailure('u1', 'org-1', 'dep-1');
      expect(ai.provider).toBe('google-gemini');
      expect(ai.tokensUsed).toBe(44);
      expect(ai.rootCause).toBe('Invalid assignment to string in app.ts:10');
    });
  });

  describe('SecurityScanService & runSecurityScan', () => {
    it('parses npm audit vulnerabilities even on non-zero exit code', async () => {
      const encryption = { decrypt: jest.fn() } as unknown as EncryptionService;
      const scanner = new SecurityScanService(encryption);
      const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-sec-test-'));
      fs.writeFileSync(path.join(tmpRepo, 'package.json'), '{"name":"demo"}');
      fs.writeFileSync(
        path.join(tmpRepo, 'package-lock.json'),
        '{"name":"demo","lockfileVersion":3}',
      );

      const execSpy = jest
        .spyOn(scanner as any, 'execCmd')
        .mockResolvedValueOnce({
          code: 1,
          stderr: '',
          stdout: JSON.stringify({
            metadata: {
              vulnerabilities: {
                critical: 1,
                high: 2,
                moderate: 0,
                low: 0,
                total: 3,
              },
            },
            vulnerabilities: {
              lodash: { name: 'lodash', severity: 'critical' },
              axios: { name: 'axios', severity: 'high' },
            },
          }),
        });

      try {
        const finding = await (scanner as any).runNpmAuditInContainer(tmpRepo);
        expect(execSpy).toHaveBeenCalledWith(
          'docker',
          expect.arrayContaining(['--cap-drop=ALL', 'node:20-alpine']),
          undefined,
          expect.any(Number),
        );
        expect(finding.scanKind).toBe('CVE_SCAN');
        expect(finding.severity).toBe('CRITICAL');
        expect(finding.title).toContain('1 critical, 2 high');
        expect(finding.recommendation).toContain('lodash (CRITICAL)');
      } finally {
        fs.rmSync(tmpRepo, { recursive: true, force: true });
      }
    });

    it('parses Trivy JSON report into IMAGE_CVE_SCAN findings', () => {
      const scanner = new SecurityScanService({} as EncryptionService);
      const finding = (scanner as any).parseTrivyReport(
        JSON.stringify({
          Results: [
            {
              Vulnerabilities: [
                {
                  VulnerabilityID: 'CVE-2024-1234',
                  PkgName: 'openssl',
                  Severity: 'HIGH',
                  FixedVersion: '3.0.14',
                },
              ],
            },
          ],
        }),
        'semay-app:latest',
      );

      expect(finding).toEqual(
        expect.objectContaining({
          scanKind: 'IMAGE_CVE_SCAN',
          severity: 'HIGH',
        }),
      );
      expect(finding.recommendation).toContain(
        'CVE-2024-1234 (openssl -> 3.0.14)',
      );
    });
  });

  describe('Persistent Volumes & Docker -v Mounts', () => {
    it('rejects protected or traversal mount paths in createVolume', async () => {
      const service = new PlatformService({} as any, {} as any);

      await expect(
        service.createVolume('org-1', {
          name: 'bad',
          mountPath: '/etc/shadow',
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createVolume('org-1', { name: 'bad2', mountPath: '/var/run' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('mounts volume via -v when creating a pod and detaches when pod is deleted', async () => {
      // Volume host paths are confined to <computeRoot>/volumes/<id>;
      // a hostPath outside that tree is rejected, so the fixture lives
      // under the service's real compute root.
      const probe = new PlatformService({} as any, {} as QualityCheckService);
      const tmpVolHost = path.join(
        (probe as any).computeRoot,
        'volumes',
        'vol-1',
      );
      fs.mkdirSync(tmpVolHost, { recursive: true });
      const prisma: any = {
        persistentVolume: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'vol-1',
            organizationId: 'org-1',
            name: 'cache-vol',
            mountPath: '/app/cache',
            hostPath: tmpVolHost,
            attachedTo: null,
          }),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        cloudPod: {
          // assertComputeQuota counts running pods before creating one.
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({
            id: 'pod-1',
            organizationId: 'org-1',
            name: 'runner-1',
            runtime: 'node:20-alpine',
            cpuLimit: 0.5,
            memoryMb: 512,
          }),
          findUnique: jest.fn().mockResolvedValue({
            id: 'pod-1',
            organizationId: 'org-1',
            containerId: 'cid-123',
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'pod-1',
            ...data,
          })),
          delete: jest.fn().mockResolvedValue({}),
        },
      };

      const service = new PlatformService(prisma, {} as QualityCheckService);
      const dockerSpy = jest
        .spyOn(service as any, 'docker')
        .mockResolvedValue({ code: 0, stdout: 'cid-123\n', stderr: '' });

      try {
        const pod = await service.createPod('org-1', {
          name: 'runner-1',
          volumeId: 'vol-1',
          mountPath: '/app/cache',
        });

        expect(pod.status).toBe('RUNNING');
        const expectedHost = tmpVolHost.replace(/\\/g, '/');
        expect(dockerSpy).toHaveBeenCalledWith(
          expect.arrayContaining([
            'run',
            '-d',
            '-v',
            `${expectedHost}:/app/cache`,
          ]),
          120000,
        );
        expect(prisma.persistentVolume.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: 'vol-1' },
            data: expect.objectContaining({
              attachedTo: 'pod:pod-1',
              mountPath: '/app/cache',
            }),
          }),
        );

        await service.deleteCompute('pod', 'pod-1', 'org-1');
        expect(prisma.persistentVolume.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ attachedTo: 'pod:pod-1' }),
            data: { attachedTo: null },
          }),
        );
      } finally {
        fs.rmSync(tmpVolHost, { recursive: true, force: true });
      }
    });

    it('blocks deleting an attached volume until detached', async () => {
      const prisma: any = {
        persistentVolume: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'vol-1',
            organizationId: 'org-1',
            name: 'db-assets',
            attachedTo: 'pod:pod-1',
          }),
          delete: jest.fn(),
        },
      };
      const service = new PlatformService(prisma, {} as QualityCheckService);

      await expect(
        service.deleteCompute('volume', 'vol-1', 'org-1'),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.persistentVolume.delete).not.toHaveBeenCalled();
    });

    it('maps non-Node project runtime versions to valid worker container images', () => {
      const service = new PlatformService({} as any, {} as QualityCheckService);
      expect((service as any).resolveWorkerImage('python:3.11')).toBe(
        'python:3.11-slim',
      );
      expect((service as any).resolveWorkerImage('php:8.3')).toBe(
        'php:8.3-cli-alpine',
      );
      expect((service as any).resolveWorkerImage('java:21')).toBe(
        'eclipse-temurin:21-jre-alpine',
      );
      expect((service as any).resolveWorkerImage('dotnet:8.0')).toBe(
        'mcr.microsoft.com/dotnet/aspnet:8.0-alpine',
      );
      expect((service as any).resolveWorkerImage('go:1.23')).toBe(
        'golang:1.23-alpine',
      );
      expect((service as any).resolveWorkerImage('node:20')).toBe(
        'node:20-alpine',
      );
    });
  });
});
