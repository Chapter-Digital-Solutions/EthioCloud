import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { EncryptionService } from '../common/crypto/encryption.service';
import { redactSecrets } from '../common/util/redact.util';
import { semayBuildsDir } from './data-roots.util';
import { cloneProjectRepository, safeRemoveDir } from './repo-workspace.util';

export interface SecurityFindingInput {
  scanKind: string;
  severity: string;
  title: string;
  recommendation: string;
}

const SCAN_TIMEOUT_MS = 120_000;

/** security_audit_reports.title is VarChar(200): never emit a longer title
 *  (a long image name in a Trivy title previously overflowed the column and
 *  failed the whole scan insert). */
export function capFindingTitle(title: string): string {
  const clean = redactSecrets(title).replace(/\s+/g, ' ').trim();
  return clean.length <= 200 ? clean : `${clean.slice(0, 197)}...`;
}

function finding(f: SecurityFindingInput): SecurityFindingInput {
  return { ...f, title: capFindingTitle(f.title) };
}

const SECRET_FILE_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { label: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: 'AWS access key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/ },
  { label: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: 'Stripe live key', re: /\b[rs]k_live_[A-Za-z0-9]{16,}\b/ },
  { label: 'Google API key', re: /\bAIza[A-Za-z0-9_-]{30,}\b/ },
];
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'vendor', '.venv', '__pycache__']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|woff2?|ttf|eot|mp4|mp3|wasm|so|dll|exe|class|jar)$/i;
const ENV_EXAMPLE = /^\.env\.(example|sample|template|dist)$/i;

/**
 * Real committed-secret scan of the cloned tree (bounded walk). Reports file
 * paths and pattern labels only — never the secret value. A PASS here means
 * "no known token format / committed .env found in the scanned files", not
 * "no secrets anywhere".
 */
export function scanRepoTreeForSecrets(rootDir: string): SecurityFindingInput[] {
  const envFiles: string[] = [];
  const secretHits: string[] = [];
  let scanned = 0;
  const stack: string[] = [rootDir];
  while (stack.length > 0 && scanned < 2000) {
    const dir = stack.pop() as string;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (scanned >= 2000) break;
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(full);
        continue;
      }
      if (!entry.isFile() || entry.isSymbolicLink()) continue;
      if (/^\.env(\..+)?$/i.test(entry.name) && !ENV_EXAMPLE.test(entry.name)) {
        envFiles.push(rel);
        continue;
      }
      if (BINARY_EXT.test(entry.name)) continue;
      let stat: fs.Stats;
      try { stat = fs.statSync(full); } catch { continue; }
      if (stat.size > 256_000) continue;
      scanned += 1;
      let text: string;
      try { text = fs.readFileSync(full, 'utf8'); } catch { continue; }
      for (const { label, re } of SECRET_FILE_PATTERNS) {
        if (re.test(text)) { secretHits.push(`${rel} (${label})`); break; }
      }
    }
  }
  const findings: SecurityFindingInput[] = [];
  if (envFiles.length > 0) {
    findings.push(finding({
      scanKind: 'SECRET_SCAN', severity: 'HIGH',
      title: `Committed .env file(s) in repository: ${envFiles.slice(0, 3).join(', ')}`,
      recommendation: 'Remove .env from git history, rotate every value it contained, and keep secrets in Semay environment variables. Commit only .env.example with placeholder values.',
    }));
  }
  if (secretHits.length > 0) {
    findings.push(finding({
      scanKind: 'SECRET_SCAN', severity: 'CRITICAL',
      title: `Possible committed secret(s): ${secretHits.slice(0, 3).join(', ')}`,
      recommendation: 'Treat these credentials as leaked: revoke/rotate them now, purge them from git history, and move them to Semay environment variables. Semay does not store or display the matched values.',
    }));
  }
  if (findings.length === 0) {
    findings.push(finding({
      scanKind: 'SECRET_SCAN', severity: 'PASS',
      title: `No committed .env or known token formats found (${scanned} files scanned)`,
      recommendation: 'Pattern scan only: it cannot prove no secret exists in history, other branches, or unrecognized formats.',
    }));
  }
  return findings;
}

