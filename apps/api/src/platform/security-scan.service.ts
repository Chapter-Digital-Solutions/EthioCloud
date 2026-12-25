import { Injectable } from '@nestjs/common';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { EncryptionService } from '../common/crypto/encryption.service';
import { redactSecrets } from '../common/util/redact.util';
import { cloneProjectRepository, safeRemoveDir } from './repo-workspace.util';

export interface SecurityFindingInput {
  scanKind: string;
  severity: string;
  title: string;
  recommendation: string;
}

const SCAN_TIMEOUT_MS = 120_000;

@Injectable()
export class SecurityScanService {
  private readonly rootDir: string;

  constructor(private readonly encryption: EncryptionService) {
    this.rootDir = path.resolve(process.cwd(), 'builds', 'security-scans');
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
          title: `Trivy scan verified 0 CVEs (${targetLabel})`,
          recommendation:
            'No critical, high, or medium vulnerabilities detected by Trivy.',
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
    const name = `semay-audit-${Date.now()}`;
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
    const findings: SecurityFindingInput[] = [];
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
    if (latestImageName) {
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

    return findings;
  }
}
