import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as http from 'http';
import * as net from 'net';
import * as path from 'path';
import * as fs from 'fs';
import { spawn } from 'child_process';
import { ProxyService } from '../domains/proxy.service';
import { PrismaService } from '../common/prisma/prisma.service';
import { redactSecrets } from '../common/util/redact.util';
import { ArchiveService } from './archive.service';
import { DeploymentProtectionService } from './deployment-protection.service';
import {
  assertRepositoryHostResolvesPublic,
  clampContainerPort,
  clampCpuLimit,
  clampMemoryMb,
  isPlatformImageReference,
  isValidContainerId,
  normalizeHealthPath,
  validateBranchName,
  validateContainerId,
  validateEnvVars,
  validateRepositoryUrl,
  validateSingleLineCommand,
  validateUserImageReference,
} from './deploy-input.validation';
import {
  detectRuntimeKind,
  generateRuntimeDockerfile,
  SemayRuntimeKind,
  validateWorkspaceForRuntime,
} from './runtime-builder';

interface RunningContainer {
  projectId: string;
  projectName: string;
  port: number;
  ports: number[];
  containerId: string;
  containerIds: string[];
  imageName: string;
  publicUrl: string;
}

export interface DeployResult {
  url: string;
  containerId: string;
  containerIds: string[];
  imageName: string;
  ports: number[];
}

const BUILD_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
const MAX_WORKSPACE_BYTES = 500 * 1024 * 1024; // 500 MB
const MAX_CAPTURE_BYTES = 5 * 1024 * 1024;
const MAX_LOG_LINE_CHARS = 8192;
const PIDS_LIMIT = 128;
/** Env vars safe to expose to a static-site build (they end up in the bundle). */
const PUBLIC_BUILD_ENV_PREFIXES = [
  'NEXT_PUBLIC_',
  'VITE_',
  'PUBLIC_',
  'REACT_APP_',
];
const BLOCKED_MOUNT_PATHS = [
  '/',
  '/etc',
  '/usr',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/proc',
  '/sys',
  '/dev',
  '/boot',
  '/root',
  '/var/run',
  '/run',
];

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Runs tenant builds and containers. Security invariants:
 * - every child process is spawned argv-only (never a shell string), so
 *   branch names, repo URLs, container ids and image names cannot inject;
 * - tenant containers get CPU/memory/pids caps, cap-drop=ALL,
 *   no-new-privileges, log rotation, a per-project bridge network, and a
 *   published port bound to the project-network gateway (or
 *   TENANT_PORT_BIND_ADDRESS) instead of every host interface;
 * - builds run on a separate per-project build network with CPU/memory
 *   caps, so build steps cannot reach other tenants or runtime databases.
 */