/** Dockerfile / lockfile hygiene from the cloned tree. */
export function scanRepoTreeConfig(rootDir: string): SecurityFindingInput[] {
  const findings: SecurityFindingInput[] = [];
  const dockerfile = ['Dockerfile', 'dockerfile'].map((n) => path.join(rootDir, n)).find((f) => fs.existsSync(f));
  if (dockerfile) {
    let text = '';
    try { text = fs.readFileSync(dockerfile, 'utf8'); } catch {}
    const users = [...text.matchAll(/^\s*USER\s+(\S+)/gim)].map((m) => m[1]);
    const lastUser = users[users.length - 1];
    if (!lastUser || /^(root|0)(:.*)?$/i.test(lastUser)) {
      findings.push(finding({
        scanKind: 'CONFIG_AUDIT', severity: 'MEDIUM',
        title: 'Dockerfile runs as root (no non-root USER)',
        recommendation: 'Add a non-root USER in the final stage so a compromised app process does not run as container root.',
      }));
    } else {
      findings.push(finding({
        scanKind: 'CONFIG_AUDIT', severity: 'PASS',
        title: `Dockerfile runs as non-root user (${lastUser})`,
        recommendation: 'No action required.',
      }));
    }
  }
  if (fs.existsSync(path.join(rootDir, 'package.json')) &&
      !['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lockb'].some((n) => fs.existsSync(path.join(rootDir, n)))) {
    findings.push(finding({
      scanKind: 'CONFIG_AUDIT', severity: 'LOW',
      title: 'No dependency lockfile committed (package.json only)',
      recommendation: 'Commit package-lock.json (or yarn/pnpm lockfile) so deploys and CVE scans resolve the exact dependency versions you tested.',
    }));
  }
  return findings;
}

/**
 * Project-config checks from fields runSecurityScan already loads
 * (domains + firewallConfig). Complements, not duplicates, the
 * firewall-enabled / unverified-domain findings in platform.service.
 */
export function scanProjectConfig(project: any): SecurityFindingInput[] {
  const findings: SecurityFindingInput[] = [];
  const domains: any[] = Array.isArray(project?.domains) ? project.domains : [];
  const tlsFailed = domains.filter((d) => d?.verified && String(d?.sslStatus || '').toUpperCase() === 'FAILED');
  if (tlsFailed.length > 0) {
    findings.push(finding({
      scanKind: 'CONFIG_AUDIT', severity: 'HIGH',
      title: `TLS provisioning failed for ${tlsFailed.map((d) => d.domain).slice(0, 3).join(', ')}`,
      recommendation: 'Visitors may see certificate errors. Re-check DNS on the Domains page and re-verify so a certificate can be issued.',
    }));
  }
  const tlsPending = domains.filter((d) => d?.verified && !['SECURED', 'LOCAL_INTERNAL', 'FAILED'].includes(String(d?.sslStatus || '').toUpperCase()));
  if (tlsPending.length > 0) {
    findings.push(finding({
      scanKind: 'CONFIG_AUDIT', severity: 'LOW',
      title: `${tlsPending.length} verified domain(s) without a secured TLS certificate yet`,
      recommendation: 'Wait for provisioning to finish or re-verify on the Domains page; until then HTTPS may not work on those domains.',
    }));
  }
  const fw = project?.firewallConfig;
  // DDoS/rate-limit toggles are stored config only — the edge does not
  // enforce them. Never recommend enabling them as protection; flag the
  // false sense of security when they are on / relied upon instead.
  if (fw?.enabled && fw?.ddosProtection === true) {
    findings.push(finding({
      scanKind: 'CONFIG_AUDIT', severity: 'LOW',
      title: 'DDoS toggle is on, but the edge does not enforce DDoS mitigation yet',
      recommendation: 'Do not rely on this toggle for protection; it is stored configuration only. IP blocking and the scanner shield are the enforced firewall rules.',
    }));
  }
  if (fw?.enabled && Number(fw?.rateLimitRpm) > 2000) {
    findings.push(finding({
      scanKind: 'CONFIG_AUDIT', severity: 'LOW',
      title: `Firewall rate limit (${fw.rateLimitRpm} req/min) is stored but not enforced at the edge yet`,
      recommendation: 'Per-path rate limiting is not active on the current Caddy build, so this value does not throttle traffic. Add rate limiting in your app for sensitive routes.',
    }));
  }
  return findings;
}

@Injectable()
export class SecurityScanService {
  private readonly rootDir: string;

