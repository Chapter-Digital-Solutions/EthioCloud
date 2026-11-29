import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import { ProxyService } from '../domains/proxy.service';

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

const DOCKER_NETWORK = 'semay-apps';

@Injectable()
export class AppRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppRunnerService.name);
  private runningApps: Map<string, RunningContainer> = new Map();
  private nextPort = 4001;
  private buildsDir: string;

  constructor(private readonly proxy: ProxyService) {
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
    this.logger.log(`AppRunnerService initialized (Docker mode). Builds dir: ${this.buildsDir}`);
    try {
      await this.execCapture(`docker network inspect ${DOCKER_NETWORK}`, this.buildsDir);
    } catch {
      try {
        await this.execCapture(`docker network create ${DOCKER_NETWORK}`, this.buildsDir);
        this.logger.log(`Created isolated Docker network '${DOCKER_NETWORK}'.`);
      } catch (err: any) {
        this.logger.warn(`Could not ensure Docker network '${DOCKER_NETWORK}': ${err.message}`);
      }
    }
  }

  async onModuleDestroy() {
    for (const [id] of this.runningApps) {
      await this.stopApp(id);
    }
    this.runningApps.clear();
  }

  async stopApp(projectId: string, explicitContainerId?: string | null): Promise<void> {
    const tracked = this.runningApps.get(projectId);
    const containerId = explicitContainerId || tracked?.containerId;

    if (containerId) {
      try {
        await this.execCapture(`docker rm -f ${containerId}`, this.buildsDir);
      } catch (err: any) {
        this.logger.warn(`Failed to remove container ${containerId}: ${err.message}`);
      }
    }
    this.runningApps.delete(projectId);
  }

  private execCapture(command: string, cwd: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, { cwd, shell: true, stdio: 'pipe' });
      let out = '';
      let errOut = '';
      child.stdout?.on('data', (d) => (out += d.toString()));
      child.stderr?.on('data', (d) => (errOut += d.toString()));
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve(out.trim());
        else reject(new Error(errOut.trim() || `Command '${command}' exited with code ${code}`));
      });
    });
  }

  private execCommand(
    command: string,
    cwd: string,
    onLog: (msg: string) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, { cwd, shell: true, stdio: 'pipe' });
      child.stdout?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(text);
      });
      child.stderr?.on('data', (d) => {
        const text = d.toString().trim();
        if (text) onLog(text);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Command '${command}' exited with code ${code}`));
      });
    });
  }

  private async checkPortHealthy(port: number, healthCheckPath = '/'): Promise<boolean> {
    const cleanPath = healthCheckPath.startsWith('/') ? healthCheckPath : `/${healthCheckPath}`;
    return new Promise((resolve) => {
      const req = http.get(`http://localhost:${port}${cleanPath}`, (res) => {
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(1500, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  async prepareProjectWorkspace(
    project: any,
    branch = 'main',
    gitToken?: string | null,
    onLog: (msg: string) => void = () => {},
  ): Promise<string> {
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9_-]/g, '_');
    const projectDir = path.resolve(this.buildsDir, safeName);

    if (!project.repositoryUrl) {
      onLog('[INFO] No remote Git repository specified. Using local workspace...');
      if (!fs.existsSync(projectDir)) fs.mkdirSync(projectDir, { recursive: true });
      return projectDir;
    }

    let cloneUrl = project.repositoryUrl;
    if (gitToken && cloneUrl.includes('github.com')) {
      cloneUrl = cloneUrl.replace('https://', `https://${gitToken}@`);
    }

    if (!fs.existsSync(projectDir)) {
      onLog(`[GIT] Cloning repository '${project.repositoryUrl}' (branch: ${branch})...`);
      try {
        await this.execCommand(
          `git clone --depth 1 -b ${branch} "${cloneUrl}" "${projectDir}"`,
          this.buildsDir,
          onLog,
        );
      } catch {
        onLog(`[WARN] Branch '${branch}' clone failed, cloning default branch...`);
        await this.execCommand(`git clone --depth 1 "${cloneUrl}" "${projectDir}"`, this.buildsDir, onLog);
      }
    } else {
      onLog(`[GIT] Syncing latest commits on '${branch}'...`);
      try {
        await this.execCommand(`git -C "${projectDir}" fetch --depth 1 origin ${branch}`, projectDir, onLog);
        await this.execCommand(`git -C "${projectDir}" reset --hard origin/${branch}`, projectDir, onLog);
      } catch (err: any) {
        onLog(`[WARN] Git sync failed (${err.message}). Re-cloning workspace...`);
        fs.rmSync(projectDir, { recursive: true, force: true });
        await this.execCommand(`git clone --depth 1 "${cloneUrl}" "${projectDir}"`, this.buildsDir, onLog);
      }
    }

    return projectDir;
  }

  private detectStaticOutputDir(project: any, projectDir: string): string | null {
    const candidates = [
      project.outputDirectory ? path.resolve(projectDir, project.outputDirectory) : null,
      path.resolve(projectDir, 'dist'),
      path.resolve(projectDir, 'build'),
      path.resolve(projectDir, 'out'),
      path.resolve(projectDir, 'public'),
      projectDir,
    ].filter(Boolean) as string[];

    for (const dir of candidates) {
      if (fs.existsSync(dir) && fs.existsSync(path.resolve(dir, 'index.html'))) {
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
            if (fs.existsSync(path.resolve(subPath, 'index.html'))) return subPath;
            const browserPath = path.resolve(subPath, 'browser');
            if (fs.existsSync(path.resolve(browserPath, 'index.html'))) return browserPath;
          }
        }
      } catch {}
    }

    return null;
  }

  private generateDockerfile(project: any, projectDir: string, containerPort: number): string {
    const pkgPath = path.resolve(projectDir, 'package.json');
    const isPython =
      project.runtimeVersion?.includes('python') ||
      ['python', 'django', 'fastapi'].includes((project.framework || '').toLowerCase()) ||
      fs.existsSync(path.resolve(projectDir, 'requirements.txt')) ||
      fs.existsSync(path.resolve(projectDir, 'main.py')) ||
      fs.existsSync(path.resolve(projectDir, 'app.py')) ||
      fs.existsSync(path.resolve(projectDir, 'manage.py'));

    if (isPython) {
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
        fs.readFileSync(path.resolve(projectDir, 'main.py'), 'utf8').includes('FastAPI')
      ) {
        pythonStartCmd = `uvicorn main:app --host 0.0.0.0 --port ${containerPort}`;
      }

      const pythonImage = project.runtimeVersion?.includes('python')
        ? (project.runtimeVersion.includes('-slim') ? project.runtimeVersion : `${project.runtimeVersion}-slim`)
        : 'python:3.11-slim';

      return [
        `FROM ${pythonImage}`,
        'WORKDIR /app',
        'COPY . .',
        'RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi',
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

    const installCmd = project.installCommand || 'npm install --production=false';
    const buildCmd = project.buildCommand || 'if grep -q \'"build"\' package.json; then npm run build; fi';
    const nodeImage = project.runtimeVersion?.includes('node')
      ? (project.runtimeVersion.includes('-alpine') ? project.runtimeVersion : `${project.runtimeVersion}-alpine`)
      : 'node:20-alpine';

    return [
      `FROM ${nodeImage}`,
      'WORKDIR /app',
      'COPY package*.json ./',
      `RUN ${installCmd}`,
      'COPY . .',
      `RUN ${buildCmd}`,
      `ENV NODE_ENV=production`,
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
    },
  ): Promise<DeployResult> {
    const workDir = await this.prepareProjectWorkspace(project, branch, gitToken, onLog);
    const projectDir = project.rootDirectory
      ? path.resolve(workDir, project.rootDirectory)
      : workDir;

    const isPreview = options?.environment === 'PREVIEW';
    const previewTag = options?.prNumber ? `pr-${options.prNumber}` : branch.replace(/[^a-z0-9-]/gi, '-');
    const oldContainerId = project.containerId;
    const hostPort = this.nextPort++;
    const safeSlug = project.name.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const containerName = isPreview
      ? `semay-${safeSlug}-preview-${previewTag}-${Date.now().toString().slice(-4)}`
      : `semay-${safeSlug}-${Date.now().toString().slice(-5)}`;
    const imageName = `semay/${safeSlug}:${isPreview ? `preview-${previewTag}` : 'latest'}`;
    const cpuLimit = project.cpuLimit || 0.5;
    const memoryMb = project.memoryLimitMb || 512;

    // Write temporary .env.semay for container injection
    const envFilePath = path.resolve(projectDir, '.env.semay');
    const envLines = (project.envVars || []).map(
      (v: { key: string; value: string }) => `${v.key}=${v.value}`,
    );

    const hasUserDockerfile = fs.existsSync(path.resolve(projectDir, 'Dockerfile'));
    const isWorker = project.appType === 'WORKER' || project.appType === 'CRON_JOB';
    const isStaticFrontend = project.appType === 'FRONTEND_STATIC' && !hasUserDockerfile;
    const restartPolicy = project.restartPolicy || 'unless-stopped';
    const healthCheckPath = project.healthCheckPath || '/';

    let containerPort = project.port ? Number(project.port) : 3000;
    let containerId = '';

    if (isStaticFrontend) {
      onLog('[DOCKER] Building static frontend inside isolated Node 20 container...');
      const pkgPath = path.resolve(projectDir, 'package.json');
      if (fs.existsSync(pkgPath)) {
        const installCmd = project.installCommand || 'npm install --production=false';
        const buildCmd = project.buildCommand || 'npm run build';
        try {
          await this.execCommand(
            `docker run --rm -v "${projectDir}:/app" -w /app node:20-alpine sh -c "${installCmd} && ${buildCmd}"`,
            projectDir,
            onLog,
          );
        } catch (dockerBuildErr: any) {
          onLog(`[WARN] Docker isolated build failed (${dockerBuildErr.message}). Retrying build locally...`);
          await this.execCommand(installCmd, projectDir, onLog);
          await this.execCommand(buildCmd, projectDir, onLog);
        }
      }

      const staticDir = this.detectStaticOutputDir(project, projectDir);
      if (!staticDir) {
        throw new Error('Static output directory (dist/build/out/index.html) not found after build.');
      }

      const nginxConf = path.resolve(projectDir, '.nginx.semay.conf');
      fs.writeFileSync(
        nginxConf,
        `server {\n  listen 80;\n  root /usr/share/nginx/html;\n  index index.html;\n  location / {\n    try_files $uri $uri/ /index.html;\n  }\n}\n`,
      );

      containerPort = 80;
      onLog(`[DOCKER] Starting isolated Nginx container on port ${hostPort} (${cpuLimit} vCPU / ${memoryMb}MB)...`);
      containerId = await this.execCapture(
        `docker run -d --name ${containerName} --network ${DOCKER_NETWORK} --memory=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} -p ${hostPort}:80 -v "${staticDir}:/usr/share/nginx/html:ro" -v "${nginxConf}:/etc/nginx/conf.d/default.conf:ro" nginx:alpine`,
        projectDir,
      );
    } else {
      let dockerfileFlag = '';
      if (!hasUserDockerfile) {
        const semayDockerfile = path.resolve(projectDir, 'Dockerfile.semay');
        fs.writeFileSync(semayDockerfile, this.generateDockerfile(project, projectDir, containerPort));
        dockerfileFlag = `-f "${semayDockerfile}"`;
        onLog('[DOCKER] Generated Dockerfile.semay for isolated container build.');
      } else {
        onLog('[DOCKER] Detected user Dockerfile. Building image...');
      }

      await this.execCommand(
        `docker build ${dockerfileFlag} -t ${imageName} "${projectDir}"`,
        projectDir,
        onLog,
      );

      envLines.push(`PORT=${containerPort}`);
      envLines.push(`NODE_ENV=production`);
      fs.writeFileSync(envFilePath, envLines.join('\n'));

      if (isWorker) {
        onLog(`[DOCKER] Starting background worker container ${containerName} (${cpuLimit} vCPU / ${memoryMb}MB)...`);
        containerId = await this.execCapture(
          `docker run -d --name ${containerName} --network ${DOCKER_NETWORK} --memory=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} --env-file "${envFilePath}" ${imageName}`,
          projectDir,
        );
      } else {
        onLog(`[DOCKER] Starting container ${containerName} on port ${hostPort}:${containerPort} (${cpuLimit} vCPU / ${memoryMb}MB)...`);
        containerId = await this.execCapture(
          `docker run -d --name ${containerName} --network ${DOCKER_NETWORK} --memory=${memoryMb}m --cpus=${cpuLimit} --restart ${restartPolicy} -p ${hostPort}:${containerPort} --env-file "${envFilePath}" ${imageName}`,
          projectDir,
        );
      }
    }

    // Clean up temporary env file
    if (fs.existsSync(envFilePath)) {
      try {
        fs.unlinkSync(envFilePath);
      } catch {}
    }

    let publicUrl = '';

    if (isWorker) {
      publicUrl = 'worker://internal';
      onLog(`[WORKER] Background worker container ${containerId.slice(0, 12)} running with restart policy '${restartPolicy}'.`);
    } else {
      onLog(`[HEALTH] Probing http://localhost:${hostPort}${healthCheckPath}...`);
      let healthy = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if (await this.checkPortHealthy(hostPort, healthCheckPath)) {
          healthy = true;
          break;
        }
      }

      if (healthy) {
        onLog(`[HEALTH] Health check passed (HTTP 200 OK on port ${hostPort}${healthCheckPath}).`);
      } else {
        onLog(`[HEALTH] Container ${containerId.slice(0, 12)} running on port ${hostPort} (awaiting readiness on ${healthCheckPath}).`);
      }

      // Zero-downtime proxy swap: register subdomain in Caddy, then remove old container (if production)
      const subdomainHost = isPreview
        ? this.proxy.getPreviewSubdomainHost(project.name, previewTag)
        : this.proxy.getSubdomainHost(project.name);
      const routed = await this.proxy.registerRoute(subdomainHost, hostPort);
      publicUrl = routed
        ? (isPreview
            ? this.proxy.getPreviewPublicUrl(project.name, previewTag, hostPort)
            : this.proxy.getPublicUrl(project.name, hostPort))
        : `http://localhost:${hostPort}`;

      if (routed) {
        onLog(`[PROXY] Live ${isPreview ? 'preview' : 'production'} subdomain routed: ${publicUrl} -> localhost:${hostPort}`);
      }
    }

    if (!isPreview && oldContainerId && oldContainerId !== containerId) {
      onLog(`[CLEANUP] Swapped production traffic; removing previous container ${oldContainerId.slice(0, 12)}...`);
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
}
