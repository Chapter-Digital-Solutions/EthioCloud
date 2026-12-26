import {
  Injectable,
  Logger,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { EncryptionService } from '../common/crypto/encryption.service';

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(
    private prisma: PrismaService,
    private deploymentsService: DeploymentsService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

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
        const response = await fetch(
          'https://api.github.com/user/repos?sort=updated&per_page=100',
          {
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'User-Agent': 'Semay-App',
              Accept: 'application/vnd.github.v3+json',
            },
          },
        );

        if (response.ok) {
          const repos = await response.json();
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
        } else {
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

    try {
      const cleanRepo = repoFullName
        .replace(/^https?:\/\/github\.com\//, '')
        .replace(/\.git$/, '');
      const response = await fetch(
        `https://api.github.com/repos/${cleanRepo}/branches?per_page=100`,
        { headers },
      );
      if (response.ok) {
        const branches = await response.json();
        return branches.map((b: any) => b.name);
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to fetch branches for ${repoFullName}: ${err.message}`,
      );
    }

    return ['main', 'master'];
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

    try {
      const cleanRepo = repoFullName
        .replace(/^https?:\/\/github\.com\//, '')
        .replace(/\.git$/, '');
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

  async handleWebhook(
    event: string,
    payload: any,
    signature?: string,
    rawBody?: Buffer | string,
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
    const orFilters = [
      repoUrl ? { repositoryUrl: repoUrl } : undefined,
      normalizedRepoUrl ? { repositoryUrl: normalizedRepoUrl } : undefined,
      normalizedRepoUrl
        ? { repositoryUrl: `${normalizedRepoUrl}.git` }
        : undefined,
      repoFullName
        ? { repositoryUrl: { endsWith: `/${repoFullName}` } }
        : undefined,
      repoFullName
        ? { repositoryUrl: { endsWith: `/${repoFullName}.git` } }
        : undefined,
      repoName ? { name: repoName } : undefined,
    ].filter(Boolean) as any;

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

    // Prefer exact repository matches (monorepo support) over project-name-only fallbacks
    const repoMatches = allCandidates.filter((p) => {
      const norm = normalizeRepoUrl(p.repositoryUrl);
      if (!norm) return false;
      if (normalizedRepoUrl && norm === normalizedRepoUrl) return true;
      if (
        repoFullName &&
        norm.endsWith(`/${String(repoFullName).toLowerCase()}`)
      ) {
        return true;
      }
      return false;
    });

    const projects =
      repoMatches.length > 0
        ? repoMatches
        : allCandidates.filter((p) => !p.repositoryUrl || p.name === repoName);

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

    const anySecretConfigured = projects.some((p) =>
      Boolean(p.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET),
    );
    if (
      anySecretConfigured &&
      (!signature || !signature.startsWith('sha256='))
    ) {
      throw new ForbiddenException(
        'Missing GitHub webhook signature (X-Hub-Signature-256).',
      );
    }

    const verifiedProjects = projects.filter((p) => {
      const secret = p.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET;
      return !secret || verifySecret(secret);
    });

    if (verifiedProjects.length === 0) {
      throw new ForbiddenException('Invalid GitHub webhook signature.');
    }

    if (event === 'push') {
      const ref = payload?.ref || ''; // e.g., 'refs/heads/main'
      const branch = ref.replace('refs/heads/', '');
      const headCommit = payload?.head_commit || payload?.commits?.[0];

      const commitHash =
        headCommit?.id?.substring(0, 40) ||
        Math.random().toString(16).substring(2, 10);
      const commitMessage = headCommit?.message || `GitHub push to ${branch}`;
      const author =
        headCommit?.author?.name || payload?.pusher?.name || 'GitHub';

      const triggered: Array<{
        projectId: string;
        projectName: string;
        deploymentId: string;
        environment: string;
      }> = [];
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
      }

      return {
        success: true,
        message:
          triggered.length === 1
            ? `Automatic ${triggered[0].environment} deployment queued for project '${triggered[0].projectName}' on branch '${branch}'`
            : `Automatic deployments queued for ${triggered.length} monorepo services on branch '${branch}'`,
        deploymentId: triggered[0]?.deploymentId,
        deployments: triggered,
      };
    }

    if (event === 'pull_request') {
      const action = payload?.action;
      const prNumber = payload?.pull_request?.number;
      const prTitle = payload?.pull_request?.title || 'Pull Request Preview';
      const branch = payload?.pull_request?.head?.ref || 'preview';
      const headSha =
        payload?.pull_request?.head?.sha?.substring(0, 40) ||
        Math.random().toString(16).substring(2, 10);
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
      }

      return {
        success: true,
        message:
          triggered.length === 1
            ? `Automatic PREVIEW deployment queued for PR #${prNumber} on project '${triggered[0].projectName}'`
            : `Automatic PREVIEW deployments queued for PR #${prNumber} across ${triggered.length} monorepo services`,
        deploymentId: triggered[0]?.deploymentId,
        deployments: triggered,
      };
    }

    return { success: true };
  }
}
