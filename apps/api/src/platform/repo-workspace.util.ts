import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { EncryptionService } from '../common/crypto/encryption.service';
import { redactSecrets } from '../common/util/redact.util';

const DEFAULT_CLONE_TIMEOUT_MS = 2 * 60 * 1000;

export function makeWritableRecursive(targetPath: string) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) return;
    if (stat.isDirectory()) {
      fs.chmodSync(targetPath, 0o777);
      for (const entry of fs.readdirSync(targetPath)) {
        makeWritableRecursive(path.join(targetPath, entry));
      }
    } else {
      fs.chmodSync(targetPath, 0o666);
    }
  } catch {}
}

export function safeRemoveDir(dir: string) {
  if (!dir || !fs.existsSync(dir)) return;
  try {
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 150,
    });
  } catch {
    makeWritableRecursive(dir);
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

export function decryptGitHubToken(
  encryption: EncryptionService,
  project: any,
): string | null {
  const account = project?.owner?.accounts?.find(
    (a: any) => a.provider?.toUpperCase() === 'GITHUB',
  );
  if (!account?.accessToken) return null;
  try {
    return encryption.decrypt(account.accessToken);
  } catch {
    return null;
  }
}

export function execGit(
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = DEFAULT_CLONE_TIMEOUT_MS,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', args, {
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
          `git did not finish within ${Math.round(timeoutMs / 1000)}s and was stopped.`,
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
              `git exited with code ${code}`,
          ),
        ),
      );
    });
  });
}

export async function cloneProjectRepository(
  encryption: EncryptionService,
  project: any,
  branch: string,
  workDir: string,
  cwdDir: string,
  timeoutMs = DEFAULT_CLONE_TIMEOUT_MS,
): Promise<void> {
  const token = decryptGitHubToken(encryption, project);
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
  attempts.push({ usedToken: false, env: baseEnv });

  let tokenError: string | null = null;
  let anonymousError: string | null = null;

  for (const attempt of attempts) {
    const argSets = [
      ['clone', '--depth', '1', '-b', branch, project.repositoryUrl, workDir],
      ['clone', '--depth', '1', project.repositoryUrl, workDir],
    ];
    for (const args of argSets) {
      safeRemoveDir(workDir);
      fs.mkdirSync(workDir, { recursive: true });
      try {
        await execGit(args, cwdDir, attempt.env, timeoutMs);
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
        ? `git clone failed on '${project.repositoryUrl}': the repository is private, missing, or the connected GitHub account token has expired. Reconnect the GitHub account that owns it, then run again.`
        : `git clone failed on '${project.repositoryUrl}': the repository is private or missing. Connect the GitHub account that owns it, then run again.`
      : `git clone failed on branch '${branch}': ${detail}`,
  );
}
