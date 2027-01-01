import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PlatformService } from './platform.service';

describe('PlatformService (Workspace Isolation & Hardened Compute)', () => {
  it('blocks cross-workspace mutations on toggles, compute, pipelines, and media rules', async () => {
    const mockPrisma = {
      featureToggle: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'tog-1',
          organizationId: 'org-owner-a',
        }),
        update: jest.fn(),
        delete: jest.fn(),
      },
      cloudPod: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'pod-1',
          organizationId: 'org-owner-a',
          containerId: 'ctr-1',
        }),
        delete: jest.fn(),
      },
      persistentVolume: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'vol-1',
          organizationId: 'org-owner-a',
        }),
        delete: jest.fn(),
      },
      backgroundWorker: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'wrk-1',
          organizationId: 'org-owner-a',
        }),
        delete: jest.fn(),
      },
      durablePipeline: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'pipe-1',
          organizationId: 'org-owner-a',
          steps: [],
        }),
        update: jest.fn(),
      },
      mediaDomainRule: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'med-1',
          organizationId: 'org-owner-a',
        }),
        delete: jest.fn(),
      },
    } as any;

    const svc = new PlatformService(mockPrisma, {} as any);

    await expect(
      svc.updateToggle('tog-1', { enabled: false }, 'org-attacker-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(svc.deleteToggle('tog-1', 'org-attacker-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      svc.deleteCompute('pod', 'pod-1', 'org-attacker-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      svc.deleteCompute('volume', 'vol-1', 'org-attacker-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      svc.deleteCompute('worker', 'wrk-1', 'org-attacker-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(svc.retryPipeline('pipe-1', 'org-attacker-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      svc.deleteMediaDomain('med-1', 'org-attacker-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      svc.deleteCompute('invalid-kind', 'pod-1', 'org-owner-a'),
    ).rejects.toThrow(BadRequestException);

    expect(mockPrisma.featureToggle.update).not.toHaveBeenCalled();
    expect(mockPrisma.featureToggle.delete).not.toHaveBeenCalled();
    expect(mockPrisma.cloudPod.delete).not.toHaveBeenCalled();
    expect(mockPrisma.durablePipeline.update).not.toHaveBeenCalled();
    expect(mockPrisma.mediaDomainRule.delete).not.toHaveBeenCalled();
  });

  it('launches BackgroundWorker inside a hardened Docker container instead of host shell', async () => {
    const mockPrisma = {
      project: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'proj-1',
          name: 'shop-api',
          organizationId: 'org-1',
          runtimeVersion: 'node:20',
        }),
      },
      backgroundWorker: {
        // assertComputeQuota counts running workers before creating one.
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn().mockResolvedValue({
          id: 'wrk-123',
          organizationId: 'org-1',
          projectId: 'proj-1',
          projectName: 'shop-api',
          name: 'email-queue',
          command: 'node worker.js',
          status: 'STARTING',
        }),
        update: jest.fn(({ data }) =>
          Promise.resolve({ id: 'wrk-123', ...data }),
        ),
      },
    } as any;

    const svc = new PlatformService(mockPrisma, {} as any);
    const dockerSpy = jest
      .spyOn(svc as any, 'docker')
      .mockResolvedValue({ code: 0, stdout: 'ctr-worker-123\n', stderr: '' });

    const res = await svc.createWorker('user-1', 'org-1', {
      projectId: 'proj-1',
      name: 'email-queue',
      command: 'node worker.js',
    });

    expect(res.status).toBe('RUNNING');
    expect(dockerSpy).toHaveBeenCalledWith(
      expect.arrayContaining([
        'run',
        '-d',
        '--name',
        'semay-worker-wrk-123',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        'node:20-alpine',
        'sh',
        '-c',
        'node worker.js',
      ]),
      120000,
    );
  });
});
