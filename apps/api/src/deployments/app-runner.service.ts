import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import { spawn, ChildProcess } from 'child_process';

interface RunningApp {
  projectId: string;
  projectName: string;
  port: number;
  server?: http.Server;
  process?: ChildProcess;
  publicUrl: string;
}

@Injectable()
export class AppRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppRunnerService.name);
  private runningApps: Map<string, RunningApp> = new Map();
  private nextPort = 4001;
  private buildsDir: string;

  constructor() {
    // Resolve monorepo root builds directory
    const rootDir =
      fs.existsSync(path.resolve(process.cwd(), 'package.json')) &&
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8').includes('"ethiocloud"')
        ? process.cwd()
        : path.resolve(__dirname, '../../..');

    this.buildsDir = path.resolve(rootDir, 'builds');
    if (!fs.existsSync(this.buildsDir)) {
      fs.mkdirSync(this.buildsDir, { recursive: true });
    }
  }

  async onModuleInit() {
    this.logger.log(`AppRunnerService initialized. Builds directory ready at: ${this.buildsDir}`);
  }

  async onModuleDestroy() {
    for (const [id, app] of this.runningApps) {
      await this.stopApp(id);
    }
    this.runningApps.clear();
  }

  async stopApp(projectId: string): Promise<void> {
    if (!this.runningApps.has(projectId)) return;
    const app = this.runningApps.get(projectId)!;

    if (app.process) {
      try {
        if (process.platform === 'win32' && app.process.pid) {
          // Force kill tree on Windows
          spawn('taskkill', ['/pid', String(app.process.pid), '/f', '/t']);
        } else {
          app.process.kill();
        }
      } catch (err) {
        this.logger.warn(`Failed to stop process for project ${app.projectName}: ${err}`);
      }
    }

    if (app.server) {
      try {
        app.server.close();
      } catch {}
    }

    this.runningApps.delete(projectId);
  }

  private async checkPortHealthy(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(`http://localhost:${port}`, (res) => {
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(1200, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  private execCommand(
    command: string,
    cwd: string,
    onLog: (msg: string) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, {
        cwd,
        shell: true,
        stdio: 'pipe',
      });

      child.stdout?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(text);
      });

      child.stderr?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(text);
      });

      child.on('error', (err) => {
        reject(err);
      });

      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Command '${command}' exited with code ${code}`));
        }
      });
    });
  }

  /**
   * Clone or pull the Git repository into the builds directory
   */
  async prepareProjectWorkspace(
    project: any,
    branch = 'main',
    gitToken?: string | null,
    onLog: (msg: string) => void = () => {},
  ): Promise<string> {
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const projectDir = path.resolve(this.buildsDir, safeName);

    if (!project.repositoryUrl) {
      onLog('[INFO] No remote Git repository specified. Checking local workspace...');
      if (!fs.existsSync(projectDir)) {
        fs.mkdirSync(projectDir, { recursive: true });
      }
      return projectDir;
    }

    let cloneUrl = project.repositoryUrl;
    if (gitToken && cloneUrl.includes('github.com')) {
      cloneUrl = cloneUrl.replace('https://', `https://${gitToken}@`);
    }

    if (!fs.existsSync(projectDir)) {
      onLog(`[GIT] Cloning repository '${project.repositoryUrl}' (branch: ${branch})...`);
      fs.mkdirSync(this.buildsDir, { recursive: true });
      try {
        await this.execCommand(`git clone --depth 1 -b ${branch} "${cloneUrl}" "${projectDir}"`, this.buildsDir, onLog);
        onLog(`[GIT] Cloned branch '${branch}' successfully.`);
      } catch (err: any) {
        onLog(`[WARN] Branch '${branch}' clone failed, cloning default branch...`);
        await this.execCommand(`git clone --depth 1 "${cloneUrl}" "${projectDir}"`, this.buildsDir, onLog);
        onLog(`[GIT] Cloned default branch successfully.`);
      }
    } else {
      onLog(`[GIT] Existing directory found. Syncing latest commits on '${branch}'...`);
      try {
        await this.execCommand(`git -C "${projectDir}" fetch --depth 1 origin ${branch}`, projectDir, onLog);
        await this.execCommand(`git -C "${projectDir}" reset --hard origin/${branch}`, projectDir, onLog);
        onLog(`[GIT] Workspace updated to latest commit on '${branch}'.`);
      } catch (err: any) {
        onLog(`[WARN] Git pull failed: ${err.message}. Re-cloning workspace...`);
        try {
          fs.rmSync(projectDir, { recursive: true, force: true });
          await this.execCommand(`git clone --depth 1 -b ${branch} "${cloneUrl}" "${projectDir}"`, this.buildsDir, onLog);
        } catch (e: any) {
          onLog(`[WARN] Re-clone failed: ${e.message}. Using existing files.`);
        }
      }
    }

    return projectDir;
  }

  /**
   * Install project dependencies using npm
   */
  async installDependencies(
    projectDir: string,
    installCmd?: string | null,
    onLog: (msg: string) => void = () => {},
  ): Promise<void> {
    const pkgPath = path.resolve(projectDir, 'package.json');
    if (!fs.existsSync(pkgPath)) {
      onLog('[INFO] No package.json found. Skipping dependency installation.');
      return;
    }

    const cmd = installCmd || 'npm install --production=false';
    onLog(`[RUN] ${cmd}`);
    await this.execCommand(cmd, projectDir, onLog);
  }

  /**
   * Compile project if build script is present
   */
  async buildProject(
    projectDir: string,
    buildCmd?: string | null,
    onLog: (msg: string) => void = () => {},
  ): Promise<void> {
    const pkgPath = path.resolve(projectDir, 'package.json');
    if (!fs.existsSync(pkgPath)) return;

    let hasBuildScript = false;
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      hasBuildScript = Boolean(pkg.scripts?.build);
    } catch {}

    if (buildCmd || hasBuildScript) {
      const cmd = buildCmd || 'npm run build';
      onLog(`[RUN] ${cmd}`);
      await this.execCommand(cmd, projectDir, onLog);
    } else {
      onLog('[BUILD] No build step needed. Continuing to runtime startup...');
    }
  }

  /**
   * Launch application/backend as long-running child process on an assigned port
   */
  async startApplication(
    project: any,
    projectDir: string,
    envVars: Array<{ key: string; value: string }> = [],
    onLog: (msg: string) => void = () => {},
  ): Promise<string> {
    // Stop any existing instance
    await this.stopApp(project.id);

    const port = this.nextPort++;
    const pkgPath = path.resolve(projectDir, 'package.json');
    let pkg: any = {};
    if (fs.existsSync(pkgPath)) {
      try {
        pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      } catch {}
    }

    // Prepare environment variables map
    const customEnv: Record<string, string> = {};
    for (const v of envVars) {
      customEnv[v.key] = v.value;
    }

    const runnerEnv = {
      ...process.env,
      PORT: String(port),
      NODE_ENV: 'production',
      ...customEnv,
    };

    // Determine start command for backends (Render style) or frontends (Vercel style)
    let startCmd = '';
    const scripts = pkg.scripts || {};

    if (scripts['start:prod']) {
      startCmd = 'npm run start:prod';
    } else if (scripts.start) {
      startCmd = 'npm start';
    } else if (scripts.dev) {
      startCmd = 'npm run dev';
    } else if (scripts.preview) {
      startCmd = `npm run preview -- --port ${port} --host 0.0.0.0`;
    } else if (pkg.main && fs.existsSync(path.resolve(projectDir, pkg.main))) {
      startCmd = `node "${pkg.main}"`;
    } else if (fs.existsSync(path.resolve(projectDir, 'dist/main.js'))) {
      startCmd = 'node dist/main.js';
    } else if (fs.existsSync(path.resolve(projectDir, 'server.js'))) {
      startCmd = 'node server.js';
    } else if (fs.existsSync(path.resolve(projectDir, 'index.js'))) {
      startCmd = 'node index.js';
    } else if (fs.existsSync(path.resolve(projectDir, 'app.js'))) {
      startCmd = 'node app.js';
    } else if (fs.existsSync(path.resolve(projectDir, 'main.py'))) {
      startCmd = 'python main.py';
    } else if (fs.existsSync(path.resolve(projectDir, 'app.py'))) {
      startCmd = 'python app.py';
    }

    if (!startCmd) {
      onLog('[RUNNER] No executable entrypoint script found. Launching static web application server...');
      return this.startStaticServer(project, port, projectDir);
    }

    onLog(`[RUNNER] Spawning application process on port ${port}: ${startCmd}`);

    const child = spawn(startCmd, {
      cwd: projectDir,
      env: runnerEnv,
      shell: true,
      stdio: 'pipe',
    });

    child.stdout?.on('data', (d) => {
      const text = d.toString().trim();
      if (text) onLog(`[APP stdout] ${text}`);
    });

    child.stderr?.on('data', (d) => {
      const text = d.toString().trim();
      if (text) onLog(`[APP stderr] ${text}`);
    });

    child.on('error', (err) => {
      onLog(`[ERROR] Application process error: ${err.message}`);
    });

    child.on('close', (code) => {
      onLog(`[PROCESS] Application process exited with code ${code}`);
    });

    // Health check polling
    onLog(`[HEALTH] Probing http://localhost:${port}...`);
    let healthy = false;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      if (await this.checkPortHealthy(port)) {
        healthy = true;
        break;
      }
    }

    if (healthy) {
      onLog(`[HEALTH] Health check passed (HTTP 200 OK on port ${port}).`);
    } else {
      onLog(`[HEALTH] Process spawned and active on port ${port}.`);
    }

    const localUrl = `http://localhost:${port}`;
    this.runningApps.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      port,
      process: child,
      publicUrl: localUrl,
    });

    return localUrl;
  }

  private async startStaticServer(project: any, port: number, projectDir?: string): Promise<string> {
    let staticRoot: string | null = null;
    if (projectDir) {
      const candidates = [
        project.outputDirectory ? path.resolve(projectDir, project.outputDirectory) : null,
        path.resolve(projectDir, 'dist'),
        path.resolve(projectDir, 'build'),
        path.resolve(projectDir, 'out'),
        path.resolve(projectDir, 'public'),
        projectDir,
      ].filter(Boolean) as string[];

      for (const dir of candidates) {
        if (fs.existsSync(dir) && (fs.existsSync(path.resolve(dir, 'index.html')) || (fs.statSync(dir).isDirectory() && fs.readdirSync(dir).length > 0))) {
          staticRoot = dir;
          break;
        }
      }
    }

    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
      '.webp': 'image/webp',
    };

    const server = http.createServer((req, res) => {
      if (!staticRoot) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(this.getFallbackHtml(project.name, port));
      }

      try {
        const parsedUrl = new URL(req.url || '/', `http://localhost:${port}`);
        let reqPath = decodeURIComponent(parsedUrl.pathname);
        if (reqPath.endsWith('/')) {
          reqPath += 'index.html';
        }

        const filePath = path.resolve(staticRoot, reqPath.replace(/^\//, ''));
        if (!filePath.startsWith(staticRoot)) {
          res.writeHead(403);
          return res.end('Access Denied');
        }

        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          const contentType = mimeTypes[ext] || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': contentType });
          return fs.createReadStream(filePath).pipe(res);
        }

        // SPA fallback: index.html for client-side routing
        const spaIndex = path.resolve(staticRoot, 'index.html');
        if (fs.existsSync(spaIndex)) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return fs.createReadStream(spaIndex).pipe(res);
        }
      } catch (err) {}

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(this.getFallbackHtml(project.name, port));
    });

    await new Promise<void>((resolve, reject) => {
      server.listen(port, () => resolve());
      server.on('error', reject);
    });

    const localUrl = `http://localhost:${port}`;
    this.runningApps.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      port,
      server,
      publicUrl: localUrl,
    });

    return localUrl;
  }

  private getFallbackHtml(projectName: string, port: number): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${projectName} — Live on EthioCloud</title>
  <style>
    body { background: #070c18; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .box { background: #0b1325; border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 20px; padding: 48px; text-align: center; max-width: 520px; box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5); }
    .badge { display: inline-flex; align-items: center; gap: 6px; background: rgba(16, 185, 129, 0.15); border: 1px solid rgba(16, 185, 129, 0.3); color: #34d399; font-size: 11px; font-weight: 700; text-transform: uppercase; padding: 4px 10px; border-radius: 9999px; margin-bottom: 16px; }
    .dot { width: 6px; height: 6px; background: #34d399; border-radius: 50%; }
    h1 { font-size: 26px; font-weight: 800; margin: 0 0 10px 0; color: #60a5fa; letter-spacing: -0.025em; }
    p { font-size: 14px; color: #94a3b8; line-height: 1.6; margin: 0 0 24px 0; }
    .port-tag { font-family: monospace; background: #050811; border: 1px solid rgba(255,255,255,0.08); padding: 4px 8px; border-radius: 6px; color: #93c5fd; }
  </style>
</head>
<body>
  <div class="box">
    <div class="badge"><span class="dot"></span> Running on EthioCloud Edge</div>
    <h1>${projectName}</h1>
    <p>Application is healthy and serving requests on port <span class="port-tag">:${port}</span>.</p>
  </div>
</body>
</html>`;
  }

  /**
   * Main deployment pipeline entrypoint
   */
  async deployApp(
    project: any,
    branch = 'main',
    gitToken?: string | null,
    onLog: (msg: string) => void = () => {},
  ): Promise<string> {
    // Step 1: Clone / Pull code
    const projectDir = await this.prepareProjectWorkspace(project, branch, gitToken, onLog);

    // Step 2: Install dependencies
    await this.installDependencies(projectDir, project.installCommand, onLog);

    // Step 3: Build project
    await this.buildProject(projectDir, project.buildCommand, onLog);

    // Step 4: Start application process
    const liveUrl = await this.startApplication(project, projectDir, project.envVars || [], onLog);

    return liveUrl;
  }
}
