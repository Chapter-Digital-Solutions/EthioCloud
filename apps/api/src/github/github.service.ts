import {
  BadRequestException,
  Injectable,
  Logger,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { EncryptionService } from '../common/crypto/encryption.service';
import {
  detectMonorepoServices,
  isMonorepo,
} from './monorepo-detect';
import {
  consoleDeploymentUrl,
  reportDeploymentToGithub,
} from '../deployments/github-linkback';

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(
    private prisma: PrismaService,
    private deploymentsService: DeploymentsService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

  /**
   * Strict owner/repo validation. The value is interpolated into
   * api.github.com paths with the user's OAuth token, so anything else
   * (traversal, extra segments, query strings) is rejected outright.
   */
  private parseRepoFullName(repoFullName: string): string {
    const clean = (repoFullName || '')
      .trim()
      .replace(/^https:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/\/+$/, '');
    if (
      !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(clean) ||
      clean.includes('..')
    ) {
      throw new BadRequestException(
        'Repository must be in owner/repo format.',
      );
    }
    return clean;
  }

  private decryptAccessToken(token?: string | null): string | null {
    if (!token) return null;
    return this.encryption ? this.encryption.decrypt(token) : token;
  }

  async getRepositories(userId: string) {
    const oauthAccount = await this.prisma.oAuthAccount.findFirst({
      where: {
        userId,
        provider: 'GITHUB',
      },
    });

    const accessToken = this.decryptAccessToken(oauthAccount?.accessToken);
    if (accessToken) {
      try {
        const headers = {
          Authorization: `Bearer ${accessToken}`,
          'User-Agent': 'Semay-App',
          Accept: 'application/vnd.github.v3+json',
        };
        const allRepos: any[] = [];
        let response: Response | null = null;
        for (let page = 1; page <= 5; page++) {
          response = await fetch(
            `https://api.github.com/user/repos?sort=updated&per_page=100&page=${page}`,
            { headers },
          );
          if (!response.ok) break;
          const batch = await response.json();
          if (!Array.isArray(batch) || batch.length === 0) break;
          allRepos.push(...batch);
          if (batch.length < 100) break;
        }

        if (response?.ok) {
          const repos = allRepos;
          const mappedRepos = repos.map((repo: any) => ({
            id: repo.id.toString(),
            name: repo.name,
            fullName: repo.full_name,
            url: repo.html_url,
            defaultBranch: repo.default_branch || 'main',
            description: repo.description || '',
            updatedAt: repo.updated_at,
            isPrivate: repo.private,
          }));

          return {
            connected: true,
            repositories: mappedRepos,
          };
        } else if (response) {
          this.logger.warn(
            `GitHub API returned status ${response.status} for user ${userId}`,
          );
          if (response.status === 401 || response.status === 403) {
            // The saved GitHub token is no longer valid (revoked or expired).
            // The user must re-link GitHub to list repositories again.
            return {
              connected: false,
              needsReconnect: true,
              repositories: [],
            };
          }
        }
      } catch (error) {
        this.logger.error(
          `Failed to fetch GitHub repos for user ${userId}`,
          error,
        );
      }
    }

    return {
      connected: false,
      needsReconnect: false,
      repositories: [],
    };
  }

  async getBranches(userId: string, repoFullName: string): Promise<string[]> {
    const oauthAccount = await this.prisma.oAuthAccount.findFirst({
      where: { userId, provider: 'GITHUB' },
    });

    const headers: Record<string, string> = {
      'User-Agent': 'Semay-App',
      Accept: 'application/vnd.github.v3+json',
    };
    const branchToken = this.decryptAccessToken(oauthAccount?.accessToken);
    if (branchToken) {
      headers.Authorization = `Bearer ${branchToken}`;
    }

    const cleanRepo = this.parseRepoFullName(repoFullName);
    try {
      const response = await fetch(
        `https://api.github.com/repos/${cleanRepo}/branches?per_page=100`,
        { headers },
      );
      if (response.ok) {
        const branches = await response.json();
        return branches.map((b: any) => b.name);
      }
      this.logger.warn(
        `GitHub branches request failed (${response.status}) for ${cleanRepo}`,
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to fetch branches for ${repoFullName}: ${err.message}`,
      );
    }

    // Honest empty result; never invent branch names.
    return [];
  }

  async detectFramework(userId: string, repoFullName: string) {
    const oauthAccount = await this.prisma.oAuthAccount.findFirst({
      where: { userId, provider: 'GITHUB' },
    });

    const headers: Record<string, string> = {
      'User-Agent': 'Semay-App',
      Accept: 'application/vnd.github.v3+json',
    };
    const branchToken = this.decryptAccessToken(oauthAccount?.accessToken);
    if (branchToken) {
      headers.Authorization = `Bearer ${branchToken}`;
    }

    const cleanRepo = this.parseRepoFullName(repoFullName);
    try {
      const response = await fetch(
        `https://api.github.com/repos/${cleanRepo}/contents`,
        { headers },
      );
      if (response.ok) {
        const files: Array<{ name: string; type: string }> =
          await response.json();
        const names = files.map((f) => f.name.toLowerCase());

        // 1. Next.js
        if (names.some((f) => f.startsWith('next.config.'))) {
          return {
            framework: 'nextjs',
            appType: 'FULLSTACK_SSR',
            buildCommand: 'npm run build',
            installCommand: 'npm install',
            startCommand: 'npm start',
            outputDirectory: '.next',
            runtimeVersion: 'node:20',
          };
        }

        // 2. Angular
        if (names.includes('angular.json')) {
          return {
            framework: 'angular',
            appType: 'FRONTEND_STATIC',
            buildCommand: 'npm run build',
            installCommand: 'npm install',
            startCommand: '',
            outputDirectory: 'dist',
            runtimeVersion: 'node:20',
          };
        }

        // 3. NestJS
        if (names.includes('nest-cli.json')) {
          return {
            framework: 'nestjs',
            appType: 'BACKEND',
            buildCommand: 'npm run build',
            installCommand: 'npm install',
            startCommand: 'npm run start:prod',
            outputDirectory: 'dist',
            runtimeVersion: 'node:20',
          };
        }

        // 4. Vite (React or Vue)
        if (names.some((f) => f.startsWith('vite.config.'))) {
          return {
            framework: 'vite',
            appType: 'FRONTEND_STATIC',
            buildCommand: 'npm run build',
            installCommand: 'npm install',
            startCommand: '',
            outputDirectory: 'dist',
            runtimeVersion: 'node:20',
          };
        }

        // 5. PHP / Laravel
        if (
          names.includes('artisan') ||
          names.includes('composer.json') ||
          names.includes('index.php')
        ) {
          let isLaravel = names.includes('artisan');
          let phpVer = 'php:8.3';
          if (names.includes('composer.json')) {
            try {
              const compRes = await fetch(
                `https://api.github.com/repos/${cleanRepo}/contents/composer.json`,
                { headers },
              );
              if (compRes.ok) {
                const compObj = await compRes.json();
                const comp = JSON.parse(
                  Buffer.from(compObj.content, 'base64').toString('utf8'),
                );
                if (comp?.require?.['laravel/framework']) isLaravel = true;
                const reqPhp = String(comp?.require?.php || '');
                if (reqPhp.includes('8.4')) phpVer = 'php:8.4';
                else if (reqPhp.includes('8.2')) phpVer = 'php:8.2';
              }
            } catch {}
          }
          return {
            framework: isLaravel ? 'laravel' : 'php',
            appType: 'BACKEND',
            buildCommand: '',
            installCommand: names.includes('composer.json')
              ? 'composer install --no-dev --optimize-autoloader --no-interaction'
              : '',
            startCommand: '',
            outputDirectory: names.includes('public') ? 'public' : '.',
            runtimeVersion: phpVer,
          };
        }

        // 6. Java (Spring Boot / Maven / Gradle)
        if (
          names.includes('pom.xml') ||
          names.includes('build.gradle') ||
          names.includes('build.gradle.kts')
        ) {
          let isSpring = false;
          let javaVer = 'java:21';
          const buildFile = names.includes('pom.xml')
            ? 'pom.xml'
            : names.includes('build.gradle')
              ? 'build.gradle'
              : 'build.gradle.kts';
          try {
            const bRes = await fetch(
              `https://api.github.com/repos/${cleanRepo}/contents/${buildFile}`,
              { headers },
            );
            if (bRes.ok) {
              const bObj = await bRes.json();
              const text = Buffer.from(bObj.content, 'base64').toString('utf8');
              if (/spring-boot/i.test(text)) isSpring = true;
              if (/17/.test(text) && !/21/.test(text)) javaVer = 'java:17';
            }
          } catch {}
          return {
            framework: isSpring ? 'springboot' : 'java',
            appType: 'BACKEND',
            buildCommand:
              buildFile === 'pom.xml'
                ? names.includes('mvnw')
                  ? './mvnw -B -DskipTests clean package'
                  : 'mvn -B -DskipTests clean package'
                : names.includes('gradlew')
                  ? './gradlew --no-daemon bootJar'
                  : 'gradle --no-daemon build -x test',
            installCommand: '',
            startCommand: '',
            outputDirectory: '',
            runtimeVersion: javaVer,
          };
        }

        // 7. Go
        if (names.includes('go.mod') || names.includes('main.go')) {
          return {
            framework: 'go',
            appType: 'BACKEND',
            buildCommand:
              'CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/server .',
            installCommand: names.includes('go.mod') ? 'go mod download' : '',
            startCommand: '/app/server',
            outputDirectory: '',
            runtimeVersion: 'go:1.23',
          };
        }

        // 8. .NET / ASP.NET Core
        if (
          names.some(
            (n) =>
              n.endsWith('.csproj') ||
              n.endsWith('.fsproj') ||
              n.endsWith('.sln'),
          )
        ) {
          return {
            framework: 'dotnet',
            appType: 'BACKEND',
            buildCommand:
              'dotnet publish -c Release -o /app/publish --no-restore',
            installCommand: 'dotnet restore',
            startCommand: '',
            outputDirectory: '',
            runtimeVersion: 'dotnet:8.0',
          };
        }

        // 9. Django
        if (names.includes('manage.py')) {
          return {
            framework: 'django',
            appType: 'BACKEND',
            buildCommand:
              'if [ -f requirements.txt ]; then pip install -r requirements.txt; fi',
            installCommand: 'pip install -r requirements.txt',
            startCommand: 'python manage.py runserver 0.0.0.0:3000',
            outputDirectory: '',
            runtimeVersion: 'python:3.11',
          };
        }

        // 6. FastAPI / Python
        if (
          names.includes('requirements.txt') ||
          names.includes('main.py') ||
          names.includes('app.py')
        ) {
          return {
            framework: 'fastapi',
            appType: 'BACKEND',
            buildCommand: 'pip install -r requirements.txt',
            installCommand: 'pip install -r requirements.txt',
            startCommand: 'uvicorn main:app --host 0.0.0.0 --port 3000',
            outputDirectory: '',
            runtimeVersion: 'python:3.11',
          };
        }

        // 7. package.json inspection (Express, Vue, React, Node.js)
        if (names.includes('package.json')) {
          try {
            const pkgRes = await fetch(
              `https://api.github.com/repos/${cleanRepo}/contents/package.json`,
              { headers },
            );
            if (pkgRes.ok) {
              const pkgObj = await pkgRes.json();
              const content = Buffer.from(pkgObj.content, 'base64').toString(
                'utf8',
              );
              const pkg = JSON.parse(content);
              const deps = {
                ...(pkg.dependencies || {}),
                ...(pkg.devDependencies || {}),
              };

              if (deps['@nestjs/core']) {
                return {
                  framework: 'nestjs',
                  appType: 'BACKEND',
                  buildCommand: 'npm run build',
                  installCommand: 'npm install',
                  startCommand: 'npm run start:prod',
                  outputDirectory: 'dist',
                  runtimeVersion: 'node:20',
                };
              }
              if (deps['next']) {
                return {
                  framework: 'nextjs',
                  appType: 'FULLSTACK_SSR',
                  buildCommand: 'npm run build',
                  installCommand: 'npm install',
                  startCommand: 'npm start',
                  outputDirectory: '.next',
                  runtimeVersion: 'node:20',
                };
              }
              if (deps['vue']) {
                return {
                  framework: 'vue',
                  appType: 'FRONTEND_STATIC',
                  buildCommand: 'npm run build',
                  installCommand: 'npm install',
                  startCommand: '',
                  outputDirectory: 'dist',
                  runtimeVersion: 'node:20',
                };
              }
              if (deps['react']) {
                return {
                  framework: 'react',
                  appType: 'FRONTEND_STATIC',
                  buildCommand: 'npm run build',
                  installCommand: 'npm install',
                  startCommand: '',
                  outputDirectory: 'dist',
                  runtimeVersion: 'node:20',
                };
              }
              if (deps['express']) {
                return {
                  framework: 'express',
                  appType: 'BACKEND',
                  buildCommand: pkg.scripts?.build ? 'npm run build' : '',
                  installCommand: 'npm install',
                  startCommand: pkg.scripts?.start
                    ? 'npm start'
                    : 'node index.js',
                  outputDirectory: '',
                  runtimeVersion: 'node:20',
                };
              }
            }
          } catch {}

          return {
            framework: 'nodejs',
            appType: 'BACKEND',
            buildCommand: 'npm run build',
            installCommand: 'npm install',
            startCommand: 'npm start',
            outputDirectory: 'dist',
            runtimeVersion: 'node:20',
          };
        }

        // 8. Static website (HTML/CSS/JS)
        if (names.includes('index.html')) {
          return {
            framework: 'static',
            appType: 'FRONTEND_STATIC',
            buildCommand: '',
            installCommand: '',
            startCommand: '',
            outputDirectory: '.',
            runtimeVersion: 'node:20',
          };
        }
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to inspect framework for ${repoFullName}: ${err.message}`,
      );
    }

    return null;
  }

  /**
   * Detect frontend+backend services inside one repository (monorepo).
   * Uses the recursive git-trees API with the user's token when linked;
   * public repos work unauthenticated. A truncated tree is reported, not
   * silently treated as complete.
   */
  async detectMonorepo(userId: string, repoFullName: string, branch?: string) {
    const cleanRepo = this.parseRepoFullName(repoFullName);
    const oauthAccount = await this.prisma.oAuthAccount.findFirst({
      where: { userId, provider: 'GITHUB' },
    });
    const headers: Record<string, string> = {
      'User-Agent': 'Semay-App',
      Accept: 'application/vnd.github+json',
    };
    const token = this.decryptAccessToken(oauthAccount?.accessToken);
    if (token) headers.Authorization = `Bearer ${token}`;

    const ref = (branch || 'HEAD').trim();
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(ref) || ref.includes('..')) {
      throw new BadRequestException('Invalid branch name.');
    }
    const treeUrl = `https://api.github.com/repos/${cleanRepo}/git/trees/${encodeURIComponent(ref)}?recursive=1`;
    const publicHeaders = {
      'User-Agent': 'Semay-App',
      Accept: 'application/vnd.github+json',
    };
    const fetchTree = (withAuth: boolean) =>
      fetch(treeUrl, {
        headers: withAuth ? headers : publicHeaders,
      });

    let response: Response;
    try {
      response = await fetchTree(Boolean(token));
      // A saved GitHub token that was revoked or expired makes GitHub return
      // 401 even for public repos. Retry once without auth so public repos work,
      // and only fail when GitHub rejects the anonymous request too.
      if (
        !response.ok &&
        token &&
        (response.status === 401 || response.status === 403)
      ) {
        this.logger.warn(
          `GitHub token for user ${userId} was rejected (HTTP ${response.status}) while listing ${cleanRepo}; retrying without auth.`,
        );
        response = await fetchTree(false);
      }
    } catch (err: any) {
      throw new BadRequestException(
        `Could not reach GitHub to inspect ${cleanRepo}: ${err.message}`,
      );
    }
    if (!response.ok) {
      throw new BadRequestException(
        response.status === 404
          ? `Repository ${cleanRepo} not found (or it is private and GitHub is not linked with access to it).`
          : response.status === 401 || response.status === 403
            ? `GitHub rejected the request for ${cleanRepo} (HTTP ${response.status}). Reconnect GitHub in Settings, or check that the repository is public and the branch exists.`
            : `GitHub could not list ${cleanRepo} (HTTP ${response.status}).`,
      );
    }
    const tree = await response.json();
    const paths = (Array.isArray(tree?.tree) ? tree.tree : [])
      .filter((entry: any) => entry?.type === 'blob')
      .map((entry: any) => String(entry.path || ''));
    const services = detectMonorepoServices(paths);
    return {
      repository: cleanRepo,
      branch: ref === 'HEAD' ? null : ref,
      isMonorepo: isMonorepo(services),
      truncated: Boolean(tree?.truncated),
      services,
    };
  }

  /**
   * Owner-token lookup for link-back. The webhook itself is authenticated
   * by signature; the token only authorizes posting status/comments back.
   */
  private async ownerGithubToken(project: any): Promise<string | null> {
    try {
      const owner = await this.prisma.user?.findUnique?.({
        where: { id: project.ownerId },
        select: {
          accounts: {
            where: { provider: 'GITHUB' },
            select: { accessToken: true },
          },
        },
      });
      const token = (owner as any)?.accounts?.[0]?.accessToken;
      return token ? this.decryptAccessToken(token) : null;
    } catch {
      return null;
    }
  }

  private async reportPending(input: {
    project: any;
    repoFullName: string;
    commitSha: string;
    environment: 'PRODUCTION' | 'PREVIEW';
    prNumber?: number;
    deploymentId: string;
  }): Promise<void> {
    const token = await this.ownerGithubToken(input.project);
    if (!token) return;
    await reportDeploymentToGithub({
      token,
      target: {
        repoFullName: input.repoFullName,
        commitSha: input.commitSha,
        environment: input.environment,
        prNumber: input.prNumber,
        projectId: input.project.id,
        projectName: input.project.name,
      },
      state: 'pending',
      description:
        input.environment === 'PREVIEW'
          ? 'Semay preview building…'
          : 'Semay production deployment building…',
      targetUrl: consoleDeploymentUrl(input.project.id, input.deploymentId),
    }).catch(() => null);
  }

  async handleWebhook(
    event: string,
    payload: any,
    signature?: string,
    rawBody?: Buffer | string,
    deliveryId?: string,
  ) {
    if (event === 'ping') {
      this.logger.log(
        `Received GitHub ping for repository: ${payload?.repository?.full_name}`,
      );
      return {
        success: true,
        message: 'Pong! Webhook configured successfully.',
      };
    }

    if (event !== 'push' && event !== 'pull_request') {
      this.logger.log(`Ignoring unsupported GitHub event: ${event}`);
      return { success: true, message: `Event ${event} ignored` };
    }

    const repoUrl = payload?.repository?.html_url || payload?.repository?.url;
    const repoFullName = payload?.repository?.full_name;
    const repoName = payload?.repository?.name;

    const normalizeRepoUrl = (raw?: string | null) =>
      (raw || '')
        .trim()
        .replace(/\.git$/i, '')
        .replace(/\/+$/, '')
        .toLowerCase();

    const normalizedRepoUrl = normalizeRepoUrl(repoUrl);
    // Only exact github.com repository URLs may match. No project-name
    // fallback: names are guessable and must never route a webhook.
    const canonicalUrls = repoFullName
      ? [
          `https://github.com/${String(repoFullName).toLowerCase()}`,
          `https://github.com/${String(repoFullName).toLowerCase()}.git`,
        ]
      : [];
    const orFilters = [
      ...canonicalUrls.map((u) => ({ repositoryUrl: u })),
      // Broad fetch for legacy mixed-case stored URLs; the strict canonical
      // filter below is what actually authorizes a match.
      ...(repoFullName
        ? [
            {
              repositoryUrl: {
                endsWith: `/${repoFullName}`,
                mode: 'insensitive',
              },
            },
            {
              repositoryUrl: {
                endsWith: `/${repoFullName}.git`,
                mode: 'insensitive',
              },
            },
          ]
        : []),
    ] as any;
    if (orFilters.length === 0) {
      return {
        success: false,
        message: 'No project connected to this repository on Semay.',
      };
    }

    const candidates =
      typeof this.prisma.project.findMany === 'function'
        ? await this.prisma.project.findMany({ where: { OR: orFilters } })
        : (() => Promise.resolve([] as any[]))();

    let allCandidates = await candidates;
    if (
      allCandidates.length === 0 &&
      typeof this.prisma.project.findFirst === 'function'
    ) {
      const single = await this.prisma.project.findFirst({
        where: { OR: orFilters },
      });
      if (single) allCandidates = [single];
    }

    const projects = allCandidates.filter((p) => {
      const norm = normalizeRepoUrl(p.repositoryUrl);
      return canonicalUrls.includes(norm);
    });

    if (projects.length === 0) {
      this.logger.warn(
        `No matching Semay project found for repo ${repoFullName || repoUrl}`,
      );
      return {
        success: false,
        message: 'No project connected to this repository on Semay.',
      };
    }

    const payloadToVerify =
      rawBody !== undefined ? rawBody : JSON.stringify(payload);
    const verifySecret = (secret: string): boolean => {
      if (!signature || !signature.startsWith('sha256=')) {
        return false;
      }
      const expected =
        'sha256=' +
        crypto
          .createHmac('sha256', secret)
          .update(payloadToVerify)
          .digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      return (
        sigBuf.length === expBuf.length &&
        crypto.timingSafeEqual(sigBuf, expBuf)
      );
    };

    // Fail closed: every matched project must have a verifiable secret.
    // An unsigned webhook must never trigger a deployment.
    if (!signature || !signature.startsWith('sha256=')) {
      throw new ForbiddenException(
        'Missing GitHub webhook signature (X-Hub-Signature-256).',
      );
    }

    const verifiedProjects = projects.filter((p) => {
      const secret = p.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET;
      return Boolean(secret) && verifySecret(secret as string);
    });

    if (verifiedProjects.length === 0) {
      throw new ForbiddenException('Invalid GitHub webhook signature.');
    }

    // Replay protection: a verified delivery id may trigger deploys once.
    // Recorded only AFTER signature verification so an attacker cannot
    // burn a legitimate delivery id with an unsigned request.
    if (deliveryId && /^[A-Za-z0-9-]{8,150}$/.test(deliveryId)) {
      try {
        await (this.prisma as any).webhookDelivery?.create({
          data: { provider: 'github', deliveryId, event },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          return {
            success: true,
            message: 'Duplicate GitHub delivery ignored.',
          };
        }
        // Dedupe storage unavailable: fail closed rather than deploy twice.
        throw new ForbiddenException(
          'Webhook replay check unavailable; delivery not processed.',
        );
      }
    }

    if (event === 'push') {
      const ref = payload?.ref || ''; // e.g., 'refs/heads/main'
      if (!ref.startsWith('refs/heads/')) {
        return { success: true, message: `Ref ${ref} ignored (not a branch).` };
      }
      const branch = ref.replace('refs/heads/', '');
      const headCommit = payload?.head_commit || payload?.commits?.[0];

      const commitHash = (
        headCommit?.id ||
        payload?.after ||
        ''
      ).substring(0, 40);
      if (!/^[0-9a-f]{7,40}$/i.test(commitHash)) {
        return {
          success: false,
          message: 'Push event missing a valid head commit; not deploying.',
        };
      }
      const commitMessage = headCommit?.message || `GitHub push to ${branch}`;
      const author =
        headCommit?.author?.name || payload?.pusher?.name || 'GitHub';

      const triggered: Array<{
        projectId: string;
        projectName: string;
        deploymentId: string;
        environment: string;
      }> = [];
      const skipped: Array<{ projectName: string; reason: string }> = [];
      for (const project of verifiedProjects) {
        if (project.archivedAt || project.status === 'ARCHIVED') {
          this.logger.log(
            `Skipping archived project '${project.name}' for GitHub push event on ${repoFullName}.`,
          );
          continue;
        }
        const isProduction = branch === (project.branch || 'main');
        const environment = isProduction ? 'PRODUCTION' : 'PREVIEW';

        this.logger.log(
          `Received GitHub push event for repo ${repoFullName} -> project '${project.name}' on branch ${branch} (${commitHash.substring(0, 8)}) [${environment}]`,
        );

        // One service hitting a quota (e.g. preview cap) must not block
        // its monorepo siblings from deploying.
        try {
          const deployment = await this.deploymentsService.triggerDeployment(
            project.id,
            {
              branch,
              commitHash,
              commitMessage: `${commitMessage} (by ${author})`,
              environment,
            },
          );
          triggered.push({
            projectId: project.id,
            projectName: project.name,
            deploymentId: deployment.id,
            environment,
          });
          if (repoFullName) {
            void this.reportPending({
              project,
              repoFullName,
              commitSha: commitHash,
              environment: environment as 'PRODUCTION' | 'PREVIEW',
              deploymentId: deployment.id,
            });
          }
        } catch (err: any) {
          skipped.push({
            projectName: project.name,
            reason: String(err?.message || err).slice(0, 300),
          });
          this.logger.warn(
            `Push deployment skipped for '${project.name}': ${err?.message || err}`,
          );
        }
      }

      return {
        success: triggered.length > 0,
        message:
          triggered.length === 1
            ? `Automatic ${triggered[0].environment} deployment queued for project '${triggered[0].projectName}' on branch '${branch}'`
            : triggered.length > 1
              ? `Automatic deployments queued for ${triggered.length} monorepo services on branch '${branch}'`
              : `No deployment queued: ${skipped.map((s) => `${s.projectName}: ${s.reason}`).join('; ') || 'no active project matched'}`,
        deploymentId: triggered[0]?.deploymentId,
        deployments: triggered,
        skipped,
      };
    }

    if (event === 'pull_request') {
      const action = payload?.action;
      const prNumber = payload?.pull_request?.number;
      const prTitle = payload?.pull_request?.title || 'Pull Request Preview';
      const branch = payload?.pull_request?.head?.ref || 'preview';
      const headSha = (payload?.pull_request?.head?.sha || '').substring(
        0,
        40,
      );
      const headRepo =
        payload?.pull_request?.head?.repo?.full_name?.toLowerCase();
      const baseRepo =
        payload?.pull_request?.base?.repo?.full_name?.toLowerCase() ||
        String(repoFullName || '').toLowerCase();
      if (headRepo && baseRepo && headRepo !== baseRepo) {
        // Fork PRs run untrusted code; never auto-deploy them with project
        // environment/secrets attached.
        return {
          success: true,
          message: 'Fork pull request preview deployments are disabled.',
        };
      }
      const author = payload?.pull_request?.user?.login || 'GitHub PR';

      if (action === 'closed') {
        if (!prNumber) {
          return {
            success: true,
            message: 'PR closed event missing pull_request.number.',
          };
        }
        let totalCleaned = 0;
        const stoppedIds: string[] = [];
        const cancelledIds: string[] = [];
        for (const project of verifiedProjects) {
          const cleanup =
            await this.deploymentsService.cleanupPrPreviewDeployments(
              project.id,
              Number(prNumber),
              branch,
            );
          totalCleaned += cleanup.cleanedCount;
          stoppedIds.push(...cleanup.stoppedDeploymentIds);
          cancelledIds.push(...cleanup.cancelledDeploymentIds);
        }
        this.logger.log(
          `GitHub PR #${prNumber} closed for repo ${repoFullName}; cleaned ${totalCleaned} preview deployment(s) across ${verifiedProjects.length} service(s).`,
        );
        return {
          success: true,
          message: `PR #${prNumber} closed. Cleaned up ${totalCleaned} preview deployment(s) and removed preview proxy route.`,
          cleanedDeployments: totalCleaned,
          stoppedDeploymentIds: stoppedIds,
          cancelledDeploymentIds: cancelledIds,
        };
      }

      if (!/^[0-9a-f]{7,40}$/i.test(headSha)) {
        return {
          success: false,
          message: 'PR event missing a valid head SHA; not deploying.',
        };
      }
      if (!['opened', 'synchronize', 'reopened'].includes(action)) {
        return {
          success: true,
          message: `PR action '${action}' ignored.`,
        };
      }

      const triggered: Array<{
        projectId: string;
        projectName: string;
        deploymentId: string;
      }> = [];
      const skipped: Array<{ projectName: string; reason: string }> = [];
      for (const project of verifiedProjects) {
        if (project.archivedAt || project.status === 'ARCHIVED') {
          this.logger.log(
            `Skipping archived project '${project.name}' for GitHub PR #${prNumber} on ${repoFullName}.`,
          );
          continue;
        }
        this.logger.log(
          `Received GitHub PR #${prNumber} (${action}) for repo ${repoFullName} -> project '${project.name}' branch ${branch} (${headSha.substring(0, 8)})`,
        );

        try {
          const deployment = await this.deploymentsService.triggerDeployment(
            project.id,
            {
              branch,
              commitHash: headSha,
              commitMessage: `PR #${prNumber}: ${prTitle} (by @${author})`,
              environment: 'PREVIEW',
              prNumber,
            },
          );
          triggered.push({
            projectId: project.id,
            projectName: project.name,
            deploymentId: deployment.id,
          });
          if (repoFullName) {
            void this.reportPending({
              project,
              repoFullName,
              commitSha: headSha,
              environment: 'PREVIEW',
              prNumber: Number(prNumber),
              deploymentId: deployment.id,
            });
          }
        } catch (err: any) {
          skipped.push({
            projectName: project.name,
            reason: String(err?.message || err).slice(0, 300),
          });
          this.logger.warn(
            `PR preview skipped for '${project.name}': ${err?.message || err}`,
          );
        }
      }

      return {
        success: triggered.length > 0,
        message:
          triggered.length === 1
            ? `Automatic PREVIEW deployment queued for PR #${prNumber} on project '${triggered[0].projectName}'`
            : triggered.length > 1
              ? `Automatic PREVIEW deployments queued for PR #${prNumber} across ${triggered.length} monorepo services`
              : `No preview queued for PR #${prNumber}: ${skipped.map((s) => `${s.projectName}: ${s.reason}`).join('; ') || 'no active project matched'}`,
        deploymentId: triggered[0]?.deploymentId,
        deployments: triggered,
        skipped,
      };
    }

    return { success: true };
  }
}
