import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { EncryptionService } from '../common/crypto/encryption.service';
import { redactSecrets } from '../common/util/redact.util';

export type QualityCheckStatus = 'PASSED' | 'FAILED' | 'SKIPPED';

export interface QualityCheckResult {
  status: QualityCheckStatus;
  durationMs: number;
  summary: string;
}

const CHECK_TIMEOUT_MS = 8 * 60 * 1000; // 8 minutes
const CLONE_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
const LOG_TAIL_LINES = 8;
const MAX_SUMMARY_CHARS = 900;

interface Plan {
  image: string;
  install: string;
  command: string;
}

/**
 * Runs real quality checks (TypeScript, ESLint, tests) on the project's
 * repository inside a throw-away Docker container. No project secret or
 * environment variable is passed to the container.
 */
@Injectable()
export class QualityCheckService {
  private readonly rootDir: string;
  private readonly workersRoot: string;

  constructor(private readonly encryption: EncryptionService) {
    this.rootDir = path.resolve(process.cwd(), 'builds', 'quality-checks');
    fs.mkdirSync(this.rootDir, { recursive: true });
    this.workersRoot = path.resolve(process.cwd(), 'builds', 'workers');
  }

  /**
   * Makes a local copy of the project source for a Background Worker.
   * Returns the folder the worker container must mount, or null when the
   * project has no Git repository (there is no code to run).
   */
  async prepareWorkerWorkspace(project: any): Promise<string | null> {
    if (!project.repositoryUrl) return null;
    const branch = project.branch || 'main';
    const workDir = path.resolve(
      this.workersRoot,
      String(project.id).replace(/[^a-zA-Z0-9_-]/g, ''),
    );
    fs.mkdirSync(this.workersRoot, { recursive: true });

    const alreadyCloned =
      fs.existsSync(workDir) && fs.readdirSync(workDir).length > 0;
    if (alreadyCloned) {
      // Try to update the existing copy. When the network or the GitHub
      // token fails, keep the copy that is already on disk.
      await this.syncWorkspace(project, branch, workDir).catch(() => {});
    } else {
      await this.clone(project, branch, workDir);
    }

    const appDir = project.rootDirectory
      ? path.resolve(workDir, project.rootDirectory)
      : workDir;
    if (appDir !== workDir && !appDir.startsWith(workDir + path.sep)) {
      throw new Error(
        `Invalid root directory '${project.rootDirectory}'.`,
      );
    }
    if (!fs.existsSync(appDir)) {
      throw new Error(
        `Root directory '${project.rootDirectory}' was not found in the repository.`,
      );
    }
    return appDir;
  }

