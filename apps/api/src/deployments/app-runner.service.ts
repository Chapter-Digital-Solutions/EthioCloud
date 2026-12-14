import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import * as fs from 'fs';
import { execFile, spawn } from 'child_process';
import { ProxyService } from '../domains/proxy.service';
import { redactSecrets } from '../common/util/redact.util';

interface RunningContainer {
  projectId: string;
  projectName: string;
  port: number;
  containerId: string;
  imageName: string;
  publicUrl: string;
}

export interface DeployResult {
  url: string;
  containerId: string;
  imageName: string;
}

const BUILD_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const MAX_WORKSPACE_BYTES = 500 * 1024 * 1024; // 500 MB

@Injectable()
export class AppRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppRunnerService.name);
  private runningApps: Map<string, RunningContainer> = new Map();
  private nextPort = 4001;
  private buildsDir: string;

  constructor(private readonly proxy: ProxyService) {
    const rootDir =
      fs.existsSync(path.resolve(process.cwd(), 'package.json')) &&
      (fs
        .readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
        .includes('"semay"') ||
        fs
          .readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')
          .includes('"workspaces"'))
        ? process.cwd()
        : path.resolve(__dirname, '../../..');

    this.buildsDir = path.resolve(rootDir, 'builds');
    if (!fs.existsSync(this.buildsDir)) {
      fs.mkdirSync(this.buildsDir, { recursive: true });
    }
  }

  getProjectNetworkName(projectId: string): string {
    const clean = projectId.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    return `semay-net-${clean}`;
  }

  async ensureProjectNetwork(projectId: string): Promise<string> {
    const netName = this.getProjectNetworkName(projectId);
    try {
      await this.execCapture(
        `docker network inspect ${netName}`,
        this.buildsDir,
      );
    } catch {
      await this.execCapture(
        `docker network create --driver bridge ${netName}`,
        this.buildsDir,
      );
      this.logger.log(
        `Created isolated per-project Docker network '${netName}'.`,
      );
    }
    return netName;
  }

  async removeProjectNetwork(projectId: string): Promise<void> {
    const netName = this.getProjectNetworkName(projectId);
    try {
      await this.execCapture(`docker network rm ${netName}`, this.buildsDir);
      this.logger.log(`Removed project Docker network '${netName}'.`);
    } catch {
      // ignore if already removed or does not exist
    }
  }

  async onModuleInit() {
    this.logger.log(
      `AppRunnerService initialized (Docker mode). Builds dir: ${this.buildsDir}`,
    );
  }

  async onModuleDestroy() {
    for (const [id] of this.runningApps) {
      await this.stopApp(id);
    }
    this.runningApps.clear();
  }

  async stopApp(
    projectId: string,
    explicitContainerId?: string | null,
  ): Promise<void> {
    const tracked = this.runningApps.get(projectId);
    const containerId = explicitContainerId || tracked?.containerId;

    if (containerId) {
      try {
        await this.execCapture(`docker rm -f ${containerId}`, this.buildsDir);
      } catch (err: any) {
        this.logger.warn(
          `Failed to remove container ${containerId}: ${err.message}`,
        );
      }
    }

    if (!explicitContainerId || tracked?.containerId === explicitContainerId) {
      this.runningApps.delete(projectId);
    }
  }

  async stopContainer(containerId?: string | null): Promise<void> {
    if (!containerId) return;
    try {
      await this.execCapture(`docker rm -f ${containerId}`, this.buildsDir);
    } catch (err: any) {
      this.logger.warn(
        `Failed to remove container ${containerId}: ${err.message}`,
      );
    }
  }

  async teardownPreview(
    projectName: string,
    previewTag?: string | null,
    containerIds: Array<string | null | undefined> = [],
    extraUrlsOrHosts: Array<string | null | undefined> = [],
  ): Promise<void> {
    const uniqueContainers = Array.from(
      new Set(
        containerIds.filter((id): id is string => Boolean(id && id.trim())),
      ),
    );
    for (const containerId of uniqueContainers) {
      await this.stopContainer(containerId);
    }

    const hosts = new Set<string>();
    if (previewTag) {
      hosts.add(this.proxy.getPreviewSubdomainHost(projectName, previewTag));
    }
    for (const raw of extraUrlsOrHosts) {
      if (!raw) continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(
          trimmed.startsWith('http://') || trimmed.startsWith('https://')
            ? trimmed
            : `http://${trimmed}`,
        );
        if (parsed.hostname) {
          hosts.add(parsed.hostname);
        }
      } catch {
        // Ignore malformed preview URLs
      }
    }

    for (const host of hosts) {
      await this.proxy.removeRoute(host);
    }
  }

  /**
   * Builds a child-process environment that authenticates `git` over HTTPS
   * without ever putting the token on a command line.
   */
  private gitAuthEnv(gitToken?: string | null): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    if (!gitToken) return env;
    const basic = Buffer.from(`x-access-token:${gitToken}`).toString('base64');
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
    env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
    return env;
  }

  private execCapture(
    command: string,
    cwd: string,
    env?: NodeJS.ProcessEnv,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, {
        cwd,
        shell: true,
        stdio: 'pipe',
        env: env ?? process.env,
      });
      let out = '';
      let errOut = '';
      child.stdout?.on('data', (d) => (out += d.toString()));
      child.stderr?.on('data', (d) => (errOut += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(redactSecrets(out.trim()));
        else
          reject(
            new Error(
              redactSecrets(
                errOut.trim() || `Command '${command}' exited with code ${code}`,
              ),
            ),
          );
      });
    });
  }

  private execCommand(
    command: string,
    cwd: string,
    onLog: (msg: string) => void,
    signal?: AbortSignal,
    env?: NodeJS.ProcessEnv,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(new Error('Build aborted due to timeout.'));
      }
      const child = spawn(command, {
        cwd,
        shell: true,
        stdio: 'pipe',
        env: env ?? process.env,
      });
      const onAbort = () => {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
              stdio: 'ignore',
            });
          } else {
            child.kill('SIGKILL');
          }
        } catch {}
        reject(
          new Error('Build exceeded 10-minute timeout and was terminated.'),
        );
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      child.stdout?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(redactSecrets(text));
      });
      child.stderr?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(redactSecrets(text));
      });
      child.on('error', (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      });
      child.on('close', (code) => {
        signal?.removeEventListener('abort', onAbort);
        if (code === 0) resolve();
        else
          reject(
            new Error(
              redactSecrets(`Command '${command}' exited with code ${code}`),
            ),
          );
      });
    });
  }

  private getDirectorySizeBytes(dirPath: string): number {
    let total = 0;
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += this.getDirectorySizeBytes(fullPath);
      } else if (entry.isFile()) {
        total += fs.statSync(fullPath).size;
      }
      if (total > MAX_WORKSPACE_BYTES) return total;
    }
    return total;
  }

  private async findFreePort(startPort: number): Promise<number> {
    const isPortFree = (port: number) =>
      new Promise<boolean>((resolve) => {
        const srv = net.createServer();
        srv.once('error', () => resolve(false));
        srv.once('listening', () => {
          srv.close(() => resolve(true));
        });
        srv.listen(port, '0.0.0.0');
      });

    let port = startPort;
    while (!(await isPortFree(port))) {
      port += 1;
    }
    this.nextPort = port + 1;
    return port;
  }

  private normalizeHealthPath(rawPath?: string | null): string {
    if (!rawPath || typeof rawPath !== 'string') return '/';
    const trimmed = rawPath.trim();
    if (!trimmed) return '/';
    return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  }

  private safeRestartPolicy(rawPolicy?: string | null): string {
    const allowed = new Set(['unless-stopped', 'always', 'on-failure', 'no']);
    const p = (rawPolicy || '').trim().toLowerCase();
    return allowed.has(p) ? p : 'unless-stopped';
  }

  private async checkPortHealthy(
    port: number,
    healthPath = '/',
  ): Promise<boolean> {
    const normalizedPath = this.normalizeHealthPath(healthPath);
    return new Promise((resolve) => {
      const req = http.get(
        `http://localhost:${port}${normalizedPath}`,
        (res) => {
          resolve(res.statusCode !== undefined && res.statusCode < 500);
        },
      );
      req.on('error', () => resolve(false));
      req.setTimeout(1200, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  private async verifyContainerHealthy(
    containerId: string,
    hostPort: number,
    healthPath: string,
    appType: string | undefined,
    onLog: (msg: string) => void,
  ): Promise<boolean> {
    if (appType === 'WORKER' || appType === 'CRON_JOB') {
      onLog(
        `[HEALTH] Checking background ${appType} container process status...`,
      );
      for (let i = 0; i < 3; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        try {
          const state = (
            await this.execCapture(
              `docker inspect -f "{{.State.Running}}" ${containerId}`,
              this.buildsDir,
            )
          )
            .trim()
            .toLowerCase();
          if (state !== 'true') {
            return false;
          }
        } catch {
          return false;
        }
      }
      return true;
    }

    onLog(`[HEALTH] Probing http://localhost:${hostPort}${healthPath}...`);
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (await this.checkPortHealthy(hostPort, healthPath)) {
        return true;
      }
    }
    return false;
  }

  async renameProjectProxyRoute(
    projectId: string,
    oldName: string,
    newName: string,
    containerId?: string | null,
  ): Promise<boolean> {
    const oldHost = this.proxy.getSubdomainHost(oldName);
    const newHost = this.proxy.getSubdomainHost(newName);
    await this.proxy.removeRoute(oldHost).catch(() => {});

    let hostPort = this.runningApps.get(projectId)?.port || null;
    if (!hostPort && containerId) {
      try {
        const portOut = await this.execCapture(
          `docker port ${containerId}`,
          this.buildsDir,
        );
        const match = portOut.match(/:(\d+)\b/);
        if (match) hostPort = Number(match[1]);
      } catch {}
    }
    if (!hostPort) return false;

    const routed = await this.proxy.registerRoute(newHost, hostPort);
    const existing = this.runningApps.get(projectId);
    if (existing) {
      existing.projectName = newName;
      existing.publicUrl = routed
        ? this.proxy.getPublicUrl(newName, hostPort)
        : existing.publicUrl;
    }
    return routed;
  }

  async prepareProjectWorkspace(
    project: any,
    branch = 'main',
    gitToken?: string | null,
    onLog: (msg: string) => void = () => {},
    buildKey?: string,
    commitHash?: string,
  ): Promise<string> {
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const folderName = buildKey
      ? `${safeName}-${buildKey.replace(/[^a-z0-9_-]/gi, '')}`
      : safeName;
    const projectDir = path.resolve(this.buildsDir, folderName);

    if (!project.repositoryUrl) {
      onLog(
        '[INFO] No remote Git repository specified. Scaffolding Semay starter workspace...',
      );
      if (!fs.existsSync(projectDir))
        fs.mkdirSync(projectDir, { recursive: true });
      this.scaffoldStarterWorkspace(project, projectDir, onLog);
      return projectDir;
    }

    // The access token must never be part of the clone URL: URLs leak into
    // `ps`/argv, `git remote -v`, and error messages that are persisted as
    // build logs. Git picks the credential up from its own config env instead.
    const cloneUrl = project.repositoryUrl;
    const gitEnv = this.gitAuthEnv(gitToken);
    const runGit = (args: string, cwd: string) =>
      this.execCommand(args, cwd, onLog, undefined, gitEnv);

    if (!fs.existsSync(projectDir)) {
      onLog(
        `[GIT] Cloning repository '${project.repositoryUrl}' (branch: ${branch})...`,
      );
      try {
        await runGit(
          `git clone --depth 1 -b ${branch} "${cloneUrl}" "${projectDir}"`,
          this.buildsDir,
        );
      } catch {
        onLog(
          `[WARN] Branch '${branch}' clone failed, cloning default branch...`,
        );
        await runGit(
          `git clone --depth 1 "${cloneUrl}" "${projectDir}"`,
          this.buildsDir,
        );
      }
    } else {
      onLog(`[GIT] Syncing latest commits on '${branch}'...`);
      try {
        await runGit(
          `git -C "${projectDir}" fetch --depth 1 origin ${branch}`,
          projectDir,
        );
        await runGit(
          `git -C "${projectDir}" reset --hard origin/${branch}`,
          projectDir,
        );
      } catch (err: any) {
        onLog(
          `[WARN] Git sync failed (${err.message}). Re-cloning workspace...`,
        );
        fs.rmSync(projectDir, { recursive: true, force: true });
        await runGit(
          `git clone --depth 1 "${cloneUrl}" "${projectDir}"`,
          this.buildsDir,
        );
      }
    }

    if (
      commitHash &&
      /^[0-9a-fA-F]{7,40}$/.test(commitHash.trim()) &&
      fs.existsSync(path.join(projectDir, '.git'))
    ) {
      const targetCommit = commitHash.trim();
      onLog(`[GIT] Checking out pinned commit '${targetCommit}'...`);
      try {
        try {
          await runGit(
            `git -C "${projectDir}" fetch --depth 1 origin ${targetCommit}`,
            projectDir,
          );
        } catch {
          await runGit(`git -C "${projectDir}" fetch --unshallow`, projectDir).catch(
            () => runGit(`git -C "${projectDir}" fetch origin`, projectDir),
          );
        }
        await runGit(
          `git -C "${projectDir}" checkout --force ${targetCommit}`,
          projectDir,
        );
      } catch {
        onLog(
          `[WARN] Commit '${targetCommit}' is not in this repository. Building the head of '${branch}' instead.`,
        );
      }
    }

    return projectDir;
  }

  private scaffoldStarterWorkspace(
    project: any,
    projectDir: string,
    onLog: (msg: string) => void,
  ) {
    const hasFiles =
      fs.existsSync(path.resolve(projectDir, 'package.json')) ||
      fs.existsSync(path.resolve(projectDir, 'index.html')) ||
      fs.existsSync(path.resolve(projectDir, 'requirements.txt')) ||
      fs.existsSync(path.resolve(projectDir, 'Dockerfile'));
    if (hasFiles) return;

    const fw = (project.framework || '').toLowerCase();
    if (project.appType === 'FRONTEND_STATIC' || fw === 'static') {
      fs.writeFileSync(
        path.resolve(projectDir, 'index.html'),
        `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${project.name} · Semay</title></head>
<body style="font-family:system-ui;background:#070709;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0">
  <div style="text-align:center;border:1px solid #1e293b;padding:2rem 3rem;border-radius:8px">
    <p style="color:#10B981;font-family:monospace;font-size:12px">SEMAY STATIC EDGE</p>
    <h1>${project.name}</h1>
    <p style="color:#94a3b8">Deployed and running on Semay.</p>
  </div>
</body>
</html>`,
      );
      onLog('[TEMPLATE] Scaffolded static site starter (index.html).');
      return;
    }

    if (fw.includes('django')) {
      fs.writeFileSync(
        path.resolve(projectDir, 'requirements.txt'),
        'Django==5.1.4\n',
      );
      fs.writeFileSync(
        path.resolve(projectDir, 'manage.py'),
        `#!/usr/bin/env python
import os
import sys

def main():
    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "semay_site.settings")
    from django.core.management import execute_from_command_line
    execute_from_command_line(sys.argv)

if __name__ == "__main__":
    main()
`,
      );
      const sitePkg = path.resolve(projectDir, 'semay_site');
      fs.mkdirSync(sitePkg, { recursive: true });
      fs.writeFileSync(path.resolve(sitePkg, '__init__.py'), '');
      fs.writeFileSync(
        path.resolve(sitePkg, 'settings.py'),
        `SECRET_KEY = "semay-starter-key"
DEBUG = False
ALLOWED_HOSTS = ["*"]
ROOT_URLCONF = "semay_site.urls"
WSGI_APPLICATION = "semay_site.wsgi.application"
`,
      );
      fs.writeFileSync(
        path.resolve(sitePkg, 'urls.py'),
        `from django.http import JsonResponse
from django.urls import path

def home(_request):
    return JsonResponse({"status": "ok", "service": "${project.name}", "framework": "django", "platform": "Semay"})

urlpatterns = [path("", home)]
`,
      );
      fs.writeFileSync(
        path.resolve(sitePkg, 'wsgi.py'),
        `import os
from django.core.wsgi import get_wsgi_application
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "semay_site.settings")
application = get_wsgi_application()
`,
      );
      onLog('[TEMPLATE] Scaffolded Django Python starter (manage.py).');
      return;
    }

    if (fw.includes('python') || fw.includes('fastapi')) {
      fs.writeFileSync(
        path.resolve(projectDir, 'requirements.txt'),
        'fastapi==0.115.6\nuvicorn==0.34.0\n',
      );
      fs.writeFileSync(
        path.resolve(projectDir, 'main.py'),
        `from fastapi import FastAPI
app = FastAPI()

@app.get("/")
def root():
    return {"status": "ok", "service": "${project.name}", "platform": "Semay"}
`,
      );
      onLog('[TEMPLATE] Scaffolded FastAPI Python starter.');
      return;
    }

    if (fw === 'nextjs' || project.appType === 'FULLSTACK_SSR') {
      fs.writeFileSync(
        path.resolve(projectDir, 'package.json'),
        JSON.stringify(
          {
            name: project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
            version: '1.0.0',
            private: true,
            scripts: {
              build: 'next build',
              start: 'next start -H 0.0.0.0 -p ${PORT:-3000}',
            },
            dependencies: {
              next: '15.5.20',
              react: '19.1.0',
              'react-dom': '19.1.0',
            },
          },
          null,
          2,
        ),
      );
      fs.writeFileSync(
        path.resolve(projectDir, 'next.config.mjs'),
        'export default { reactStrictMode: true };\n',
      );
      fs.mkdirSync(path.resolve(projectDir, 'app'), { recursive: true });
      fs.writeFileSync(
        path.resolve(projectDir, 'app', 'layout.tsx'),
        `export const metadata = { title: '${project.name} · Semay' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body style={{ margin: 0, background: '#070709', color: '#f8fafc', fontFamily: 'system-ui' }}>{children}</body></html>;
}
`,
      );
      fs.writeFileSync(
        path.resolve(projectDir, 'app', 'page.tsx'),
        `export default function Home() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
      <div style={{ textAlign: 'center', border: '1px solid #1e293b', padding: '2rem 3rem', borderRadius: 8 }}>
        <p style={{ color: '#10B981', fontFamily: 'monospace', fontSize: 12 }}>SEMAY NEXT.JS EDGE</p>
        <h1>${project.name}</h1>
        <p style={{ color: '#94a3b8' }}>Running live on Semay Cloud.</p>
      </div>
    </main>
  );
}
`,
      );
      onLog('[TEMPLATE] Scaffolded Next.js 15 App Router starter.');
      return;
    }

    // Default Node.js API starter
    fs.writeFileSync(
      path.resolve(projectDir, 'package.json'),
      JSON.stringify(
        {
          name: project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
          version: '1.0.0',
          private: true,
          scripts: {
            build: 'echo "Build complete"',
            start: 'node index.js',
            'start:prod': 'node index.js',
          },
        },
        null,
        2,
      ),
    );
    fs.writeFileSync(
      path.resolve(projectDir, 'index.js'),
      `const http = require('http');
const port = Number(process.env.PORT || 3000);
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'ok', service: '${project.name}', path: req.url }));
});
server.listen(port, '0.0.0.0', () => console.log('Listening on 0.0.0.0:' + port));
`,
    );
    onLog('[TEMPLATE] Scaffolded Node.js HTTP API starter.');
  }

  private detectStaticOutputDir(
    project: any,
    projectDir: string,
  ): string | null {
    const candidates = [
      project.outputDirectory
        ? path.resolve(projectDir, project.outputDirectory)
        : null,
      path.resolve(projectDir, 'dist'),
      path.resolve(projectDir, 'build'),
      path.resolve(projectDir, 'out'),
      path.resolve(projectDir, 'public'),
      projectDir,
    ].filter(Boolean) as string[];

    for (const dir of candidates) {
      if (
        fs.existsSync(dir) &&
        fs.existsSync(path.resolve(dir, 'index.html'))
      ) {
        return dir;
      }
    }

    // Check subdirectories (e.g., Angular dist/<project-name>/browser or dist/<project-name>)
    const distDir = path.resolve(projectDir, 'dist');
    if (fs.existsSync(distDir)) {
      try {
        const subdirs = fs.readdirSync(distDir, { withFileTypes: true });
        for (const sub of subdirs) {
          if (sub.isDirectory()) {
            const subPath = path.resolve(distDir, sub.name);
            if (fs.existsSync(path.resolve(subPath, 'index.html')))
              return subPath;
            const browserPath = path.resolve(subPath, 'browser');
            if (fs.existsSync(path.resolve(browserPath, 'index.html')))
              return browserPath;
          }
        }
      } catch {}
    }

    return null;
  }

  detectRuntime(
    project: any,
    projectDir: string,
  ): 'python' | 'nextjs' | 'static' | 'node' {
    const fw = (project.framework || '').toLowerCase();
    const pkgPath = path.resolve(projectDir, 'package.json');
    const hasPkg = fs.existsSync(pkgPath);

    const isPython =
      project.runtimeVersion?.includes('python') ||
      ['python', 'django', 'fastapi', 'flask'].includes(fw) ||
      fs.existsSync(path.resolve(projectDir, 'requirements.txt')) ||
      fs.existsSync(path.resolve(projectDir, 'pyproject.toml')) ||
      fs.existsSync(path.resolve(projectDir, 'main.py')) ||
      fs.existsSync(path.resolve(projectDir, 'app.py')) ||
      fs.existsSync(path.resolve(projectDir, 'manage.py'));
    if (isPython) return 'python';

    if (
      fw === 'nextjs' ||
      fs.existsSync(path.resolve(projectDir, 'next.config.js')) ||
      fs.existsSync(path.resolve(projectDir, 'next.config.mjs')) ||
      fs.existsSync(path.resolve(projectDir, 'next.config.ts'))
    ) {
      return 'nextjs';
    }

    if (
      project.appType === 'FRONTEND_STATIC' ||
      ['vite', 'react', 'angular', 'astro', 'static'].includes(fw) ||
      (!hasPkg && fs.existsSync(path.resolve(projectDir, 'index.html')))
    ) {
      return 'static';
    }

    return 'node';
  }

  private generateStaticDockerfile(
    staticRelPath: string,
    nginxConfRelPath: string,
  ): string {
    return [
      'FROM nginx:alpine',
      `COPY "${staticRelPath}" /usr/share/nginx/html`,
      `COPY "${nginxConfRelPath}" /etc/nginx/conf.d/default.conf`,
      'EXPOSE 80',
      'CMD ["nginx", "-g", "daemon off;"]',
    ].join('\n');
  }

  private generateDockerfile(
    project: any,
    projectDir: string,
    containerPort: number,
  ): string {
    const pkgPath = path.resolve(projectDir, 'package.json');
    const runtime = this.detectRuntime(project, projectDir);

    if (runtime === 'python') {
      const entry = fs.existsSync(path.resolve(projectDir, 'main.py'))
        ? 'main.py'
        : fs.existsSync(path.resolve(projectDir, 'app.py'))
          ? 'app.py'
          : 'manage.py';

      let pythonStartCmd = `python ${entry}`;
      if (project.startCommand) {
        pythonStartCmd = project.startCommand;
      } else if (fs.existsSync(path.resolve(projectDir, 'manage.py'))) {
        pythonStartCmd = `python manage.py runserver 0.0.0.0:${containerPort}`;
      } else if (
        fs.existsSync(path.resolve(projectDir, 'main.py')) &&
        fs
          .readFileSync(path.resolve(projectDir, 'main.py'), 'utf8')
          .includes('FastAPI')
      ) {
        pythonStartCmd = `uvicorn main:app --host 0.0.0.0 --port ${containerPort}`;
      } else if (
        fs.existsSync(path.resolve(projectDir, 'app.py')) &&
        fs
          .readFileSync(path.resolve(projectDir, 'app.py'), 'utf8')
          .includes('Flask')
      ) {
        pythonStartCmd = `gunicorn --bind 0.0.0.0:${containerPort} app:app`;
      }

      const pythonImage = project.runtimeVersion?.includes('python')
        ? project.runtimeVersion.includes('-slim')
          ? project.runtimeVersion
          : `${project.runtimeVersion}-slim`
        : 'python:3.11-slim';

      return [
        `FROM ${pythonImage}`,
        'WORKDIR /app',
        'COPY . .',
        'RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi',
        'RUN addgroup --gid 1000 semay 2>/dev/null || true && adduser --disabled-password --gecos "" --uid 1000 --gid 1000 semay 2>/dev/null || true && chown -R 1000:1000 /app',
        'USER 1000:1000',
        `ENV PORT=${containerPort}`,
        `EXPOSE ${containerPort}`,
        `CMD ["sh", "-c", "${pythonStartCmd.replace(/"/g, '\\"')}"]`,
      ].join('\n');
    }

    let startCmd = project.startCommand || 'npm start';
    if (!project.startCommand && fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        const scripts = pkg.scripts || {};
        if (scripts['start:prod']) startCmd = 'npm run start:prod';
        else if (scripts.start) startCmd = 'npm start';
        else if (scripts.dev) startCmd = 'npm run dev';
        else if (pkg.main) startCmd = `node ${pkg.main}`;
      } catch {}
    }

    const hasLockfile = fs.existsSync(
      path.resolve(projectDir, 'package-lock.json'),
    );
    const requestedInstall =
      project.installCommand || 'npm install --production=false';
    const installCmd =
      requestedInstall.trim() === 'npm ci' && !hasLockfile
        ? 'npm install --production=false'
        : requestedInstall;
    const buildCmd =
      project.buildCommand ||
      'if grep -q \'"build"\' package.json; then npm run build; fi';
    const nodeImage = project.runtimeVersion?.includes('node')
      ? project.runtimeVersion.includes('-alpine')
        ? project.runtimeVersion
        : `${project.runtimeVersion}-alpine`
      : 'node:20-alpine';

    return [
      `FROM ${nodeImage}`,
      'WORKDIR /app',
      'COPY package*.json ./',
      `RUN ${installCmd}`,
      'COPY . .',
      `RUN ${buildCmd}`,
      'RUN mkdir -p /app/.next/cache && chown -R 1000:1000 /app',
      'USER 1000:1000',
      'ENV NODE_ENV=production',
      'ENV HOSTNAME=0.0.0.0',
      `ENV PORT=${containerPort}`,
      `EXPOSE ${containerPort}`,
      `CMD ["sh", "-c", "${startCmd.replace(/"/g, '\\"')}"]`,
    ].join('\n');
  }

  async deployApp(
    project: any,
    branch = 'main',
    gitToken?: string | null,
    onLog: (msg: string) => void = () => {},
    options?: {
      environment?: string;
      prNumber?: number;
      commitHash?: string;
      deploymentId?: string;
      signal?: AbortSignal;
    },
  ): Promise<DeployResult> {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(
      () => controller.abort(),
      BUILD_TIMEOUT_MS,
    );
    const activeSignal = options?.signal || controller.signal;

    const deployTag = options?.deploymentId
      ? options.deploymentId.slice(0, 12)
      : Date.now().toString();
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const expectedIsolatedDir = path.resolve(
      this.buildsDir,
      `${safeName}-${deployTag.replace(/[^a-z0-9_-]/gi, '')}`,
    );
    const workDir = await this.prepareProjectWorkspace(
      project,
      branch,
      gitToken,
      onLog,
      deployTag,
      options?.commitHash,
    );
    const workspaceBytes = this.getDirectorySizeBytes(workDir);
    if (workspaceBytes > MAX_WORKSPACE_BYTES) {
      if (workDir === expectedIsolatedDir && fs.existsSync(workDir)) {
        fs.rmSync(workDir, { recursive: true, force: true });
      }
      clearTimeout(timeoutHandle);
      throw new Error('Repository exceeds the 500 MB workspace size limit.');
    }

    const projectDir = project.rootDirectory
      ? path.resolve(workDir, project.rootDirectory)
      : workDir;
    if (
      projectDir !== workDir &&
      !projectDir.startsWith(`${workDir}${path.sep}`)
    ) {
      clearTimeout(timeoutHandle);
      throw new Error('Invalid rootDirectory outside repository workspace.');
    }

    const projectNetwork = await this.ensureProjectNetwork(project.id);
    const isPreview = options?.environment === 'PREVIEW';
    const previewTag = options?.prNumber
      ? `pr-${options.prNumber}`
      : branch.replace(/[^a-z0-9-]/gi, '-');
    const oldContainerId = project.containerId;
    const hostPort = await this.findFreePort(this.nextPort);
    const safeSlug = project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const containerName = isPreview
      ? `semay-${safeSlug}-preview-${previewTag}-${Date.now().toString().slice(-4)}`
      : `semay-${safeSlug}-${Date.now().toString().slice(-5)}`;
    const imageName = `semay/${safeSlug}:${isPreview ? `preview-${previewTag}-${deployTag}` : deployTag}`;
    const cpuLimit = project.cpuLimit || 0.5;
    const memoryMb = project.memoryLimitMb || 512;
    const pidsLimit = 128;
    const restartPolicy = this.safeRestartPolicy(project.restartPolicy);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    const envFilePath = path.resolve(projectDir, '.env.semay');
    const semayDockerfile = path.resolve(projectDir, 'Dockerfile.semay');
    const nginxConf = path.resolve(projectDir, '.nginx.semay.conf');
    const envLines = (project.envVars || []).map(
      (v: { key: string; value: string }) => `${v.key}=${v.value}`,
    );

    const hasUserDockerfile = fs.existsSync(
      path.resolve(projectDir, 'Dockerfile'),
    );
    const detectedRuntime = this.detectRuntime(project, projectDir);
    const isStaticFrontend = detectedRuntime === 'static' && !hasUserDockerfile;

    let containerPort = Number(project.port) > 0 ? Number(project.port) : 3000;
    let containerId = '';

    try {
      if (isStaticFrontend) {
        onLog(
          '[DOCKER] Auto-detected static site. Building inside isolated Node 20 container...',
        );
        const pkgPath = path.resolve(projectDir, 'package.json');
        if (fs.existsSync(pkgPath)) {
          const hasLockfile = fs.existsSync(
            path.resolve(projectDir, 'package-lock.json'),
          );
          const requestedInstall =
            project.installCommand || 'npm install --production=false';
          const installCmd =
            requestedInstall.trim() === 'npm ci' && !hasLockfile
              ? 'npm install --production=false'
              : requestedInstall;
          const buildCmd = project.buildCommand || 'npm run build';
          try {
            await this.execCommand(
              `docker run --rm --cap-drop=ALL --security-opt=no-new-privileges:true --pids-limit=${pidsLimit} --memory=${memoryMb}m --memory-swap=${memoryMb}m --cpus=${cpuLimit} -v "${projectDir}:/app" -w /app node:20-alpine sh -c "${installCmd} && ${buildCmd}"`,
              projectDir,
              onLog,
              activeSignal,
            );
          } catch (dockerBuildErr: any) {
            if (activeSignal.aborted) throw dockerBuildErr;
            // Builds must never fall back to executing project commands on the
            // control-plane host: a repository controls installCommand/buildCmd
            // via its project settings, so a host fallback is remote code
            // execution. Fail closed instead and surface the real error.
            onLog(
              '[ERROR] Isolated container build failed. Builds never run on the Semay host. Fix the build error or provide a Dockerfile.',
            );
            throw dockerBuildErr;
          }
        }

        const staticDir = this.detectStaticOutputDir(project, projectDir);
        if (!staticDir) {
          throw new Error(
            'Static output directory (dist/build/out/index.html) not found after build.',
          );
        }

        fs.writeFileSync(
          nginxConf,
          `server {\n  listen 80;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n`,
        );

        const staticRel =
          path.relative(projectDir, staticDir).replace(/\\/g, '/') || '.';
        fs.writeFileSync(
          semayDockerfile,
          this.generateStaticDockerfile(staticRel, '.nginx.semay.conf'),
        );
        await this.execCommand(
          `docker build -f "${semayDockerfile}" -t ${imageName} "${projectDir}"`,
          projectDir,
          onLog,
          activeSignal,
        );

        containerPort = 80;
        onLog(
          `[DOCKER] Starting hardened Nginx image ${imageName} on network ${projectNetwork} (${cpuLimit} vCPU / ${memoryMb}MB / PIDs ${pidsLimit})...`,
        );
        containerId = await this.execCapture(
          // Nginx needs CHOWN/SETUID/SETGID/DAC_OVERRIDE to prepare its cache
          // directories. Docker's default caps are dropped, so add these back
          // or nginx exits at startup and the site stays blank.
          `docker run -d --name ${containerName} --network ${projectNetwork} --add-host=host.docker.internal:127.0.0.1 --cap-drop=ALL --cap-add=CHOWN --cap-add=SETGID --cap-add=SETUID --cap-add=DAC_OVERRIDE --security-opt=no-new-privileges:true --pids-limit=${pidsLimit} --memory=${memoryMb}m --memory-swap=${memoryMb}m --cpus=${cpuLimit} --read-only --tmpfs /var/cache/nginx:rw,noexec,nosuid --tmpfs /var/run:rw,noexec,nosuid --tmpfs /tmp:rw,noexec,nosuid --restart ${restartPolicy} -p ${hostPort}:80 ${imageName}`,
          projectDir,
        );
      } else {
        let dockerfileFlag = '';
        if (!hasUserDockerfile) {
          fs.writeFileSync(
            semayDockerfile,
            this.generateDockerfile(project, projectDir, containerPort),
          );
          dockerfileFlag = `-f "${semayDockerfile}"`;
          onLog(
            '[DOCKER] Generated hardened non-root Dockerfile.semay for isolated container build.',
          );
        } else {
          onLog('[DOCKER] Detected user Dockerfile. Building image...');
        }

        await this.execCommand(
          `docker build ${dockerfileFlag} -t ${imageName} "${projectDir}"`,
          projectDir,
          onLog,
          activeSignal,
        );

        envLines.push(`PORT=${containerPort}`);
        envLines.push(`NODE_ENV=production`);
        fs.writeFileSync(envFilePath, envLines.join('\n'));

        const userFlag = !hasUserDockerfile ? '--user 1000:1000 ' : '';
        onLog(
          `[DOCKER] Starting hardened container ${containerName} on network ${projectNetwork} (${cpuLimit} vCPU / ${memoryMb}MB / PIDs ${pidsLimit})...`,
        );
        containerId = await this.execCapture(
          `docker run -d --name ${containerName} --network ${projectNetwork} --add-host=host.docker.internal:127.0.0.1 ${userFlag}--cap-drop=ALL --security-opt=no-new-privileges:true --pids-limit=${pidsLimit} --memory=${memoryMb}m --memory-swap=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} -p ${hostPort}:${containerPort} --env-file "${envFilePath}" ${imageName}`,
          projectDir,
        );
      }
    } finally {
      clearTimeout(timeoutHandle);
      for (const tempFile of [envFilePath, semayDockerfile, nginxConf]) {
        if (fs.existsSync(tempFile)) {
          try {
            fs.unlinkSync(tempFile);
          } catch {}
        }
      }
      if (workDir === expectedIsolatedDir && fs.existsSync(workDir)) {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {}
      }
    }

    const isBackgroundService =
      project.appType === 'WORKER' || project.appType === 'CRON_JOB';
    const healthy = await this.verifyContainerHealthy(
      containerId,
      hostPort,
      healthPath,
      project.appType,
      onLog,
    );

    if (!healthy) {
      onLog(
        `[ERROR] ${isBackgroundService ? 'Process' : 'Health'} check failed; removing unhealthy container ${containerId.slice(0, 12)} and aborting proxy routing.`,
      );
      try {
        await this.execCapture(`docker rm -f ${containerId}`, this.buildsDir);
      } catch {}
      throw new Error(
        isBackgroundService
          ? `Container ${project.appType} process failed stability check.`
          : `Container health check failed on port ${hostPort}. Traffic was not routed.`,
      );
    }

    if (isBackgroundService) {
      onLog(
        `[HEALTH] ${project.appType} container ${containerId.slice(0, 12)} is running (no HTTP proxy route required).`,
      );
      if (!isPreview && oldContainerId && oldContainerId !== containerId) {
        await this.stopApp(project.id, oldContainerId);
      }
      if (!isPreview) {
        this.runningApps.set(project.id, {
          projectId: project.id,
          projectName: project.name,
          port: hostPort,
          containerId,
          imageName,
          publicUrl: '',
        });
      }
      return { url: '', containerId, imageName };
    }

    onLog(`[HEALTH] Health check passed (HTTP 200 OK on port ${hostPort}).`);

    // Zero-downtime proxy swap: register subdomain in Caddy, then remove old container (if production)
    const subdomainHost = isPreview
      ? this.proxy.getPreviewSubdomainHost(project.name, previewTag)
      : this.proxy.getSubdomainHost(project.name);
    const routed = await this.proxy.registerRoute(subdomainHost, hostPort);
    const publicUrl = routed
      ? isPreview
        ? this.proxy.getPreviewPublicUrl(project.name, previewTag, hostPort)
        : this.proxy.getPublicUrl(project.name, hostPort)
      : `http://localhost:${hostPort}`;

    if (routed) {
      onLog(
        `[PROXY] Live ${isPreview ? 'preview' : 'production'} subdomain routed: ${publicUrl} -> localhost:${hostPort}`,
      );
      await this.syncCustomDomains(project, hostPort, isPreview, onLog);
    }

    if (!isPreview && oldContainerId && oldContainerId !== containerId) {
      onLog(
        `[CLEANUP] Swapped production traffic; removing previous container ${oldContainerId.slice(0, 12)}...`,
      );
      await this.stopApp(project.id, oldContainerId);
    }

    if (!isPreview) {
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port: hostPort,
        containerId,
        imageName,
        publicUrl,
      });
    }

    return { url: publicUrl, containerId, imageName };
  }

  private async syncCustomDomains(
    project: any,
    hostPort: number,
    isPreview: boolean,
    onLog: (msg: string) => void,
  ) {
    if (isPreview || !Array.isArray(project.domains)) return;
    for (const customDom of project.domains) {
      if (!customDom?.domain) continue;
      const customRouted = customDom.redirectTo
        ? await this.proxy.registerRedirect(
            customDom.domain,
            customDom.redirectTo,
            customDom.redirectStatusCode || 301,
          )
        : await this.proxy.registerRoute(customDom.domain, hostPort);
      if (customRouted) {
        onLog(
          `[PROXY] Synced custom domain: ${customDom.domain} -> localhost:${hostPort}`,
        );
      }
    }
  }

  async rollbackToImage(
    project: any,
    imageName: string,
    onLog: (msg: string) => void = () => {},
  ): Promise<DeployResult> {
    const projectNetwork = await this.ensureProjectNetwork(project.id);
    const oldContainerId = project.containerId;
    const hostPort = await this.findFreePort(this.nextPort);
    const safeSlug = project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const containerName = `semay-${safeSlug}-rb-${Date.now().toString().slice(-5)}`;
    const cpuLimit = project.cpuLimit || 0.5;
    const memoryMb = project.memoryLimitMb || 512;
    const pidsLimit = 128;
    const isStatic = project.appType === 'FRONTEND_STATIC';
    const containerPort = isStatic
      ? 80
      : Number(project.port) > 0
        ? Number(project.port)
        : 3000;
    const restartPolicy = this.safeRestartPolicy(project.restartPolicy);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    const envLines = (project.envVars || []).map(
      (v: { key: string; value: string }) => `${v.key}=${v.value}`,
    );
    let envFileFlag = '';
    let envFilePath: string | null = null;
    if (!isStatic) {
      envLines.push(`PORT=${containerPort}`);
      envLines.push(`NODE_ENV=production`);
      envFilePath = path.resolve(
        this.buildsDir,
        `.env.semay.rb.${safeSlug}.${Date.now()}`,
      );
      fs.writeFileSync(envFilePath, envLines.join('\n'));
      envFileFlag = ` --env-file "${envFilePath}"`;
    }

    onLog(
      `[ROLLBACK] Launching container from immutable image '${imageName}'...`,
    );
    let containerId = '';
    try {
      containerId = await this.execCapture(
        isStatic
          ? `docker run -d --name ${containerName} --network ${projectNetwork} --add-host=host.docker.internal:127.0.0.1 --cap-drop=ALL --cap-add=CHOWN --cap-add=SETGID --cap-add=SETUID --cap-add=DAC_OVERRIDE --security-opt=no-new-privileges:true --pids-limit=${pidsLimit} --memory=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} -p ${hostPort}:${containerPort}${envFileFlag} ${imageName}`
          : `docker run -d --name ${containerName} --network ${projectNetwork} --add-host=host.docker.internal:127.0.0.1 --cap-drop=ALL --security-opt=no-new-privileges:true --pids-limit=${pidsLimit} --memory=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} -p ${hostPort}:${containerPort}${envFileFlag} ${imageName}`,
        this.buildsDir,
      );
    } finally {
      if (envFilePath && fs.existsSync(envFilePath)) {
        try {
          fs.unlinkSync(envFilePath);
        } catch {}
      }
    }

    const healthy = await this.verifyContainerHealthy(
      containerId,
      hostPort,
      healthPath,
      project.appType,
      onLog,
    );

    if (!healthy) {
      try {
        await this.execCapture(`docker rm -f ${containerId}`, this.buildsDir);
      } catch {}
      throw new Error(
        `Rollback container failed health check on port ${hostPort}; existing container preserved.`,
      );
    }

    const isBackgroundService =
      project.appType === 'WORKER' || project.appType === 'CRON_JOB';
    if (isBackgroundService) {
      if (oldContainerId && oldContainerId !== containerId) {
        await this.stopApp(project.id, oldContainerId);
      }
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port: hostPort,
        containerId,
        imageName,
        publicUrl: '',
      });
      onLog(`[ROLLBACK] Background ${project.appType} container swapped cleanly.`);
      return { url: '', containerId, imageName };
    }

    const subdomainHost = this.proxy.getSubdomainHost(project.name);
    const routed = await this.proxy.registerRoute(subdomainHost, hostPort);
    const publicUrl = routed
      ? this.proxy.getPublicUrl(project.name, hostPort)
      : `http://localhost:${hostPort}`;

    if (routed) {
      await this.syncCustomDomains(project, hostPort, false, onLog);
    }

    if (oldContainerId && oldContainerId !== containerId) {
      await this.stopApp(project.id, oldContainerId);
    }

    this.runningApps.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      port: hostPort,
      containerId,
      imageName,
      publicUrl,
    });

    onLog(`[ROLLBACK] Traffic swapped cleanly to ${publicUrl}.`);
    return { url: publicUrl, containerId, imageName };
  }

  async ensureContainerRunning(
    containerId: string,
  ): Promise<'HEALTHY' | 'RESTARTED' | 'FAILED'> {
    try {
      const running = await this.execCapture(
        `docker inspect --format "{{.State.Running}}" ${containerId}`,
        this.buildsDir,
      );
      if (running === 'true') return 'HEALTHY';
      await this.execCapture(`docker restart ${containerId}`, this.buildsDir);
      this.logger.warn(
        `Auto-restarted stopped container ${containerId.slice(0, 12)}.`,
      );
      return 'RESTARTED';
    } catch {
      return 'FAILED';
    }
  }

  async getContainerLogs(containerId: string, tail = 80): Promise<string[]> {
    const safeTail = Math.max(1, Math.min(500, Math.floor(tail)));
    try {
      const { stdout, stderr } = await new Promise<{
        stdout: string;
        stderr: string;
      }>((resolve, reject) => {
        execFile(
          'docker',
          ['logs', '--tail', String(safeTail), '--timestamps', containerId],
          { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 },
          (err, out, errOut) => {
            if (err && !out && !errOut) return reject(err);
            resolve({ stdout: out || '', stderr: errOut || '' });
          },
        );
      });
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
      if (!combined) return [];
      return combined.split(/\r?\n/).slice(-safeTail);
    } catch {
      return [];
    }
  }

  private parseSizeToMb(raw: string): number {
    const val = raw.trim().toLowerCase();
    const num = parseFloat(val) || 0;
    if (val.includes('gb') || val.includes('gib')) return num * 1024;
    if (val.includes('kb') || val.includes('kib')) return num / 1024;
    if (val.endsWith('b') && !val.endsWith('mb') && !val.endsWith('mib')) {
      return num / (1024 * 1024);
    }
    return num;
  }

  async getContainerStats(
    containerId: string,
  ): Promise<{
    cpuPercent: number;
    memoryMb: number;
    netRxMb: number;
    netTxMb: number;
  } | null> {
    try {
      const raw = await this.execCapture(
        `docker stats --no-stream --format "{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}" ${containerId}`,
        this.buildsDir,
      );
      const [cpuStr, memStr, netStr] = raw.split('|');
      const cpuPercent =
        parseFloat((cpuStr || '0').replace('%', '').trim()) || 0;
      const usedPart = (memStr || '').split('/')[0]?.trim() || '0MiB';
      const memoryMb = this.parseSizeToMb(usedPart);

      const [rxPart, txPart] = (netStr || '').split('/');
      const netRxMb = this.parseSizeToMb(rxPart || '0MB');
      const netTxMb = this.parseSizeToMb(txPart || '0MB');

      return {
        cpuPercent: Math.round(cpuPercent * 100) / 100,
        memoryMb: Math.round(memoryMb * 100) / 100,
        netRxMb: Math.round(netRxMb * 100) / 100,
        netTxMb: Math.round(netTxMb * 100) / 100,
      };
    } catch {
      return null;
    }
  }

  async getRuntimeLogs(containerId: string, tail = 200): Promise<string[]> {
    const safeTail = Math.min(Math.max(Number(tail) || 200, 10), 1000);
    if (!/^[a-zA-Z0-9_-]{6,128}$/.test(containerId)) {
      return [];
    }
    return new Promise((resolve) => {
      const child = spawn(
        'docker',
        ['logs', '--tail', String(safeTail), '--timestamps', containerId],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let combined = '';
      child.stdout?.on('data', (d) => (combined += d.toString()));
      child.stderr?.on('data', (d) => (combined += d.toString()));
      child.on('error', () => resolve([]));
      child.on('close', () => {
        const lines = combined
          .split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter((l) => l.length > 0);
        resolve(lines);
      });
    });
  }
}