@Injectable()
export class AppRunnerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppRunnerService.name);
  private runningApps: Map<string, RunningContainer> = new Map();
  private reservedPorts = new Set<number>();
  private nextPort = 4001;
  private buildsDir: string;
  private dataDir: string;

  private readonly archive: ArchiveService;
  private readonly protection: DeploymentProtectionService | null;

  constructor(
    private readonly proxy: ProxyService,
    @Optional() archiveService?: ArchiveService,
    @Optional() private readonly prisma?: PrismaService,
  ) {
    this.archive = archiveService || new ArchiveService();
    this.protection = prisma ? new DeploymentProtectionService(prisma) : null;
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

    // In production the API runs in a container while the Docker daemon is
    // on the host: bind-mount sources (static builds, tenant volumes) are
    // interpreted by the daemon on the host, so the API container and the
    // host must see these directories at the SAME absolute path. Operators
    // set SEMAY_BUILDS_DIR / SEMAY_DATA_DIR and bind-mount those paths
    // identically (see docker-compose.prod.yml).
    this.buildsDir = process.env.SEMAY_BUILDS_DIR
      ? path.resolve(process.env.SEMAY_BUILDS_DIR)
      : path.resolve(rootDir, 'builds');
    this.dataDir = process.env.SEMAY_DATA_DIR
      ? path.resolve(process.env.SEMAY_DATA_DIR)
      : path.resolve(rootDir, 'data');
    if (!fs.existsSync(this.buildsDir)) {
      fs.mkdirSync(this.buildsDir, { recursive: true });
    }
  }

  getProjectNetworkName(projectId: string): string {
    const clean = String(projectId)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    return `semay-net-${clean}`;
  }

  getBuildNetworkName(projectId: string): string {
    const clean = String(projectId)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '');
    return `semay-build-net-${clean}`;
  }

  private async ensureNetwork(netName: string): Promise<string> {
    try {
      await this.execCapture(
        ['docker', 'network', 'inspect', netName],
        this.buildsDir,
      );
    } catch {
      await this.execCapture(
        [
          'docker',
          'network',
          'create',
          '--driver',
          'bridge',
          '--label',
          'semay.managed=true',
          netName,
        ],
        this.buildsDir,
      );
      this.logger.log(`Created isolated Docker network '${netName}'.`);
    }
    return netName;
  }

  async ensureProjectNetwork(projectId: string): Promise<string> {
    return this.ensureNetwork(this.getProjectNetworkName(projectId));
  }

  async ensureBuildNetwork(projectId: string): Promise<string> {
    return this.ensureNetwork(this.getBuildNetworkName(projectId));
  }

  async removeProjectNetwork(projectId: string): Promise<void> {
    for (const netName of [
      this.getProjectNetworkName(projectId),
      this.getBuildNetworkName(projectId),
    ]) {
      try {
        await this.execCapture(
          ['docker', 'network', 'rm', netName],
          this.buildsDir,
        );
        this.logger.log(`Removed project Docker network '${netName}'.`);
      } catch {
        // ignore if already removed or still in use
      }
    }
  }

  /** Host IP of the project bridge gateway; tenant ports bind here. */
  private async getNetworkGateway(netName: string): Promise<string | null> {
    try {
      const out = await this.execCapture(
        [
          'docker',
          'network',
          'inspect',
          '--format',
          '{{(index .IPAM.Config 0).Gateway}}',
          netName,
        ],
        this.buildsDir,
      );
      const gateway = out.trim();
      return net.isIP(gateway) ? gateway : null;
    } catch {
      return null;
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
    explicitContainerIds?: string[] | null,
  ): Promise<void> {
    const tracked = this.runningApps.get(projectId);
    const hasExplicitIds =
      Boolean(explicitContainerId && explicitContainerId.trim()) ||
      (Array.isArray(explicitContainerIds) && explicitContainerIds.length > 0);
    const idsToStop = Array.from(
      new Set(
        (hasExplicitIds
          ? [explicitContainerId, ...(explicitContainerIds || [])]
          : [tracked?.containerId, ...(tracked?.containerIds || [])]
        ).filter((id): id is string => Boolean(id && id.trim())),
      ),
    );

    for (const containerId of idsToStop) {
      await this.stopContainer(containerId);
    }

    if (
      !hasExplicitIds ||
      (tracked?.containerId && idsToStop.includes(tracked.containerId))
    ) {
      this.runningApps.delete(projectId);
    }
  }

  async stopContainer(containerId?: string | null): Promise<void> {
    if (!containerId) return;
    if (!isValidContainerId(containerId)) {
      this.logger.warn(
        `Refusing to stop container with invalid identifier '${String(containerId).slice(0, 40)}'.`,
      );
      return;
    }
    try {
      await this.execCapture(
        ['docker', 'rm', '-f', validateContainerId(containerId)],
        this.buildsDir,
      );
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
      // The deployment-protection auth route is separate from the app
      // route and is not pruned by the route reconciler; remove it too so
      // a future project reusing this host is not gated by a stale hash.
      await this.protection?.removeForHost(host).catch(() => false);
    }
  }

  /**
   * After registering an app route, (re)apply the deployment-protection
   * Basic-Auth route for that host. registerRoute replaces the app route
   * but never touches the separate auth route; this keeps enable/disable
   * and password rotation effective on every deploy. A sync failure is
   * logged into the deploy log — a protected URL that is actually open
   * must never be silent.
   */
  private async syncProtectionRoute(
    project: { id: string },
    host: string,
    kind: 'PREVIEW' | 'PRODUCTION',
    onLog?: (msg: string) => void,
  ): Promise<void> {
    if (!this.protection || !project?.id) return;
    const ok = await this.protection
      .syncForDeploy(project.id, host, kind)
      .catch(() => false);
    if (!ok) {
      const msg = `[WARN] Deployment protection could not be synced in Caddy for ${host}. If protection is enabled for this project, this URL may be reachable without a password until the next successful sync.`;
      this.logger.error(msg);
      onLog?.(msg);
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

  /** argv-only capture; output capped so a chatty child cannot OOM the API. */
  private execCapture(
    args: string[],
    cwd: string,
    env?: NodeJS.ProcessEnv,
    timeoutMs = 120_000,
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(args[0], args.slice(1), {
        cwd,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: env ?? process.env,
      });
      let out = '';
      let errOut = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(
          new Error(`Command '${args[0]}' timed out after ${timeoutMs}ms`),
        );
      }, timeoutMs);
      timer.unref?.();
      child.stdout?.on('data', (d) => {
        if (out.length < MAX_CAPTURE_BYTES) out += d.toString();
      });
      child.stderr?.on('data', (d) => {
        if (errOut.length < MAX_CAPTURE_BYTES) errOut += d.toString();
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve(redactSecrets(out.trim()));
        else
          reject(
            new Error(
              redactSecrets(
                errOut.trim() ||
                  `Command '${args.join(' ')}' exited with code ${code}`,
              ),
            ),
          );
      });
    });
  }

  /** argv-only streaming execution; abort kills the whole process tree. */
  private execCommand(
    args: string[],
    cwd: string,
    onLog: (msg: string) => void,
    signal?: AbortSignal,
    env?: NodeJS.ProcessEnv,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        return reject(
          new Error('Build aborted due to timeout or cancellation.'),
        );
      }
      const child = spawn(args[0], args.slice(1), {
        cwd,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: env ?? process.env,
        detached: process.platform !== 'win32',
      });
      let settled = false;
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        fn();
      };
      const onAbort = () => {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
              stdio: 'ignore',
            });
          } else if (child.pid) {
            process.kill(-child.pid, 'SIGKILL');
          }
        } catch {
          try {
            child.kill('SIGKILL');
          } catch {}
        }
        settle(() =>
          reject(
            new Error(
              'Build exceeded the time limit or was cancelled and was terminated.',
            ),
          ),
        );
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const emit = (d: Buffer) => {
        for (const line of d.toString().split(/\r?\n/)) {
          const text = line.trim();
          if (text) {
            onLog(redactSecrets(text.slice(0, MAX_LOG_LINE_CHARS)));
          }
        }
      };
      child.stdout?.on('data', emit);
      child.stderr?.on('data', emit);
      child.on('error', (err) => settle(() => reject(err)));
      child.on('close', (code) => {
        settle(() => {
          if (code === 0) resolve();
          else
            reject(
              new Error(
                redactSecrets(
                  `Command '${args[0]} ${args[1] || ''}' exited with code ${code}`,
                ),
              ),
            );
        });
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

  /** Fail the deploy early, with a clear message, instead of filling the disk. */
  private assertDiskSpace(dir: string): void {
    const minFreeMb = Number(process.env.SEMAY_MIN_FREE_DISK_MB || 1024);
    if (!Number.isFinite(minFreeMb) || minFreeMb <= 0) return;
    try {
      const stats = (fs as any).statfsSync?.(dir);
      if (!stats) return;
      const freeMb = (stats.bavail * stats.bsize) / (1024 * 1024);
      if (freeMb < minFreeMb) {
        throw new Error(
          `Platform disk is nearly full (${Math.floor(freeMb)} MB free, ${minFreeMb} MB required). Deployment refused; contact the operator.`,
        );
      }
    } catch (err: any) {
      if (/nearly full/.test(err?.message || '')) throw err;
      // statfs unsupported on this platform: do not block deploys.
    }
  }

  /**
   * A Git repository (unlike an uploaded archive, which rejects symlinks)
   * can contain symlinks pointing anywhere on the host. Docker COPY follows
   * symlinks in the build context, so `link -> /etc` plus `COPY . .` would
   * bake host files into the tenant image. Reject escaping symlinks.
   */
  private assertNoEscapingSymlinks(workDir: string): void {
    const root = fs.realpathSync(workDir);
    let visited = 0;
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git') continue;
        if (++visited > 100_000) {
          throw new Error('Repository contains too many files (limit 100000).');
        }
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          let target: string;
          try {
            target = fs.realpathSync(full);
          } catch {
            throw new Error(
              `Repository contains a broken symlink '${path.relative(root, full)}'. Remove it and redeploy.`,
            );
          }
          if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
            throw new Error(
              `Repository contains a symlink '${path.relative(root, full)}' pointing outside the repository. Symlinks to host paths are not allowed.`,
            );
          }
        } else if (entry.isDirectory()) {
          walk(full);
        }
      }
    };
    walk(root);
  }

  private async getUsedDockerHostPorts(): Promise<Set<number>> {
    const used = new Set<number>();
    try {
      const out = await this.execCapture(
        ['docker', 'ps', '-a', '--format', '{{.Ports}}'],
        this.buildsDir,
      );
      const matches = out.matchAll(/:(\d+)->/g);
      for (const m of matches) {
        const p = Number(m[1]);
        if (Number.isFinite(p) && p > 0) used.add(p);
      }
    } catch {
      // docker daemon unreachable: bind probing below still applies
    }
    return used;
  }

  private async findFreePort(startPort: number): Promise<number> {
    const usedDockerPorts = await this.getUsedDockerHostPorts();
    const canBind = (port: number, host: string) =>
      new Promise<boolean>((resolve) => {
        const srv = net.createServer();
        srv.once('error', () => resolve(false));
        srv.once('listening', () => {
          srv.close(() => resolve(true));
        });
        srv.listen(port, host);
      });

    const isPortFree = async (port: number) => {
      if (usedDockerPorts.has(port) || this.reservedPorts.has(port))
        return false;
      return canBind(port, '0.0.0.0');
    };

    let port = Math.max(4001, startPort);
    const ceiling = port + 2000;
    while (port <= ceiling && !(await isPortFree(port))) {
      port += 1;
    }
    if (port > ceiling) {
      throw new Error(
        'No free host port available for this deployment. The host port range is exhausted; contact the operator.',
      );
    }
    // Reserve synchronously so concurrent deploys cannot pick the same port.
    this.reservedPorts.add(port);
    this.nextPort = port + 1;
    return port;
  }

  private normalizeHealthPath(rawPath?: string | null): string {
    return normalizeHealthPath(rawPath);
  }

  private safeRestartPolicy(rawPolicy?: string | null): string {
    const p = (rawPolicy || '').trim().toLowerCase();
    // Cap crash loops: on-failure without a retry limit restarts forever.
    if (p === 'on-failure') return 'on-failure:5';
    if (p === 'unless-stopped' || p === 'always' || p === 'no') return p;
    return 'unless-stopped';
  }

  private checkPortHealthy(
    port: number,
    healthPath = '/',
    hosts: string[] = ['127.0.0.1'],
  ): Promise<boolean> {
    const normalizedPath = this.normalizeHealthPath(healthPath);
    const probe = (host: string) =>
      new Promise<boolean>((resolve) => {
        const req = http.get(
          { host, port, path: normalizedPath, timeout: 1200 },
          (res) => {
            res.resume();
            resolve(res.statusCode !== undefined && res.statusCode < 500);
          },
        );
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
          req.destroy();
          resolve(false);
        });
      });
    return (async () => {
      for (const host of hosts) {
        if (await probe(host)) return true;
      }
      return false;
    })();
  }

  private async verifyContainerHealthy(
    containerId: string,
    hostPort: number,
    healthPath: string,
    appType: string | undefined,
    onLog: (msg: string) => void,
    probeHosts: string[] = ['127.0.0.1'],
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (appType === 'WORKER' || appType === 'CRON_JOB') {
      onLog(
        `[HEALTH] Checking background ${appType} container process status...`,
      );
      for (let i = 0; i < 3; i++) {
        if (signal?.aborted) return false;
        await new Promise((r) => setTimeout(r, 1000));
        try {
          const state = (
            await this.execCapture(
              ['docker', 'inspect', '-f', '{{.State.Running}}', containerId],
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

    onLog(`[HEALTH] Probing port ${hostPort}${healthPath}...`);
    for (let i = 0; i < 20; i++) {
      if (signal?.aborted) return false;
      await new Promise((r) => setTimeout(r, 1000));
      if (await this.checkPortHealthy(hostPort, healthPath, probeHosts)) {
        return true;
      }
    }
    return false;
  }

  async removeProjectProxyRoute(projectName: string): Promise<void> {
    const host = this.proxy.getSubdomainHost(projectName);
    await this.proxy.removeRoute(host).catch(() => {});
    // Firewall routes are keyed by project name; leaving them would make
    // a future project reusing this name inherit the old IP blocks.
    await this.proxy.removeProjectFirewall?.(projectName)?.catch?.(() => false);
    await this.protection?.removeForHost(host).catch(() => false);
  }

  async inspectReplicaRuntime(containerId: string): Promise<{
    containerId: string;
    running: boolean;
    port: number | null;
  }> {
    let running = false;
    if (isValidContainerId(containerId)) {
      try {
        const state = await this.execCapture(
          ['docker', 'inspect', '--format', '{{.State.Running}}', containerId],
          this.buildsDir,
        );
        running = state.trim().toLowerCase() === 'true';
      } catch {
        running = false;
      }
    }
    const port = running ? await this.getContainerHostPort(containerId) : null;
    return { containerId, running, port };
  }

  async renameProjectProxyRoute(
    projectId: string,
    oldName: string,
    newName: string,
    containerIdOrIds?: string | string[] | null,
    healthCheckPath?: string | null,
  ): Promise<boolean> {
    const oldHost = this.proxy.getSubdomainHost(oldName);
    const newHost = this.proxy.getSubdomainHost(newName);
    await this.proxy.removeRoute(oldHost).catch(() => {});
    // Old-name firewall routes must not outlive the rename (name reuse
    // would inherit them). The renamed project's rules re-sync on the
    // next firewall save or API boot (syncAllRoutes re-applies all).
    await this.proxy.removeProjectFirewall?.(oldName)?.catch?.(() => false);

    let hostPorts = [...(this.runningApps.get(projectId)?.ports || [])].filter(
      (p) => p > 0,
    );
    if (hostPorts.length === 0 && containerIdOrIds) {
      const ids = Array.isArray(containerIdOrIds)
        ? containerIdOrIds
        : [containerIdOrIds];
      const resolved = await Promise.all(
        ids.filter(Boolean).map((cid) => this.getContainerHostPort(cid)),
      );
      hostPorts = Array.from(
        new Set(resolved.filter((p): p is number => p !== null && p > 0)),
      );
    }
    if (hostPorts.length === 0) return false;

    const routed = await this.proxy.registerRoute(
      newHost,
      hostPorts.length === 1 && !healthCheckPath ? hostPorts[0] : hostPorts,
      healthCheckPath ? { healthCheckPath } : undefined,
    );
    await this.protection?.removeForHost(oldHost).catch(() => false);
    if (routed) {
      await this.syncProtectionRoute({ id: projectId }, newHost, 'PRODUCTION');
    }
    const existing = this.runningApps.get(projectId);
    if (existing) {
      existing.projectName = newName;
      existing.ports = hostPorts;
      existing.port = hostPorts[0];
      existing.publicUrl = routed
        ? this.proxy.getPublicUrl(newName, hostPorts[0])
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
    archiveKeyOverride?: string | null,
    signal?: AbortSignal,
  ): Promise<string> {
    const safeBranch = validateBranchName(branch || 'main');
    const safeName = String(project.name || 'app')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_');
    const folderName = buildKey
      ? `${safeName}-${buildKey.replace(/[^a-z0-9_-]/gi, '')}`
      : safeName;
    const projectDir = path.resolve(this.buildsDir, folderName);
    if (!projectDir.startsWith(`${this.buildsDir}${path.sep}`)) {
      throw new Error('Invalid workspace path.');
    }
    this.assertDiskSpace(this.buildsDir);

    const effectiveArchiveKey =
      archiveKeyOverride ||
      (project.sourceType === 'ARCHIVE' ? project.archiveKey : null);

    if (effectiveArchiveKey) {
      // Archive keys are minted as "<projectId>/<uuid>.zip"; never let one
      // project deploy (and thereby read) another project's archive.
      const keyProject = String(effectiveArchiveKey).split('/')[0];
      if (
        project.id &&
        keyProject !== String(project.id).replace(/[^a-zA-Z0-9_-]/g, '')
      ) {
        throw new Error('Archive does not belong to this project.');
      }
      onLog(
        '[ARCHIVE] Extracting validated ZIP bundle into isolated workspace...',
      );
      if (fs.existsSync(projectDir)) {
        fs.rmSync(projectDir, { recursive: true, force: true });
      }
      this.archive.extractSavedArchive(effectiveArchiveKey, projectDir, onLog);
      return projectDir;
    }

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
    // `ps`/argv, `git remote -v`, and error messages persisted as build
    // logs. Git picks the credential up from its own config env instead.
    const cloneUrl = validateRepositoryUrl(project.repositoryUrl);
    await assertRepositoryHostResolvesPublic(cloneUrl);
    const gitEnv = this.gitAuthEnv(gitToken);
    const runGit = (args: string[], cwd: string) =>
      this.execCommand(['git', ...args], cwd, onLog, signal, gitEnv);
    const clone = async (withBranch: boolean) => {
      if (fs.existsSync(projectDir)) {
        fs.rmSync(projectDir, { recursive: true, force: true });
      }
      await runGit(
        [
          'clone',
          '--depth',
          '1',
          '--single-branch',
          '--no-tags',
          ...(withBranch ? ['-b', safeBranch] : []),
          '--',
          cloneUrl,
          projectDir,
        ],
        this.buildsDir,
      );
    };

    if (!fs.existsSync(path.join(projectDir, '.git'))) {
      onLog(`[GIT] Cloning repository (branch: ${safeBranch})...`);
      try {
        await clone(true);
      } catch (err) {
        if (signal?.aborted) throw err;
        onLog(
          `[WARN] Branch '${safeBranch}' clone failed, cloning default branch...`,
        );
        await clone(false);
      }
    } else {
      onLog(`[GIT] Syncing latest commits on '${safeBranch}'...`);
      try {
        await runGit(
          [
            '-C',
            projectDir,
            'fetch',
            '--depth',
            '1',
            '--no-tags',
            'origin',
            safeBranch,
          ],
          projectDir,
        );
        await runGit(
          ['-C', projectDir, 'reset', '--hard', `origin/${safeBranch}`],
          projectDir,
        );
        await runGit(['-C', projectDir, 'clean', '-fdx'], projectDir).catch(
          () => {},
        );
      } catch (err: any) {
        if (signal?.aborted) throw err;
        onLog(
          `[WARN] Git sync failed (${err.message}). Re-cloning workspace...`,
        );
        await clone(true).catch(() => clone(false));
      }
    }

    if (
      commitHash &&
      /^[0-9a-fA-F]{7,40}$/.test(commitHash.trim()) &&
      fs.existsSync(path.join(projectDir, '.git'))
    ) {
      const targetCommit = commitHash.trim().toLowerCase();
      onLog(`[GIT] Checking out pinned commit '${targetCommit}'...`);
      try {
        try {
          await runGit(
            ['-C', projectDir, 'fetch', '--depth', '1', 'origin', targetCommit],
            projectDir,
          );
        } catch {
          await runGit(
            ['-C', projectDir, 'fetch', '--unshallow'],
            projectDir,
          ).catch(() =>
            runGit(['-C', projectDir, 'fetch', 'origin'], projectDir),
          );
        }
        await runGit(
          ['-C', projectDir, 'checkout', '--force', targetCommit],
          projectDir,
        );
      } catch {
        onLog(
          `[WARN] Commit '${targetCommit}' is not in this repository. Building the head of '${safeBranch}' instead.`,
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

    const rawName = String(project.name || 'app');
    const htmlName = escapeHtml(rawName);
    const jsName = JSON.stringify(rawName);
    const fw = (project.framework || '').toLowerCase();
    if (project.appType === 'FRONTEND_STATIC' || fw === 'static') {
      fs.writeFileSync(
        path.resolve(projectDir, 'index.html'),
        `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${htmlName} · Semay</title></head>
<body style="font-family:system-ui;background:#070709;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0">
  <div style="text-align:center;border:1px solid #1e293b;padding:2rem 3rem;border-radius:8px">
    <p style="color:#10B981;font-family:monospace;font-size:12px">SEMAY STATIC EDGE</p>
    <h1>${htmlName}</h1>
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
        // Per-project random secret, overridable via env; never a shared
        // hardcoded key across tenants.
        `import os
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or ${JSON.stringify(crypto.randomBytes(32).toString('hex'))}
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
    return JsonResponse({"status": "ok", "service": ${jsName}, "framework": "django", "platform": "Semay"})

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
    return {"status": "ok", "service": ${jsName}, "platform": "Semay"}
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
            name: rawName.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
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
        `export const metadata = { title: ${JSON.stringify(`${rawName} · Semay`)} };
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
        <h1>{${jsName}}</h1>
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
          name: rawName.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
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
  res.end(JSON.stringify({ status: 'ok', service: ${jsName}, path: req.url }));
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
    const root = path.resolve(projectDir);
    const requested = project.outputDirectory
      ? path.resolve(root, String(project.outputDirectory))
      : null;
    const candidates = [
      // A user-supplied output directory must stay inside the workspace;
      // "../../etc" must never become a Dockerfile COPY source.
      requested &&
      (requested === root || requested.startsWith(`${root}${path.sep}`))
        ? requested
        : null,
      path.resolve(root, 'dist'),
      path.resolve(root, 'build'),
      path.resolve(root, 'out'),
      path.resolve(root, 'public'),
      root,
    ].filter(Boolean) as string[];

    for (const dir of candidates) {
      if (
        fs.existsSync(dir) &&
        fs.existsSync(path.resolve(dir, 'index.html'))
      ) {
        return dir;
      }
    }

    const distDir = path.resolve(root, 'dist');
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

  detectRuntime(project: any, projectDir: string): SemayRuntimeKind {
    return detectRuntimeKind(project, projectDir);
  }

  private generateStaticDockerfile(
    staticRelPath: string,
    nginxConfRelPath: string,
  ): string {
    for (const rel of [staticRelPath, nginxConfRelPath]) {
      if (
        rel.includes('..') ||
        /["\\\r\n\x00]/.test(rel) ||
        path.isAbsolute(rel)
      ) {
        throw new Error(`Unsafe static output path '${rel}'.`);
      }
    }
    return [
      'FROM nginx:1.27-alpine',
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
    const runtime = this.detectRuntime(project, projectDir);
    return generateRuntimeDockerfile(
      project,
      projectDir,
      containerPort,
      runtime,
    );
  }

  async getContainerHostPort(containerId: string): Promise<number | null> {
    if (!isValidContainerId(containerId)) return null;
    try {
      const portOut = await this.execCapture(
        ['docker', 'port', containerId],
        this.buildsDir,
      );
      const match = portOut.match(/:(\d+)\b/);
      return match ? Number(match[1]) : null;
    } catch {
      return null;
    }
  }

  /** Write a docker --env-file with owner-only permissions. */
  private writeEnvFile(
    filePath: string,
    vars: Array<{ key: string; value: string }>,
  ): void {
    const lines = vars.map((v) => `${v.key}=${v.value}`);
    fs.writeFileSync(filePath, lines.join('\n'), { mode: 0o600 });
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
  }

  private buildResourceArgs(project: any): string[] {
    // Builds get a floor above small runtime plans (a Next.js build does
    // not fit in 512 MB) but are still hard-capped.
    const cpu = Math.min(2, Math.max(1, clampCpuLimit(project.cpuLimit)));
    const memoryMb = Math.min(
      4096,
      Math.max(2048, clampMemoryMb(project.memoryLimitMb)),
    );
    return [
      `--cpu-period=100000`,
      `--cpu-quota=${Math.round(cpu * 100000)}`,
      `--memory=${memoryMb}m`,
      `--memory-swap=${memoryMb}m`,
    ];
  }

  private async launchVerifiedReplicas(params: {
    project: any;
    imageName: string;
    replicaCount: number;
    containerPort: number;
    isStatic: boolean;
    projectNetwork: string;
    envFilePath: string | null;
    containerNamePrefix: string;
    onLog: (msg: string) => void;
    signal?: AbortSignal;
  }): Promise<{ containerIds: string[]; ports: number[] }> {
    const {
      project,
      imageName,
      replicaCount,
      containerPort,
      isStatic,
      projectNetwork,
      envFilePath,
      containerNamePrefix,
      onLog,
      signal,
    } = params;

    const cpuLimit = clampCpuLimit(project.cpuLimit);
    const memoryMb = clampMemoryMb(project.memoryLimitMb);
    const restartPolicy = this.safeRestartPolicy(project.restartPolicy);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    // Bind the published port to the project-network gateway (reachable by
    // Caddy via host.docker.internal) rather than 0.0.0.0, so tenant apps
    // are not directly reachable from the internet bypassing the proxy.
    // Operators with a host-network proxy can set TENANT_PORT_BIND_ADDRESS.
    const bindAddress =
      process.env.TENANT_PORT_BIND_ADDRESS ||
      (await this.getNetworkGateway(projectNetwork)) ||
      '0.0.0.0';
    if (bindAddress === '0.0.0.0') {
      onLog(
        '[WARN] Could not determine project network gateway; publishing container port on all host interfaces.',
      );
    }
    const probeHosts = Array.from(
      new Set(
        [bindAddress, '127.0.0.1', 'host.docker.internal'].filter(
          (h) => h && h !== '0.0.0.0',
        ),
      ),
    );

    const volumeArgs: string[] = [];
    if (this.prisma) {
      const attachedVolumes = await this.prisma.persistentVolume
        .findMany({ where: { attachedTo: `project:${project.id}` } })
        .catch(() => []);
      const volumesRoot = path.resolve(this.dataDir, 'compute', 'volumes');
      for (const vol of attachedVolumes) {
        const mountPath = path.posix.normalize(
          String(vol.mountPath || '/data').trim(),
        );
        if (
          !mountPath.startsWith('/') ||
          BLOCKED_MOUNT_PATHS.some(
            (blocked) =>
              mountPath === blocked || mountPath.startsWith(`${blocked}/`),
          ) ||
          mountPath.includes(':') ||
          /[\s"'`$\\]/.test(mountPath)
        ) {
          onLog(
            `[WARN] Skipping persistent volume with unsafe mount path '${mountPath}'.`,
          );
          continue;
        }
        // Host paths come from the DB; only ever mount from the platform
        // volumes root, never an arbitrary host directory.
        const hostPath = vol.hostPath
          ? path.resolve(String(vol.hostPath))
          : path.resolve(volumesRoot, String(vol.id));
        if (
          hostPath !== volumesRoot &&
          !hostPath.startsWith(`${volumesRoot}${path.sep}`)
        ) {
          onLog(
            '[WARN] Skipping persistent volume whose host path is outside the platform volumes directory.',
          );
          continue;
        }
        fs.mkdirSync(hostPath, { recursive: true });
        volumeArgs.push('-v', `${hostPath}:${mountPath}`);
      }
    }

    const launchedIds: string[] = [];
    const launchedPorts: number[] = [];

    try {
      for (let idx = 0; idx < replicaCount; idx++) {
        if (signal?.aborted) {
          throw new Error(
            'Deployment cancelled or timed out before launch completed.',
          );
        }
        const hostPort = await this.findFreePort(this.nextPort);
        const suffix = replicaCount > 1 ? `-r${idx + 1}` : '';
        const containerName = `${containerNamePrefix}${suffix}-${crypto.randomBytes(3).toString('hex')}`;

        onLog(
          `[DOCKER] Starting hardened container ${containerName} (replica ${idx + 1}/${replicaCount}) on network ${projectNetwork} (${cpuLimit} vCPU / ${memoryMb}MB / PIDs ${PIDS_LIMIT})...`,
        );

        const args = [
          'docker',
          'run',
          '-d',
          '--name',
          containerName,
          '--network',
          projectNetwork,
          '--add-host=host.docker.internal:127.0.0.1',
          '--label',
          'semay.managed=true',
          '--label',
          `semay.project=${String(project.id || '')}`,
          '--cap-drop=ALL',
          ...(isStatic
            ? [
                '--cap-add=CHOWN',
                '--cap-add=SETGID',
                '--cap-add=SETUID',
                '--cap-add=DAC_OVERRIDE',
              ]
            : ['--user', '1000:1000']),
          '--security-opt=no-new-privileges:true',
          `--pids-limit=${PIDS_LIMIT}`,
          `--memory=${memoryMb}m`,
          `--memory-swap=${memoryMb}m`,
          `--cpus=${cpuLimit}`,
          '--ulimit',
          'nofile=4096:4096',
          '--log-opt',
          'max-size=10m',
          '--log-opt',
          'max-file=3',
          ...(isStatic
            ? [
                '--read-only',
                '--tmpfs',
                '/var/cache/nginx:rw,noexec,nosuid,size=32m',
                '--tmpfs',
                '/var/run:rw,noexec,nosuid,size=16m',
                '--tmpfs',
                '/tmp:rw,noexec,nosuid,size=64m',
              ]
            : ['--tmpfs', '/tmp:rw,noexec,nosuid,size=128m']),
          '--restart',
          restartPolicy,
          '-p',
          `${bindAddress}:${hostPort}:${containerPort}`,
          ...(envFilePath && !isStatic ? ['--env-file', envFilePath] : []),
          ...volumeArgs,
          imageName,
        ];

        let cid: string;
        try {
          cid = await this.execCapture(args, this.buildsDir);
        } catch (runErr) {
          // Only remove the container we just tried to create if Docker
          // actually created it under our unique name; never blindly
          // delete by a name another tenant might own.
          const existing = await this.execCapture(
            [
              'docker',
              'ps',
              '-aq',
              '--filter',
              `name=^/${containerName}$`,
              '--filter',
              `label=semay.project=${String(project.id || '')}`,
            ],
            this.buildsDir,
          ).catch(() => '');
          if (existing.trim()) {
            await this.stopContainer(existing.trim().split(/\s+/)[0]);
          }
          this.reservedPorts.delete(hostPort);
          throw runErr;
        }
        launchedIds.push(cid.trim().split(/\s+/).pop() || cid);
        launchedPorts.push(hostPort);

        const healthy = await this.verifyContainerHealthy(
          launchedIds[launchedIds.length - 1],
          hostPort,
          healthPath,
          project.appType,
          onLog,
          probeHosts,
          signal,
        );
        if (!healthy) {
          const tail = await this.getContainerLogs(
            launchedIds[launchedIds.length - 1],
            30,
          ).catch(() => [] as string[]);
          for (const line of tail) onLog(`[CONTAINER] ${line}`);
          throw new Error(
            project.appType === 'WORKER' || project.appType === 'CRON_JOB'
              ? `Container ${project.appType} process failed stability check.`
              : `Container replica ${idx + 1}/${replicaCount} failed health check on port ${hostPort}. Traffic was not routed.`,
          );
        }
      }

      return { containerIds: launchedIds, ports: launchedPorts };
    } catch (err) {
      // Roll back partial replicas from this failed rollout cleanly
      for (const cid of launchedIds) {
        await this.stopContainer(cid);
      }
      throw err;
    } finally {
      for (const port of launchedPorts) this.reservedPorts.delete(port);
    }
  }

  private projectSlug(project: any): string {
    const slug =
      String(project.name || 'app')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'app';
    const shortId = String(project.id || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 8);
    // Include the project id so two tenants with similar names can never
    // collide on image or container names.
    return shortId ? `${slug}-${shortId}` : slug;
  }

  private assertRoutedOrDev(routed: boolean, onLog: (m: string) => void): void {
    if (routed) return;
    const baseDomain = (process.env.BASE_DOMAIN || 'localhost').toLowerCase();
    if (baseDomain !== 'localhost' && !baseDomain.endsWith('.localhost')) {
      throw new Error(
        'Container is healthy but the proxy route could not be registered, so the app would not be reachable. Deployment failed instead of reporting a dead URL.',
      );
    }
    onLog(
      '[WARN] Proxy route not registered (local development); app is reachable on its host port only.',
    );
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
      archiveKey?: string | null;
      deploymentId?: string;
      signal?: AbortSignal;
    },
  ): Promise<DeployResult> {
    const controller = new AbortController();
    const timeoutHandle = setTimeout(
      () => controller.abort(),
      BUILD_TIMEOUT_MS,
    );
    timeoutHandle.unref?.();
    const activeSignal = options?.signal || controller.signal;
    // Validate env up front so a bad variable fails before any build work.
    const envVars = validateEnvVars(project.envVars || []);

    const deployTag = options?.deploymentId
      ? options.deploymentId.slice(0, 12)
      : Date.now().toString();
    const safeName = String(project.name || 'app')
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_');
    const expectedIsolatedDir = path.resolve(
      this.buildsDir,
      `${safeName}-${deployTag.replace(/[^a-z0-9_-]/gi, '')}`,
    );
    let workDir: string;
    try {
      workDir = await this.prepareProjectWorkspace(
        project,
        branch,
        gitToken,
        onLog,
        deployTag,
        options?.commitHash,
        options?.archiveKey,
        activeSignal,
      );
    } catch (err) {
      clearTimeout(timeoutHandle);
      throw err;
    }
    const cleanupWorkspace = () => {
      clearTimeout(timeoutHandle);
      if (workDir === expectedIsolatedDir && fs.existsSync(workDir)) {
        try {
          fs.rmSync(workDir, { recursive: true, force: true });
        } catch {}
      }
    };
    let projectDir: string;
    try {
      const workspaceBytes = this.getDirectorySizeBytes(workDir);
      if (workspaceBytes > MAX_WORKSPACE_BYTES) {
        throw new Error(
          'Repository exceeds the 500 MB workspace size limit. Remove large files or use Git LFS pointers and redeploy.',
        );
      }
      this.assertNoEscapingSymlinks(workDir);
      projectDir = project.rootDirectory
        ? path.resolve(workDir, String(project.rootDirectory))
        : workDir;
      if (
        projectDir !== workDir &&
        !projectDir.startsWith(`${workDir}${path.sep}`)
      ) {
        throw new Error('Invalid rootDirectory outside repository workspace.');
      }
    } catch (err) {
      cleanupWorkspace();
      throw err;
    }

    const projectNetwork = await this.ensureProjectNetwork(project.id);
    const buildNetwork = await this.ensureBuildNetwork(project.id);
    const isPreview = options?.environment === 'PREVIEW';
    const previewTag = options?.prNumber
      ? `pr-${options.prNumber}`
      : String(branch).replace(/[^a-z0-9-]/gi, '-');
    const oldContainerIds: string[] = Array.from(
      new Set(
        [project.containerId, ...(project.containerIds || [])].filter(
          (id: any): id is string => Boolean(id && String(id).trim()),
        ),
      ),
    );
    const replicaCount = isPreview
      ? 1
      : Math.max(1, Math.min(10, Number(project.replicas || 1)));
    const safeSlug = this.projectSlug(project);
    const containerPrefix = isPreview
      ? `semay-${safeSlug}-preview-${previewTag}`.slice(0, 60)
      : `semay-${safeSlug}`;
    const imageName = `semay/${safeSlug}:${isPreview ? `preview-${previewTag}-${deployTag}` : deployTag}`;
    const cpuLimit = clampCpuLimit(project.cpuLimit);
    const memoryMb = clampMemoryMb(project.memoryLimitMb);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    const envFilePath = path.resolve(
      this.buildsDir,
      `.env.semay.${safeSlug}.${crypto.randomBytes(4).toString('hex')}`,
    );
    const semayDockerfile = path.resolve(projectDir, 'Dockerfile.semay');
    const nginxConf = path.resolve(projectDir, '.nginx.semay.conf');

    const hasUserDockerfile = fs.existsSync(
      path.resolve(projectDir, 'Dockerfile'),
    );
    const detectedRuntime = this.detectRuntime(project, projectDir);
    const isStaticFrontend = detectedRuntime === 'static' && !hasUserDockerfile;

    let containerPort = clampContainerPort(project.port, 3000);
    let launched: { containerIds: string[]; ports: number[] } = {
      containerIds: [],
      ports: [],
    };

    const dockerBuild = async (dockerfile: string | null) => {
      // Keep VCS metadata and local env files out of the build context
      // (and therefore out of the image) even if the repo has no
      // .dockerignore of its own. BuildKit reads <dockerfile>.dockerignore.
      const ignorePath = `${dockerfile || path.resolve(projectDir, 'Dockerfile')}.dockerignore`;
      const wroteIgnore = !fs.existsSync(ignorePath);
      if (wroteIgnore) {
        fs.writeFileSync(
          ignorePath,
          ['.git', '.env', '.env.*', '!.env.example', ''].join('\n'),
        );
      }
      try {
        await this.execCommand(
          [
            'docker',
            'build',
            '--network',
            buildNetwork,
            ...this.buildResourceArgs(project),
            '--ulimit',
            'nofile=4096:4096',
            '--label',
            'semay.managed=true',
            '--label',
            `semay.project=${String(project.id || '')}`,
            ...(dockerfile ? ['-f', dockerfile] : []),
            '-t',
            imageName,
            projectDir,
          ],
          projectDir,
          onLog,
          activeSignal,
        );
      } finally {
        if (wroteIgnore) {
          try {
            fs.unlinkSync(ignorePath);
          } catch {}
        }
      }
    };

    try {
      validateWorkspaceForRuntime(
        detectedRuntime,
        project,
        projectDir,
        hasUserDockerfile,
      );

      if (isStaticFrontend) {
        onLog(
          '[DOCKER] Auto-detected static site. Building inside isolated Node 20 container...',
        );
        const pkgPath = path.resolve(projectDir, 'package.json');
        if (fs.existsSync(pkgPath)) {
          const hasLockfile = fs.existsSync(
            path.resolve(projectDir, 'package-lock.json'),
          );
          const requestedInstall = validateSingleLineCommand(
            project.installCommand || 'npm install --production=false',
            'Install command',
          );
          const trimmedInstall = requestedInstall.trim();
          const installCmd =
            trimmedInstall === 'npm install' ||
            (trimmedInstall === 'npm ci' && !hasLockfile)
              ? 'npm install --production=false'
              : requestedInstall;
          const buildCmd = validateSingleLineCommand(
            project.buildCommand || 'npm run build',
            'Build command',
          );
          // Only public-prefixed vars reach a static build: anything else
          // would be baked into (or leaked by) the shipped bundle.
          const buildEnv = envVars.filter((v) =>
            PUBLIC_BUILD_ENV_PREFIXES.some((prefix) =>
              v.key.startsWith(prefix),
            ),
          );
          this.writeEnvFile(envFilePath, [
            ...buildEnv,
            { key: 'NODE_ENV', value: 'production' },
            { key: 'HOME', value: '/tmp' },
            { key: 'npm_config_cache', value: '/tmp/.npm' },
          ]);
          try {
            await this.execCommand(
              [
                'docker',
                'run',
                '--rm',
                '--network',
                buildNetwork,
                '--cap-drop=ALL',
                '--security-opt=no-new-privileges:true',
                `--pids-limit=${PIDS_LIMIT}`,
                `--memory=${Math.min(4096, Math.max(2048, memoryMb))}m`,
                `--memory-swap=${Math.min(4096, Math.max(2048, memoryMb))}m`,
                `--cpus=${Math.min(2, Math.max(1, cpuLimit))}`,
                '--read-only',
                '--tmpfs',
                '/tmp:rw,noexec,nosuid,size=512m',
                '--env-file',
                envFilePath,
                '-v',
                `${projectDir}:/app`,
                '-w',
                '/app',
                'node:20.18-alpine',
                'sh',
                '-c',
                `${installCmd} && ${buildCmd}`,
              ],
              projectDir,
              onLog,
              activeSignal,
            );
          } catch (dockerBuildErr: any) {
            if (activeSignal.aborted) throw dockerBuildErr;
            onLog(
              '[ERROR] Isolated container build failed. Builds never run on the Semay host. Fix the build error or provide a Dockerfile.',
            );
            throw dockerBuildErr;
          }
          // The build container had write access to the workspace; make
          // sure it did not plant escaping symlinks for the COPY below.
          this.assertNoEscapingSymlinks(workDir);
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
        await dockerBuild(semayDockerfile);

        containerPort = 80;
        launched = await this.launchVerifiedReplicas({
          project,
          imageName,
          replicaCount,
          containerPort,
          isStatic: true,
          projectNetwork,
          envFilePath: null,
          containerNamePrefix: containerPrefix,
          onLog,
          signal: activeSignal,
        });
      } else {
        let dockerfile: string | null = null;
        if (!hasUserDockerfile) {
          fs.writeFileSync(
            semayDockerfile,
            this.generateDockerfile(project, projectDir, containerPort),
          );
          dockerfile = semayDockerfile;
          onLog(
            `[DOCKER] Generated hardened non-root Dockerfile.semay (runtime: ${detectedRuntime}) for isolated container build.`,
          );
        } else {
          onLog('[DOCKER] Detected user Dockerfile. Building image...');
        }

        await dockerBuild(dockerfile);

        this.writeEnvFile(envFilePath, [
          ...envVars,
          { key: 'PORT', value: String(containerPort) },
          { key: 'NODE_ENV', value: 'production' },
        ]);

        launched = await this.launchVerifiedReplicas({
          project,
          imageName,
          replicaCount,
          containerPort,
          isStatic: false,
          projectNetwork,
          envFilePath,
          containerNamePrefix: containerPrefix,
          onLog,
          signal: activeSignal,
        });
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

    if (activeSignal.aborted) {
      for (const cid of launched.containerIds) await this.stopContainer(cid);
      throw new Error(
        'Deployment cancelled or timed out after launch; new containers removed.',
      );
    }

    const primaryContainerId = launched.containerIds[0];
    const primaryPort = launched.ports[0];
    const isBackgroundService =
      project.appType === 'WORKER' || project.appType === 'CRON_JOB';

    if (isBackgroundService) {
      onLog(
        `[HEALTH] ${project.appType} ${launched.containerIds.length} container(s) running (no HTTP proxy route required).`,
      );
      if (!isPreview && oldContainerIds.length > 0) {
        const toRemove = oldContainerIds.filter(
          (id) => !launched.containerIds.includes(id),
        );
        if (toRemove.length > 0) {
          await this.stopApp(project.id, null, toRemove);
        }
      }
      if (!isPreview) {
        this.runningApps.set(project.id, {
          projectId: project.id,
          projectName: project.name,
          port: primaryPort,
          ports: launched.ports,
          containerId: primaryContainerId,
          containerIds: launched.containerIds,
          imageName,
          publicUrl: '',
        });
      }
      return {
        url: '',
        containerId: primaryContainerId,
        containerIds: launched.containerIds,
        imageName,
        ports: launched.ports,
      };
    }

    onLog(
      `[HEALTH] Health check passed for ${launched.ports.length} replica(s): [${launched.ports.map((p) => `localhost:${p}`).join(', ')}].`,
    );

    const subdomainHost = isPreview
      ? this.proxy.getPreviewSubdomainHost(project.name, previewTag)
      : this.proxy.getSubdomainHost(project.name);
    const routed =
      launched.ports.length > 1
        ? await this.proxy.registerRoute(subdomainHost, launched.ports, {
            healthCheckPath: healthPath,
          })
        : await this.proxy.registerRoute(subdomainHost, primaryPort);
    try {
      this.assertRoutedOrDev(routed, onLog);
    } catch (err) {
      for (const cid of launched.containerIds) await this.stopContainer(cid);
      throw err;
    }
    const publicUrl = routed
      ? isPreview
        ? this.proxy.getPreviewPublicUrl(project.name, previewTag, primaryPort)
        : this.proxy.getPublicUrl(project.name, primaryPort)
      : `http://localhost:${primaryPort}`;

    if (routed) {
      onLog(
        `[PROXY] Live ${isPreview ? 'preview' : 'production'} subdomain routed: ${publicUrl} -> [${launched.ports.map((p) => `localhost:${p}`).join(', ')}]`,
      );
      await this.syncProtectionRoute(
        project,
        subdomainHost,
        isPreview ? 'PREVIEW' : 'PRODUCTION',
        onLog,
      );
      await this.syncCustomDomains(project, launched.ports, isPreview, onLog);
    }

    if (!isPreview && oldContainerIds.length > 0) {
      const toRemove = oldContainerIds.filter(
        (id) => !launched.containerIds.includes(id),
      );
      if (toRemove.length > 0) {
        onLog(
          `[CLEANUP] Swapped production traffic; removing ${toRemove.length} previous container(s)...`,
        );
        await this.stopApp(project.id, null, toRemove);
      }
    }

    if (!isPreview) {
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port: primaryPort,
        ports: launched.ports,
        containerId: primaryContainerId,
        containerIds: launched.containerIds,
        imageName,
        publicUrl,
      });
    }

    return {
      url: publicUrl,
      containerId: primaryContainerId,
      containerIds: launched.containerIds,
      imageName,
      ports: launched.ports,
    };
  }

  private async syncCustomDomains(
    project: any,
    hostPorts: number | number[],
    isPreview: boolean,
    onLog: (msg: string) => void,
  ) {
    if (isPreview || !Array.isArray(project.domains)) return;
    const ports = Array.isArray(hostPorts) ? hostPorts : [hostPorts];
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);
    for (const customDom of project.domains) {
      if (!customDom?.domain) continue;
      // Never route an unverified domain, even if a caller loaded domains
      // without the verified filter.
      if (customDom.verified === false) continue;
      const customRouted = customDom.redirectTo
        ? await this.proxy.registerRedirect(
            customDom.domain,
            customDom.redirectTo,
            customDom.redirectStatusCode || 301,
          )
        : ports.length > 1
          ? await this.proxy.registerRoute(customDom.domain, ports, {
              healthCheckPath: healthPath,
            })
          : await this.proxy.registerRoute(customDom.domain, ports[0]);
      if (customRouted) {
        onLog(
          `[PROXY] Synced custom domain: ${customDom.domain} -> [${ports.map((p) => `localhost:${p}`).join(', ')}]`,
        );
      } else {
        onLog(
          `[WARN] Custom domain ${customDom.domain} could not be routed; check DNS and domain verification.`,
        );
      }
    }
  }

  async pullImage(
    imageTag: string,
    onLog: (msg: string) => void = () => {},
  ): Promise<void> {
    const parsed = validateUserImageReference(imageTag);
    this.assertDiskSpace(this.buildsDir);
    onLog(`[IMAGE] Pulling image '${parsed.reference}'...`);
    await this.execCommand(
      ['docker', 'pull', parsed.reference],
      this.buildsDir,
      onLog,
      undefined,
    );
    // Disk guardrail: refuse (and remove) absurdly large images.
    const maxImageMb = Number(process.env.SEMAY_MAX_IMAGE_MB || 4096);
    try {
      const sizeOut = await this.execCapture(
        [
          'docker',
          'image',
          'inspect',
          '--format',
          '{{.Size}}',
          parsed.reference,
        ],
        this.buildsDir,
      );
      const sizeMb = Number(sizeOut.trim()) / (1024 * 1024);
      if (Number.isFinite(sizeMb) && sizeMb > maxImageMb) {
        await this.execCapture(
          ['docker', 'image', 'rm', '-f', parsed.reference],
          this.buildsDir,
        ).catch(() => {});
        throw new Error(
          `Image '${parsed.reference}' is ${Math.round(sizeMb)} MB, over the ${maxImageMb} MB limit. Use a smaller base image.`,
        );
      }
    } catch (err: any) {
      if (/over the .* MB limit/.test(err?.message || '')) throw err;
      // Size inspection is best-effort; pull itself already succeeded.
    }
    onLog(`[IMAGE] Image '${parsed.reference}' pulled.`);
  }

  async rollbackToImage(
    project: any,
    imageName: string,
    onLog: (msg: string) => void = () => {},
  ): Promise<DeployResult> {
    if (
      !isPlatformImageReference(imageName) &&
      !/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{1,254}$/.test(String(imageName || ''))
    ) {
      throw new Error('Invalid image reference for rollback.');
    }
    const envVars = validateEnvVars(project.envVars || []);
    const projectNetwork = await this.ensureProjectNetwork(project.id);
    const oldContainerIds: string[] = Array.from(
      new Set(
        [project.containerId, ...(project.containerIds || [])].filter(
          (id: any): id is string => Boolean(id && String(id).trim()),
        ),
      ),
    );
    const replicaCount = Math.max(
      1,
      Math.min(10, Number(project.replicas || 1)),
    );
    const safeSlug = this.projectSlug(project);
    const isStatic = project.appType === 'FRONTEND_STATIC';
    const containerPort = isStatic
      ? 80
      : clampContainerPort(project.port, 3000);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    let envFilePath: string | null = null;
    if (!isStatic) {
      envFilePath = path.resolve(
        this.buildsDir,
        `.env.semay.rb.${safeSlug}.${crypto.randomBytes(4).toString('hex')}`,
      );
      this.writeEnvFile(envFilePath, [
        ...envVars,
        { key: 'PORT', value: String(containerPort) },
        { key: 'NODE_ENV', value: 'production' },
      ]);
    }

    onLog(
      `[ROLLBACK] Launching ${replicaCount} container(s) from immutable image '${imageName}'...`,
    );
    let launched: { containerIds: string[]; ports: number[] };
    try {
      launched = await this.launchVerifiedReplicas({
        project,
        imageName,
        replicaCount,
        containerPort,
        isStatic,
        projectNetwork,
        envFilePath,
        containerNamePrefix: `semay-${safeSlug}-rb`,
        onLog,
      });
    } finally {
      if (envFilePath && fs.existsSync(envFilePath)) {
        try {
          fs.unlinkSync(envFilePath);
        } catch {}
      }
    }

    const primaryContainerId = launched.containerIds[0];
    const primaryPort = launched.ports[0];
    const isBackgroundService =
      project.appType === 'WORKER' || project.appType === 'CRON_JOB';
    if (isBackgroundService) {
      const toRemove = oldContainerIds.filter(
        (id) => !launched.containerIds.includes(id),
      );
      if (toRemove.length > 0) {
        await this.stopApp(project.id, null, toRemove);
      }
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port: primaryPort,
        ports: launched.ports,
        containerId: primaryContainerId,
        containerIds: launched.containerIds,
        imageName,
        publicUrl: '',
      });
      onLog(
        `[ROLLBACK] Background ${project.appType} container(s) swapped cleanly.`,
      );
      return {
        url: '',
        containerId: primaryContainerId,
        containerIds: launched.containerIds,
        imageName,
        ports: launched.ports,
      };
    }

    const subdomainHost = this.proxy.getSubdomainHost(project.name);
    const routed =
      launched.ports.length > 1
        ? await this.proxy.registerRoute(subdomainHost, launched.ports, {
            healthCheckPath: healthPath,
          })
        : await this.proxy.registerRoute(subdomainHost, primaryPort);
    try {
      this.assertRoutedOrDev(routed, onLog);
    } catch (err) {
      for (const cid of launched.containerIds) await this.stopContainer(cid);
      throw err;
    }
    const publicUrl = routed
      ? this.proxy.getPublicUrl(project.name, primaryPort)
      : `http://localhost:${primaryPort}`;

    if (routed) {
      await this.syncProtectionRoute(
        project,
        subdomainHost,
        'PRODUCTION',
        onLog,
      );
      await this.syncCustomDomains(project, launched.ports, false, onLog);
    }

    const toRemove = oldContainerIds.filter(
      (id) => !launched.containerIds.includes(id),
    );
    if (toRemove.length > 0) {
      await this.stopApp(project.id, null, toRemove);
    }

    this.runningApps.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      port: primaryPort,
      ports: launched.ports,
      containerId: primaryContainerId,
      containerIds: launched.containerIds,
      imageName,
      publicUrl,
    });

    onLog(`[ROLLBACK] Traffic swapped cleanly to ${publicUrl}.`);
    return {
      url: publicUrl,
      containerId: primaryContainerId,
      containerIds: launched.containerIds,
      imageName,
      ports: launched.ports,
    };
  }

  async scaleRunningReplicas(
    project: any,
    imageName: string,
    targetReplicas: number,
    onLog: (msg: string) => void = () => {},
  ): Promise<DeployResult> {
    if (
      !isPlatformImageReference(imageName) &&
      !/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{1,254}$/.test(String(imageName || ''))
    ) {
      throw new Error('Invalid image reference for scaling.');
    }
    const target = Math.max(
      1,
      Math.min(10, Math.floor(Number(targetReplicas) || 1)),
    );
    const envVars = validateEnvVars(project.envVars || []);
    const projectNetwork = await this.ensureProjectNetwork(project.id);
    const safeSlug = this.projectSlug(project);
    const isStatic = project.appType === 'FRONTEND_STATIC';
    const isBackgroundService =
      project.appType === 'WORKER' || project.appType === 'CRON_JOB';
    const containerPort = isStatic
      ? 80
      : clampContainerPort(project.port, 3000);
    const healthPath = this.normalizeHealthPath(project.healthCheckPath);

    const existingIds: string[] = Array.from(
      new Set(
        [
          ...(Array.isArray(project.containerIds) ? project.containerIds : []),
          project.containerId,
        ].filter((id: any): id is string => Boolean(id && String(id).trim())),
      ),
    );

    const healthyExisting: Array<{ containerId: string; port: number }> = [];
    for (const cid of existingIds) {
      const state = await this.ensureContainerRunning(cid);
      const port = await this.getContainerHostPort(cid);
      if (state !== 'FAILED' && (isBackgroundService || port)) {
        healthyExisting.push({ containerId: cid, port: port || 0 });
      }
    }

    let finalIds: string[] = [];
    let finalPorts: number[] = [];

    if (target > healthyExisting.length) {
      const delta = target - healthyExisting.length;
      onLog(
        `[SCALE] Scaling up by +${delta} replica(s) from image '${imageName}'...`,
      );

      let envFilePath: string | null = null;
      if (!isStatic) {
        envFilePath = path.resolve(
          this.buildsDir,
          `.env.semay.scale.${safeSlug}.${crypto.randomBytes(4).toString('hex')}`,
        );
        this.writeEnvFile(envFilePath, [
          ...envVars,
          { key: 'PORT', value: String(containerPort) },
          { key: 'NODE_ENV', value: 'production' },
        ]);
      }

      try {
        const added = await this.launchVerifiedReplicas({
          project,
          imageName,
          replicaCount: delta,
          containerPort,
          isStatic,
          projectNetwork,
          envFilePath,
          containerNamePrefix: `semay-${safeSlug}-sc`,
          onLog,
        });
        finalIds = [
          ...healthyExisting.map((e) => e.containerId),
          ...added.containerIds,
        ];
        finalPorts = [
          ...healthyExisting.map((e) => e.port).filter((p) => p > 0),
          ...added.ports,
        ];
      } finally {
        if (envFilePath && fs.existsSync(envFilePath)) {
          try {
            fs.unlinkSync(envFilePath);
          } catch {}
        }
      }
    } else {
      const kept = healthyExisting.slice(0, target);
      const surplus = healthyExisting.slice(target);
      finalIds = kept.map((e) => e.containerId);
      finalPorts = kept.map((e) => e.port).filter((p) => p > 0);

      if (!isBackgroundService && finalPorts.length > 0) {
        const subdomainHost = this.proxy.getSubdomainHost(project.name);
        await this.proxy.registerRoute(subdomainHost, finalPorts, {
          healthCheckPath: healthPath,
        });
        await this.syncProtectionRoute(
          project,
          subdomainHost,
          'PRODUCTION',
          onLog,
        );
        await this.syncCustomDomains(project, finalPorts, false, onLog);
      }

      for (const extra of surplus) {
        await this.stopContainer(extra.containerId);
      }
      if (surplus.length > 0) {
        onLog(
          `[SCALE] Scaled down: removed ${surplus.length} surplus replica(s).`,
        );
      }
    }

    if (finalIds.length === 0) {
      throw new Error('No healthy replicas available after scaling operation.');
    }

    if (isBackgroundService) {
      this.runningApps.set(project.id, {
        projectId: project.id,
        projectName: project.name,
        port: finalPorts[0] || 0,
        ports: finalPorts,
        containerId: finalIds[0],
        containerIds: finalIds,
        imageName,
        publicUrl: '',
      });
      return {
        url: '',
        containerId: finalIds[0],
        containerIds: finalIds,
        imageName,
        ports: finalPorts,
      };
    }

    const subdomainHost = this.proxy.getSubdomainHost(project.name);
    const routed = await this.proxy.registerRoute(subdomainHost, finalPorts, {
      healthCheckPath: healthPath,
    });
    this.assertRoutedOrDev(routed, onLog);
    const publicUrl = routed
      ? this.proxy.getPublicUrl(project.name, finalPorts[0])
      : `http://localhost:${finalPorts[0]}`;
    if (routed) {
      await this.syncProtectionRoute(
        project,
        subdomainHost,
        'PRODUCTION',
        onLog,
      );
      await this.syncCustomDomains(project, finalPorts, false, onLog);
    }

    this.runningApps.set(project.id, {
      projectId: project.id,
      projectName: project.name,
      port: finalPorts[0],
      ports: finalPorts,
      containerId: finalIds[0],
      containerIds: finalIds,
      imageName,
      publicUrl,
    });

    onLog(
      `[SCALE] Active replicas: ${finalIds.length} -> ${publicUrl} (${finalPorts.map((p) => `localhost:${p}`).join(', ')})`,
    );
    return {
      url: publicUrl,
      containerId: finalIds[0],
      containerIds: finalIds,
      imageName,
      ports: finalPorts,
    };
  }

  async ensureContainerRunning(
    containerId: string,
  ): Promise<'HEALTHY' | 'RESTARTED' | 'FAILED'> {
    if (!isValidContainerId(containerId)) return 'FAILED';
    try {
      const raw = await this.execCapture(
        [
          'docker',
          'inspect',
          '--format',
          '{{.State.Running}}|{{.RestartCount}}|{{.State.OOMKilled}}',
          containerId,
        ],
        this.buildsDir,
      );
      const [running, restartCountRaw, oom] = raw.trim().split('|');
      if (running === 'true') return 'HEALTHY';
      const restartCount = Number(restartCountRaw) || 0;
      // Do not feed a crash loop: a container Docker already restarted
      // repeatedly, or that was OOM-killed, needs a human / new deploy.
      if (restartCount >= 5 || oom === 'true') {
        this.logger.warn(
          `Container ${containerId.slice(0, 12)} is crash-looping (restarts=${restartCount}, oom=${oom}); not restarting again.`,
        );
        return 'FAILED';
      }
      await this.execCapture(
        ['docker', 'restart', containerId],
        this.buildsDir,
      );
      this.logger.warn(
        `Auto-restarted stopped container ${containerId.slice(0, 12)}.`,
      );
      return 'RESTARTED';
    } catch {
      return 'FAILED';
    }
  }

  async getContainerLogs(containerId: string, tail = 80): Promise<string[]> {
    if (!isValidContainerId(containerId)) return [];
    const safeTail = Math.max(1, Math.min(500, Math.floor(tail) || 80));
    try {
      const combined = await new Promise<string>((resolve, reject) => {
        const child = spawn(
          'docker',
          ['logs', '--tail', String(safeTail), '--timestamps', containerId],
          { shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let out = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error('docker logs timed out'));
        }, 10_000);
        timer.unref?.();
        child.stdout?.on('data', (d) => {
          if (out.length < MAX_CAPTURE_BYTES) out += d.toString();
        });
        child.stderr?.on('data', (d) => {
          if (out.length < MAX_CAPTURE_BYTES) out += d.toString();
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        child.on('close', () => {
          clearTimeout(timer);
          resolve(out);
        });
      });
      if (!combined.trim()) return [];
      return combined.trim().split(/\r?\n/).slice(-safeTail);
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

  async getContainerStats(containerId: string): Promise<{
    cpuPercent: number;
    memoryMb: number;
    netRxMb: number;
    netTxMb: number;
  } | null> {
    if (!isValidContainerId(containerId)) return null;
    try {
      const raw = await this.execCapture(
        [
          'docker',
          'stats',
          '--no-stream',
          '--format',
          '{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}',
          containerId,
        ],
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
    if (!isValidContainerId(containerId)) {
      return [];
    }
    return new Promise((resolve) => {
      const child = spawn(
        'docker',
        ['logs', '--tail', String(safeTail), '--timestamps', containerId],
        { shell: false, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let combined = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
      timer.unref?.();
      child.stdout?.on('data', (d) => {
        if (combined.length < MAX_CAPTURE_BYTES) combined += d.toString();
      });
      child.stderr?.on('data', (d) => {
        if (combined.length < MAX_CAPTURE_BYTES) combined += d.toString();
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve([]);
      });
      child.on('close', () => {
        clearTimeout(timer);
        const lines = combined
          .split(/\r?\n/)
          .map((l) => l.trimEnd())
          .filter((l) => l.length > 0);
        resolve(lines.slice(-safeTail));
      });
    });
  }
}
