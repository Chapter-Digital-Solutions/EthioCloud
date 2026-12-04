import { Injectable, Logger, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { DeploymentsService } from '../deployments/deployments.service';

@Injectable()
export class GithubService {
  private readonly logger = new Logger(GithubService.name);

  constructor(
    private prisma: PrismaService,
    private deploymentsService: DeploymentsService,
  ) {}

  async getRepositories(userId: string) {
    const oauthAccount = await this.prisma.oAuthAccount.findFirst({
      where: {
        userId,
        provider: 'GITHUB',
      },
    });

    if (oauthAccount && oauthAccount.accessToken) {
      try {
        const response = await fetch(
          'https://api.github.com/user/repos?sort=updated&per_page=100',
          {
            headers: {
              Authorization: `Bearer ${oauthAccount.accessToken}`,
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
    if (oauthAccount?.accessToken) {
      headers.Authorization = `Bearer ${oauthAccount.accessToken}`;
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
    if (oauthAccount?.accessToken) {
      headers.Authorization = `Bearer ${oauthAccount.accessToken}`;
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

        // 5. Django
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

    // Match project by repository URL, repository name, or project name
    const project = await this.prisma.project.findFirst({
      where: {
        OR: [
          repoUrl ? { repositoryUrl: repoUrl } : undefined,
          repoFullName
            ? { repositoryUrl: { contains: repoFullName } }
            : undefined,
          repoName ? { name: repoName } : undefined,
        ].filter(Boolean) as any,
      },
    });

    if (!project) {
      this.logger.warn(
        `No matching Semay project found for repo ${repoFullName || repoUrl}`,
      );
      return {
        success: false,
        message: 'No project connected to this repository on Semay.',
      };
    }

    // Verify GitHub X-Hub-Signature-256 when webhookSecret is configured
    const secret = project.webhookSecret || process.env.GITHUB_WEBHOOK_SECRET;
    if (secret) {
      if (!signature || !signature.startsWith('sha256=')) {
        throw new ForbiddenException(
          'Missing GitHub webhook signature (X-Hub-Signature-256).',
        );
      }
      const payloadToVerify =
        rawBody !== undefined ? rawBody : JSON.stringify(payload);
      const expected =
        'sha256=' +
        crypto
          .createHmac('sha256', secret)
          .update(payloadToVerify)
          .digest('hex');
      const sigBuf = Buffer.from(signature);
      const expBuf = Buffer.from(expected);
      if (
        sigBuf.length !== expBuf.length ||
        !crypto.timingSafeEqual(sigBuf, expBuf)
      ) {
        throw new ForbiddenException('Invalid GitHub webhook signature.');
      }
    }

    if (event === 'push') {
      const ref = payload?.ref || ''; // e.g., 'refs/heads/main'
      const branch = ref.replace('refs/heads/', '');
      const headCommit = payload?.head_commit || payload?.commits?.[0];

      const commitHash =
        headCommit?.id?.substring(0, 8) ||
        Math.random().toString(16).substring(2, 10);
      const commitMessage = headCommit?.message || `GitHub push to ${branch}`;
      const author =
        headCommit?.author?.name || payload?.pusher?.name || 'GitHub';
      const isProduction = branch === (project.branch || 'main');
      const environment = isProduction ? 'PRODUCTION' : 'PREVIEW';

      this.logger.log(
        `Received GitHub push event for repo ${repoFullName} on branch ${branch} (${commitHash}) [${environment}]`,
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

      return {
        success: true,
        message: `Automatic ${environment} deployment queued for project '${project.name}' on branch '${branch}'`,
        deploymentId: deployment.id,
      };
    }

    if (event === 'pull_request') {
      const action = payload?.action;
      const prNumber = payload?.pull_request?.number;
      const prTitle = payload?.pull_request?.title || 'Pull Request Preview';
      const branch = payload?.pull_request?.head?.ref || 'preview';
      const headSha =
        payload?.pull_request?.head?.sha?.substring(0, 8) ||
        Math.random().toString(16).substring(2, 10);
      const author = payload?.pull_request?.user?.login || 'GitHub PR';

      if (action === 'closed') {
        if (!prNumber) {
          return {
            success: true,
            message: 'PR closed event missing pull_request.number.',
          };
        }
        const cleanup =
          await this.deploymentsService.cleanupPrPreviewDeployments(
            project.id,
            Number(prNumber),
            branch,
          );
        this.logger.log(
          `GitHub PR #${prNumber} closed for repo ${repoFullName}; cleaned ${cleanup.cleanedCount} preview deployment(s).`,
        );
        return {
          success: true,
          message: `PR #${prNumber} closed. Cleaned up ${cleanup.cleanedCount} preview deployment(s) and removed preview proxy route.`,
          cleanedDeployments: cleanup.cleanedCount,
          stoppedDeploymentIds: cleanup.stoppedDeploymentIds,
          cancelledDeploymentIds: cleanup.cancelledDeploymentIds,
        };
      }

      if (!['opened', 'synchronize', 'reopened'].includes(action)) {
        return {
          success: true,
          message: `PR action '${action}' ignored.`,
        };
      }

      this.logger.log(
        `Received GitHub PR #${prNumber} (${action}) for repo ${repoFullName} branch ${branch} (${headSha})`,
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

      return {
        success: true,
        message: `Automatic PREVIEW deployment queued for PR #${prNumber} on project '${project.name}'`,
        deploymentId: deployment.id,
      };
    }

    return { success: true };
  }
}
