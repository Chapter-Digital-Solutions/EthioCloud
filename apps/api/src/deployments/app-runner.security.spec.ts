import { AppRunnerService } from './app-runner.service';

describe('AppRunnerService Security Hardening', () => {
  const mockProxy = {
    getPreviewSubdomainHost: jest.fn(),
    getSubdomainHost: jest.fn(),
    registerRoute: jest.fn(),
    getPreviewPublicUrl: jest.fn(),
    getPublicUrl: jest.fn(),
  } as any;

  it('generates isolated per-project bridge network names', () => {
    const runner = new AppRunnerService(mockProxy);
    expect(runner.getProjectNetworkName('proj-123-ABC')).toBe(
      'semay-net-proj-123-abc',
    );
  });

  it('generates non-root Dockerfile with USER 1000:1000', () => {
    const runner = new AppRunnerService(mockProxy);
    const dockerfile = (runner as any).generateDockerfile(
      { framework: 'nestjs', runtimeVersion: 'node:20' },
      process.cwd(),
      3000,
    );
    expect(dockerfile).toContain('USER 1000:1000');
  });
});