  constructor(private readonly encryption: EncryptionService) {
    // Honor SEMAY_BUILDS_DIR like AppRunnerService/QualityCheckService.
    this.rootDir = path.join(semayBuildsDir(), 'security-scans');
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  private execCmd(
    command: string,
    args: string[],
    cwd?: string,
    timeoutMs = SCAN_TIMEOUT_MS,
  ): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        cwd,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (c: Buffer) => {
        stdout += c.toString();
        if (stdout.length > 500_000) stdout = stdout.slice(-500_000);
      });
      child.stderr?.on('data', (c: Buffer) => {
        stderr += c.toString();
        if (stderr.length > 100_000) stderr = stderr.slice(-100_000);
      });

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
        resolve({
          code: 124,
          stdout,
          stderr: stderr || `${command} timed out`,
        });
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        resolve({ code: 127, stdout, stderr: err.message });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({
          code: code ?? 1,
          stdout,
          stderr: redactSecrets(stderr),
        });
      });
    });
  }

  private async hasLocalTrivyCli(): Promise<boolean> {
    const res = await this.execCmd('trivy', ['--version'], undefined, 5000);
    return res.code === 0;
  }

  private parseTrivyReport(
    rawJson: string,
    targetLabel: string,
  ): SecurityFindingInput | null {
    try {
      const parsed = JSON.parse(rawJson);
      const results: any[] = Array.isArray(parsed?.Results)
        ? parsed.Results
        : [];
      const vulns: Array<{
        id: string;
        pkg: string;
        severity: string;
        fixed?: string;
      }> = [];
      for (const r of results) {
        for (const v of r?.Vulnerabilities || []) {
          vulns.push({
            id: String(v?.VulnerabilityID || ''),
            pkg: String(v?.PkgName || ''),
            severity: String(v?.Severity || 'UNKNOWN').toUpperCase(),
            fixed: v?.FixedVersion ? String(v.FixedVersion) : undefined,
          });
        }
      }
      if (vulns.length === 0) {
        return {
          scanKind: 'IMAGE_CVE_SCAN',
          severity: 'PASS',
          title: `Trivy found 0 critical/high/medium CVEs (${targetLabel})`,
          recommendation:
            'Low-severity advisories are excluded from this scan; this is not a claim of zero vulnerabilities.',
        };
      }
      const counts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
      for (const v of vulns) {
        if (v.severity in counts) counts[v.severity as keyof typeof counts]++;
      }
      const topSeverity =
        counts.CRITICAL > 0
          ? 'CRITICAL'
          : counts.HIGH > 0
            ? 'HIGH'
            : counts.MEDIUM > 0
              ? 'MEDIUM'
              : 'LOW';
      const order = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 } as Record<
        string,
        number
      >;
      const sample = vulns
        .sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9))
        .slice(0, 5)
        .map((v) => `${v.id} (${v.pkg}${v.fixed ? ` -> ${v.fixed}` : ''})`);
      return {
        scanKind: 'IMAGE_CVE_SCAN',
        severity: topSeverity,
        title: `Trivy: ${counts.CRITICAL} critical, ${counts.HIGH} high, ${counts.MEDIUM} medium (${targetLabel})`,
        recommendation: `Top advisories: ${sample.join('; ')}. Rebuild with patched base image or dependencies.`,
      };
    } catch {
      return null;
    }
  }

  private async runNpmAuditInContainer(
    scanDir: string,
  ): Promise<SecurityFindingInput> {
    const hostDir = scanDir.replace(/\\/g, '/');
    const name = `semay-audit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const hasLock =
      fs.existsSync(path.join(scanDir, 'package-lock.json')) ||
      fs.existsSync(path.join(scanDir, 'npm-shrinkwrap.json'));

    const script = hasLock
      ? [
          'mkdir -p /tmp/work',
          'cp /src/package.json /tmp/work/package.json',
          'cp /src/package-lock.json /tmp/work/package-lock.json 2>/dev/null || cp /src/npm-shrinkwrap.json /tmp/work/npm-shrinkwrap.json 2>/dev/null || true',
          'cd /tmp/work',
          'npm audit --omit=dev --json',
        ].join(' && ')
      : [
          'mkdir -p /tmp/work',
          'cp /src/package.json /tmp/work/package.json',
          'cd /tmp/work',
          'npm install --package-lock-only --ignore-scripts --no-audit --no-fund >/dev/null 2>&1',
          'npm audit --omit=dev --json',
        ].join(' && ');

    const res = await this.execCmd(
      'docker',
      [
        'run',
        '--rm',
        '--name',
        name,
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        '--pids-limit=256',
        '--memory=1024m',
        '--memory-swap=1024m',
        '--cpus=1',
        '-v',
        `${hostDir}:/src:ro`,
        'node:20-alpine',
        'sh',
        '-c',
        script,
      ],
      undefined,
      SCAN_TIMEOUT_MS,
    );

    let report: any = null;
    try {
      const jsonStart = res.stdout.indexOf('{');
      if (jsonStart >= 0) {
        report = JSON.parse(res.stdout.slice(jsonStart));
      }
    } catch {}

    if (!report || report.error) {
      const detail =
        report?.error?.summary ||
        redactSecrets(
          res.stderr || res.stdout || `exit code ${res.code}`,
        ).trim();
      return {
        scanKind: 'CVE_SCAN',
        severity: 'INFO',
        title: 'npm audit could not complete dependency advisory lookup',
        recommendation: `${detail.slice(0, 320)}. Ensure Docker is running with npm registry network connectivity.`,
      };
    }

    const vulns = report?.metadata?.vulnerabilities || {};
    const critical = Number(vulns.critical || 0);
    const high = Number(vulns.high || 0);
    const moderate = Number(vulns.moderate || 0);
    const low = Number(vulns.low || 0);
    const total = Number(vulns.total || critical + high + moderate + low);

    if (total === 0) {
      const totalDeps = Number(report?.metadata?.dependencies?.total || 0);
      return {
        scanKind: 'CVE_SCAN',
        severity: 'PASS',
        title: 'npm audit verified 0 known dependency vulnerabilities',
        recommendation:
          totalDeps > 0
            ? `Scanned ${totalDeps} packages via npm advisory database.`
            : 'No vulnerable production dependencies found in lockfile.',
      };
    }

    const severity =
      critical > 0
        ? 'CRITICAL'
        : high > 0
          ? 'HIGH'
          : moderate > 0
            ? 'MEDIUM'
            : 'LOW';

    const rank: Record<string, number> = {
      critical: 0,
      high: 1,
      moderate: 2,
      low: 3,
      info: 4,
    };
    const entries: Array<{
      name?: string;
      severity?: string;
      fixAvailable?: boolean | { name?: string; version?: string };
    }> = Object.values(report?.vulnerabilities || {});
    const topPkgs = entries
      .filter((e) => e?.name)
      .sort(
        (a, b) =>
          (rank[(a.severity || '').toLowerCase()] ?? 9) -
          (rank[(b.severity || '').toLowerCase()] ?? 9),
      )
      .slice(0, 6)
      .map(
        (e) => `${e.name} (${String(e.severity || 'unknown').toUpperCase()})`,
      );

    return {
      scanKind: 'CVE_SCAN',
      severity,
      title: `npm audit: ${critical} critical, ${high} high, ${moderate} moderate, ${low} low (${total} total)`,
      recommendation:
        topPkgs.length > 0
          ? `Affected packages: ${topPkgs.join(', ')}. Run npm audit fix or upgrade affected dependencies.`
          : 'Run npm audit locally and upgrade affected packages.',
    };
  }

  async scanProjectDependenciesAndImage(
    project: any,
    latestImageName?: string | null,
  ): Promise<SecurityFindingInput[]> {
    const findings: SecurityFindingInput[] = [...scanProjectConfig(project)];
    const trivyAvailable = await this.hasLocalTrivyCli();

    // 1. Source lockfile / manifest CVE scan
    if (project.repositoryUrl) {
      const workDir = path.resolve(
        this.rootDir,
        `${project.id}-${Date.now()}`.replace(/[^a-zA-Z0-9_-]/g, ''),
      );
      fs.mkdirSync(workDir, { recursive: true });
      try {
        await cloneProjectRepository(
          this.encryption,
          project,
          project.branch || 'main',
          workDir,
          this.rootDir,
        );
        safeRemoveDir(path.join(workDir, '.git'));

        const scanDir = project.rootDirectory
          ? path.resolve(workDir, project.rootDirectory)
          : workDir;

        if (fs.existsSync(scanDir) && scanDir.startsWith(workDir)) {
          findings.push(...scanRepoTreeForSecrets(workDir));
          findings.push(...scanRepoTreeConfig(scanDir));
        }
        if (!scanDir.startsWith(workDir) || !fs.existsSync(scanDir)) {
          findings.push({
            scanKind: 'CVE_SCAN',
            severity: 'INFO',
            title: 'Dependency CVE scan skipped: rootDirectory not found',
            recommendation: `Configured rootDirectory '${project.rootDirectory}' does not exist in '${project.branch || 'main'}'.`,
          });
        } else if (fs.existsSync(path.join(scanDir, 'package.json'))) {
          findings.push(await this.runNpmAuditInContainer(scanDir));
        } else if (trivyAvailable) {
          const fsScan = await this.execCmd(
            'trivy',
            [
              'fs',
              '--format',
              'json',
              '--quiet',
              '--no-progress',
              '--scanners',
              'vuln',
              '--severity',
              'CRITICAL,HIGH,MEDIUM',
              scanDir,
            ],
            workDir,
          );
          const parsed =
            fsScan.stdout.trim() &&
            this.parseTrivyReport(fsScan.stdout, 'repository manifest');
          if (parsed) {
            findings.push(parsed);
          } else {
            findings.push({
              scanKind: 'CVE_SCAN',
              severity: 'INFO',
              title: 'Trivy filesystem CVE scan did not return results',
              recommendation: redactSecrets(
                fsScan.stderr || `exit ${fsScan.code}`,
              ).slice(0, 300),
            });
          }
        } else {
          findings.push({
            scanKind: 'CVE_SCAN',
            severity: 'INFO',
            title: `No package.json lockfile found (${project.framework || 'custom'})`,
            recommendation:
              'Install Trivy CLI on the host runner to scan Python, Go, Java, PHP, or .NET manifests for CVEs.',
          });
        }
      } catch (err: any) {
        findings.push({
          scanKind: 'CVE_SCAN',
          severity: 'INFO',
          title: 'Dependency CVE scan could not clone repository',
          recommendation: redactSecrets(err?.message || String(err)).slice(
            0,
            320,
          ),
        });
      } finally {
        safeRemoveDir(workDir);
      }
    } else {
      findings.push({
        scanKind: 'CVE_SCAN',
        severity: 'INFO',
        title: 'Source dependency CVE scan skipped (no Git repository linked)',
        recommendation:
          'Link a Git repository or configure Trivy image scanning for archive deployments.',
      });
    }

    // 2. Built container image Trivy CVE scan
    if (
      latestImageName &&
      !/^[a-z0-9][a-z0-9._\/-]{0,120}(:[a-zA-Z0-9][a-zA-Z0-9._-]{0,60})?$/.test(
        latestImageName,
      )
    ) {
      findings.push({
        scanKind: 'IMAGE_CVE_SCAN',
        severity: 'INFO',
        title: 'Container image scan skipped: unrecognized image name',
        recommendation: 'Redeploy the project so a standard image name is recorded.',
      });
    } else if (latestImageName) {
      if (trivyAvailable) {
        const imgScan = await this.execCmd(
          'trivy',
          [
            'image',
            '--format',
            'json',
            '--quiet',
            '--no-progress',
            '--severity',
            'CRITICAL,HIGH,MEDIUM',
            latestImageName,
          ],
          undefined,
          SCAN_TIMEOUT_MS,
        );
        const parsed =
          imgScan.stdout.trim() &&
          this.parseTrivyReport(imgScan.stdout, latestImageName);
        findings.push(
          parsed || {
            scanKind: 'IMAGE_CVE_SCAN',
            severity: 'INFO',
            title: `Trivy container scan incomplete (${latestImageName})`,
            recommendation:
              redactSecrets(imgScan.stderr || `exit ${imgScan.code}`).slice(
                0,
                300,
              ) ||
              'Verify local Docker image exists and Trivy vulnerability DB can be updated.',
          },
        );
      } else {
        findings.push({
          scanKind: 'IMAGE_CVE_SCAN',
          severity: 'INFO',
          title: `Container OS CVE scan requires Trivy CLI (${latestImageName})`,
          recommendation:
            'Install Trivy on the runner (`trivy image`) to scan OS packages and binary layers in built Docker images.',
        });
      }
    }

    return findings.map(finding);
  }
}