  private async syncWorkspace(project: any, branch: string, workDir: string) {
    if (!fs.existsSync(path.join(workDir, '.git'))) return;
    const token = this.gitToken(project);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'Never',
      GIT_ASKPASS: 'echo',
      SSH_ASKPASS: 'echo',
    };
    if (token) {
      const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
      env.GIT_CONFIG_COUNT = '1';
      env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraheader';
      env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
    }
    await this.exec(
      'git',
      ['-C', workDir, 'fetch', '--depth', '1', 'origin', branch],
      this.workersRoot,
      env,
    );
    await this.exec(
      'git',
      ['-C', workDir, 'reset', '--hard', `origin/${branch}`],
      this.workersRoot,
      env,
    );
  }

  async run(
    project: any,
    checkTypeRaw: string,
    branchRaw: string,
  ): Promise<QualityCheckResult> {
    const checkType = (checkTypeRaw || 'TYPECHECK').toUpperCase();
    const branch = branchRaw || project.branch || 'main';
    const startedAt = Date.now();

    if (!project.repositoryUrl) {
      return {
        status: 'SKIPPED',
        durationMs: 0,
        summary:
          'Not run: this project has no Git repository. A check needs source code.',
      };
    }

    const workDir = path.resolve(
      this.rootDir,
      `${project.id}-${Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, ''),
    );
    fs.mkdirSync(workDir, { recursive: true });

    try {
      await this.clone(project, branch, workDir);
      // Remove .git immediately after checkout so containers don't copy packfiles
      // and Windows cleanup never hits read-only .git object locks.
      this.safeRemoveDir(path.join(workDir, '.git'));

      const scanDir = project.rootDirectory
        ? path.resolve(workDir, project.rootDirectory)
        : workDir;
      if (!scanDir.startsWith(workDir) || !fs.existsSync(scanDir)) {
        return {
          status: 'SKIPPED',
          durationMs: Date.now() - startedAt,
          summary: `Not run: root directory '${project.rootDirectory}' was not found in the repository.`,
        };
      }

      const plan = this.buildPlan(project, checkType, scanDir);
      if ('skipped' in plan) {
        return {
          status: 'SKIPPED',
          durationMs: Date.now() - startedAt,
          summary: plan.skipped,
        };
      }

      const result = await this.runContainer(
        plan,
        workDir,
        project.rootDirectory,
      );
      return {
        status: result.code === 0 ? 'PASSED' : 'FAILED',
        durationMs: Date.now() - startedAt,
        summary: this.summarize(checkType, branch, result.code, result.output),
      };
    } catch (err: any) {
      return {
        status: 'FAILED',
        durationMs: Date.now() - startedAt,
        summary: redactSecrets(
          `Could not run the check: ${err?.message || String(err)}`,
        ).slice(0, MAX_SUMMARY_CHARS),
      };
    } finally {
      this.safeRemoveDir(workDir);
    }
  }

  private makeWritableRecursive(targetPath: string) {
    try {
      const stat = fs.lstatSync(targetPath);
      if (stat.isSymbolicLink()) return;
      if (stat.isDirectory()) {
        fs.chmodSync(targetPath, 0o777);
        for (const entry of fs.readdirSync(targetPath)) {
          this.makeWritableRecursive(path.join(targetPath, entry));
        }
      } else {
        fs.chmodSync(targetPath, 0o666);
      }
    } catch {}
  }

  private safeRemoveDir(dir: string) {
    if (!dir || !fs.existsSync(dir)) return;
    try {
      fs.rmSync(dir, {
        recursive: true,
        force: true,
        maxRetries: 3,
        retryDelay: 150,
      });
    } catch {
      this.makeWritableRecursive(dir);
      try {
        fs.rmSync(dir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 200,
        });
      } catch {}
    }
  }

  private gitToken(project: any): string | null {
    const account = project.owner?.accounts?.find(
      (a: any) => a.provider?.toUpperCase() === 'GITHUB',
    );
    if (!account?.accessToken) return null;
    try {
      return this.encryption.decrypt(account.accessToken);
    } catch {
      return null;
    }
  }

  private async clone(project: any, branch: string, workDir: string) {
    const token = this.gitToken(project);
    // Never let git open a login window: a private repository without a
    // connected GitHub account must fail fast, not block the request.
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      GCM_INTERACTIVE: 'Never',
      GIT_ASKPASS: 'echo',
      SSH_ASKPASS: 'echo',
    };

    const attempts: { env: NodeJS.ProcessEnv; usedToken: boolean }[] = [];
    if (token) {
      const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
      attempts.push({
        usedToken: true,
        env: {
          ...baseEnv,
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
          GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
        },
      });
    }
    // Always keep one try without the token: a public repository must clone
    // even when the connected GitHub token is expired or revoked.
    attempts.push({ usedToken: false, env: baseEnv });

    let tokenError: string | null = null;
    let anonymousError: string | null = null;

    for (const attempt of attempts) {
      const argSets = [
        ['clone', '--depth', '1', '-b', branch, project.repositoryUrl, workDir],
        ['clone', '--depth', '1', project.repositoryUrl, workDir],
      ];
      for (const args of argSets) {
        this.safeRemoveDir(workDir);
        fs.mkdirSync(workDir, { recursive: true });
        try {
          await this.exec(
            'git',
            args,
            this.rootDir,
            attempt.env,
            CLONE_TIMEOUT_MS,
          );
          return;
        } catch (err: any) {
          const detail = err?.message || String(err);
          if (attempt.usedToken) tokenError = detail;
          else anonymousError = detail;
        }
      }
    }

    const detail = anonymousError || tokenError || 'unknown error';
    throw new Error(
      /authentication|could not read|terminal prompts disabled|repository not found|401|403/i.test(
        detail,
      )
        ? tokenError
          ? `git clone failed on '${project.repositoryUrl}': the repository is private, missing, or the connected GitHub account token has expired. Reconnect the GitHub account that owns it, then run the check again.`
          : `git clone failed on '${project.repositoryUrl}': the repository is private or missing. Connect the GitHub account that owns it, then run the check again.`
        : `git clone failed on branch '${branch}': ${detail}`,
    );
  }

  private buildPlan(
    project: any,
    checkType: string,
    dir: string,
  ): Plan | { skipped: string } {
    const hasPackageJson = fs.existsSync(path.join(dir, 'package.json'));
    const hasPython =
      fs.existsSync(path.join(dir, 'requirements.txt')) ||
      fs.existsSync(path.join(dir, 'pyproject.toml'));

    if (hasPackageJson) {
      let pkg: any = {};
      try {
        pkg = JSON.parse(
          fs.readFileSync(path.join(dir, 'package.json'), 'utf8'),
        );
      } catch {
        return { skipped: 'Not run: package.json is not valid JSON.' };
      }
      const scripts = pkg.scripts || {};
      const hasLock = fs.existsSync(path.join(dir, 'package-lock.json'));
      let install =
        project.installCommand || (hasLock ? 'npm ci' : 'npm install');
      if (install.trim() === 'npm ci' && !hasLock) install = 'npm install';
      if (install.trim() === 'npm ci' || install.trim() === 'npm install') {
        install = `${install.trim()} --no-audit --no-fund`;
      }

      const image = project.runtimeVersion?.includes('node')
        ? project.runtimeVersion.includes('alpine')
          ? project.runtimeVersion
          : `${project.runtimeVersion}-alpine`
        : 'node:20-alpine';

      if (checkType === 'TYPECHECK') {
        if (!fs.existsSync(path.join(dir, 'tsconfig.json'))) {
          return {
            skipped:
              'Not run: this project has no tsconfig.json, so there is no TypeScript to check.',
          };
        }
        return { image, install, command: 'npx tsc --noEmit' };
      }

      if (checkType === 'LINT') {
        const hasLintScript = typeof scripts.lint === 'string';
        const hasEslintConfig = fs
          .readdirSync(dir)
          .some(
            (f) => f.startsWith('.eslintrc') || f.startsWith('eslint.config.'),
          );
        if (!hasLintScript && !hasEslintConfig) {
          return {
            skipped:
              'Not run: this project has no lint script and no ESLint config.',
          };
        }
        return {
          image,
          install,
          command: hasLintScript
            ? 'npm run lint'
            : 'npx eslint . --max-warnings=0',
        };
      }

      if (checkType === 'UNIT_TESTS') {
        if (typeof scripts.test !== 'string') {
          return { skipped: 'Not run: this project has no test script.' };
        }
        return {
          image,
          install,
          command: 'CI=true npm test --if-present',
        };
      }

      return { skipped: `Not run: unknown check type '${checkType}'.` };
    }

    if (hasPython) {
      const install = fs.existsSync(path.join(dir, 'requirements.txt'))
        ? 'pip install -q --no-cache-dir -r requirements.txt'
        : 'pip install -q --no-cache-dir .';

      if (checkType === 'TYPECHECK') {
        return {
          image: 'python:3.12-slim',
          install,
          command: 'python -m compileall -q .',
        };
      }
      if (checkType === 'UNIT_TESTS') {
        return {
          image: 'python:3.12-slim',
          install,
          command: 'python -m pytest -q',
        };
      }
      return {
        skipped:
          'Not run: this Python project has no lint tool configured (add ruff or flake8).',
      };
    }

    return {
      skipped:
        'Not run: no package.json, requirements.txt or pyproject.toml found in the repository.',
    };
  }

  private runContainer(
    plan: Plan,
    workDir: string,
    rootDirectory?: string | null,
  ): Promise<{ code: number; output: string }> {
    const name = `semay-check-${Date.now()}`;
    const hostDir = workDir.replace(/\\/g, '/');
    const cleanRoot = (rootDirectory || '')
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');
    const workPath =
      cleanRoot && cleanRoot !== '.' ? `/tmp/work/${cleanRoot}` : '/tmp/work';
    const isPython = plan.image.startsWith('python:');
    const cacheMount = isPython
      ? 'semay_pip_cache:/root/.cache/pip'
      : 'semay_npm_cache:/root/.npm';

    // Copy source into container-native Linux filesystem (/tmp/work) so npm/pip
    // never unpacks tens of thousands of files across a Windows bind mount.
    const script = [
      'set -e',
      'mkdir -p /tmp/work',
      'cp -a /src/. /tmp/work/',
      `cd "${workPath}"`,
      plan.install,
      plan.command,
    ].join('\n');

    const args = [
      'run',
      '--rm',
      '--name',
      name,
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--pids-limit=512',
      '--memory=2048m',
      '--memory-swap=2048m',
      '--cpus=2',
      '-e',
      'CI=true',
      '-e',
      'NEXT_TELEMETRY_DISABLED=1',
      '-e',
      'NPM_CONFIG_PREFER_OFFLINE=true',
      '-e',
      'NPM_CONFIG_AUDIT=false',
      '-e',
      'NPM_CONFIG_FUND=false',
      '-v',
      `${hostDir}:/src:ro`,
      '-v',
      cacheMount,
      '-w',
      '/tmp/work',
      plan.image,
      'sh',
      '-c',
      script,
    ];

    return new Promise((resolve, reject) => {
      const child = spawn('docker', args, {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      const append = (chunk: Buffer) => {
        output += chunk.toString();
        if (output.length > 200_000) output = output.slice(-200_000);
      };
      child.stdout?.on('data', append);
      child.stderr?.on('data', append);

      const timer = setTimeout(() => {
        try {
          spawn('docker', ['rm', '-f', name], { stdio: 'ignore' });
        } catch {}
        child.kill();
        const tail = redactSecrets(output)
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean)
          .slice(-4)
          .join(' | ');
        reject(
          new Error(
            tail
              ? `Check exceeded the ${Math.round(CHECK_TIMEOUT_MS / 60000)}-minute limit (${tail}).`
              : `Check exceeded the ${Math.round(CHECK_TIMEOUT_MS / 60000)}-minute limit and was stopped.`,
          ),
        );
      }, CHECK_TIMEOUT_MS);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, output: redactSecrets(output) });
      });
    });
  }

  private summarize(
    checkType: string,
    branch: string,
    code: number,
    output: string,
  ): string {
    const label =
      checkType === 'TYPECHECK'
        ? 'TypeScript check'
        : checkType === 'LINT'
          ? 'Lint check'
          : 'Unit tests';
    const verdict = code === 0 ? 'passed' : 'failed';
    const noise =
      /^(npm notice|npm warn|added \d+ package|found \d+ vulnerabilit|up to date|> |\$ )/;
    const tail = output
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !noise.test(line))
      .slice(-LOG_TAIL_LINES)
      .join('\n');
    const head = `${label} ${verdict} on ${branch} (exit code ${code}).`;
    return (tail ? `${head}\n${tail}` : head).slice(0, MAX_SUMMARY_CHARS);
  }

  private exec(
    command: string,
    args: string[],
    cwd: string,
    env: NodeJS.ProcessEnv = process.env,
    timeoutMs = CLONE_TIMEOUT_MS,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd,
        shell: false,
        stdio: 'pipe',
        env,
      });
      let stderr = '';
      child.stderr?.on('data', (d) => {
        stderr += d.toString();
        if (stderr.length > 20_000) stderr = stderr.slice(-20_000);
      });
      child.stdout?.on('data', () => {});

      const timer = setTimeout(() => {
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
          new Error(
            `${command} did not finish within ${Math.round(timeoutMs / 1000)}s and was stopped.`,
          ),
        );
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) return resolve();
        reject(
          new Error(
            redactSecrets(
              stderr.trim().split(/\r?\n/).slice(-5).join(' ') ||
                `${command} exited with code ${code}`,
            ),
          ),
        );
      });
    });
  }
}
