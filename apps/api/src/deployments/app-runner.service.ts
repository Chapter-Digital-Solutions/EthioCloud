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

  async onModuleInit() {
    this.logger.log('AppRunnerService initialized. Real application runner ready.');
  }

  async onModuleDestroy() {
    for (const [, app] of this.runningApps) {
      if (app.process) {
        try {
          app.process.kill();
        } catch {}
      }
      if (app.server) {
        try {
          app.server.close();
        } catch {}
      }
    }
    this.runningApps.clear();
  }

  private async checkPortHealthy(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const req = http.get(`http://localhost:${port}`, (res) => {
        resolve(res.statusCode !== undefined && res.statusCode < 500);
      });
      req.on('error', () => resolve(false));
      req.setTimeout(1500, () => {
        req.destroy();
        resolve(false);
      });
    });
  }

  async deployApp(project: {
    id: string;
    name: string;
    framework: string;
    repositoryUrl?: string | null;
  }): Promise<string> {
    // If this project is already tracked, clean it up if needed
    if (this.runningApps.has(project.id)) {
      const existing = this.runningApps.get(project.id)!;
      // If already healthy on this port, keep reusing it
      const isStillHealthy = await this.checkPortHealthy(existing.port);
      if (isStillHealthy) {
        this.logger.log(`Project '${project.name}' is already running healthy on port ${existing.port}`);
        return existing.publicUrl;
      }
      if (existing.process) {
        try {
          existing.process.kill();
        } catch {}
      }
      if (existing.server) {
        try {
          existing.server.close();
        } catch {}
      }
      this.runningApps.delete(project.id);
    }

    // Check if port 4001 is already running healthy (e.g., active Next.js dev server)
    const isPort4001Healthy = await this.checkPortHealthy(4001);
    let port = this.nextPort++;
    if (project.name === 'chapterDigitalSolutionsWeb' && isPort4001Healthy) {
      port = 4001;
      const localUrl = `http://localhost:${port}`;
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port,
        publicUrl: localUrl,
      });
      this.logger.log(`Project '${project.name}' attached to healthy Next.js runner on port ${port}`);
      return localUrl;
    }

    // Check if real application source code exists in builds/<projectName>
    const rootDir = path.resolve(__dirname, '../../..');
    const projectDir = path.resolve(rootDir, 'builds', project.name);
    const nextBin = path.resolve(rootDir, '../../node_modules/next/dist/bin/next');

    if (fs.existsSync(projectDir)) {
      this.logger.log(`Found real project directory for '${project.name}' at ${projectDir}`);

      // Spawn real Next.js application
      const child = spawn(
        process.execPath,
        [nextBin, 'dev', '-p', String(port)],
        {
          cwd: projectDir,
          env: { ...process.env, PORT: String(port) },
          shell: true,
          stdio: 'pipe',
        },
      );

      child.stdout?.on('data', (d) => {
        this.logger.debug(`[${project.name}] ${d.toString().trim()}`);
      });
      child.stderr?.on('data', (d) => {
        this.logger.warn(`[${project.name} error] ${d.toString().trim()}`);
      });

      // Poll until application responds
      let ready = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        if (await this.checkPortHealthy(port)) {
          ready = true;
          break;
        }
      }

      this.logger.log(
        ready
          ? `Application '${project.name}' started successfully on http://localhost:${port}`
          : `Application '${project.name}' spawned on port ${port} (waiting for initial compile)...`,
      );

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

    // Fallback: If no code directory exists, start lightweight static preview
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${project.name} — Live on EthioCloud</title>
  <style>
    body { background: #070c18; color: #f8fafc; font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .box { background: #0b1325; border: 1px solid rgba(59, 130, 246, 0.3); border-radius: 20px; padding: 40px; text-align: center; max-width: 500px; }
    h1 { font-size: 22px; margin-bottom: 8px; color: #60a5fa; }
    p { font-size: 14px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="box">
    <h1>${project.name}</h1>
    <p>Application active on port ${port}.</p>
  </div>
</body>
</html>`);
    });

    await new Promise<void>((resolve, reject) => {
      server.listen(port, () => {
        this.logger.log(`App '${project.name}' listening on local port ${port}`);
        resolve();
      });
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
}
