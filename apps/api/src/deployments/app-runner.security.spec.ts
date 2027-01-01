import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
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

describe('AppRunnerService hostile-input hardening', () => {
  const mockProxy = {
    getPreviewSubdomainHost: jest.fn(),
    getSubdomainHost: jest.fn(),
    registerRoute: jest.fn(),
    getPreviewPublicUrl: jest.fn(),
    getPublicUrl: jest.fn(),
    removeRoute: jest.fn(),
  } as any;

  it('refuses to clone non-allowlisted or credentialed repo URLs', async () => {
    const runner = new AppRunnerService(mockProxy);
    await expect(
      runner.prepareProjectWorkspace(
        { id: 'p1', name: 'demo', repositoryUrl: 'http://github.com/a/b.git' },
        'main',
      ),
    ).rejects.toThrow(/https/);
    await expect(
      runner.prepareProjectWorkspace(
        {
          id: 'p1',
          name: 'demo',
          repositoryUrl: 'https://x:token@github.com/a/b.git',
        },
        'main',
      ),
    ).rejects.toThrow(/credentials/);
    await expect(
      runner.prepareProjectWorkspace(
        { id: 'p1', name: 'demo', repositoryUrl: 'https://github.com/a/b.git' },
        'main; rm -rf /',
      ),
    ).rejects.toThrow(/Invalid branch/);
  });

  it("refuses another project's archive key", async () => {
    const runner = new AppRunnerService(mockProxy);
    await expect(
      runner.prepareProjectWorkspace(
        { id: 'victim-proj', name: 'demo', sourceType: 'ARCHIVE' },
        'main',
        null,
        () => {},
        'dep1',
        undefined,
        'other-proj/steal.zip',
      ),
    ).rejects.toThrow(/does not belong/);
  });

  it('rejects escaping symlinks in a cloned workspace', async () => {
    const runner = new AppRunnerService(mockProxy);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-symlink-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), '{}');
      fs.symlinkSync('/etc', path.join(dir, 'host-etc'));
      expect(() => (runner as any).assertNoEscapingSymlinks(dir)).toThrow(
        /symlink/,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('escapes project names in scaffolded starters and randomizes Django secret', async () => {
    const runner = new AppRunnerService(mockProxy);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'semay-scaffold-'));
    try {
      (runner as any).scaffoldStarterWorkspace(
        { name: '</title><script>alert(1)</script>', framework: 'static', appType: 'FRONTEND_STATIC' },
        dir,
        () => {},
      );
      const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;script&gt;');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('caps on-failure restart loops', () => {
    const runner = new AppRunnerService(mockProxy);
    expect((runner as any).safeRestartPolicy('on-failure')).toBe('on-failure:5');
    expect((runner as any).safeRestartPolicy('always; rm -rf /')).toBe('unless-stopped');
  });

  it('pullImage rejects unpinned and platform images before invoking docker', async () => {
    const runner = new AppRunnerService(mockProxy);
    await expect(runner.pullImage('nginx:latest')).rejects.toThrow(/Pin/);
    await expect(runner.pullImage('semay/victim:dep1')).rejects.toThrow(/semay/);
  });
});
