/**
 * Monorepo service detection from a repository file tree.
 *
 * One Semay project = one service with one rootDirectory. A repo like
 *   apps/web/package.json (next) + apps/api/package.json (nest)
 * should become two projects sharing the repository, each with its own
 * rootDirectory — which the deploy pipeline already honours. This module
 * only detects; creation goes through ProjectsService.create per service
 * so plan limits, name uniqueness and initial deploys stay identical.
 *
 * Detection is marker-file based (no package.json contents needed):
 * config files identify frameworks unambiguously. A bare package.json is
 * a Node service whose framework is refined at create time by the
 * existing single-repo detector when the user picks it.
 */

export interface DetectedService {
  /** Directory relative to repo root; '' for root. */
  rootDirectory: string;
  /** Suggested project subdomain suffix, e.g. "web" / "api". */
  suggestedName: string;
  framework: string;
  appType: 'FRONTEND_STATIC' | 'FULLSTACK_SSR' | 'BACKEND';
  buildCommand: string;
  installCommand: string;
  startCommand: string;
  outputDirectory: string;
  runtimeVersion: string;
  /** Marker files that produced this detection (shown in UI). */
  markers: string[];
}

interface MarkerRule {
  file: RegExp;
  framework: string;
  appType: DetectedService['appType'];
  buildCommand: string;
  installCommand: string;
  startCommand: string;
  outputDirectory: string;
  runtimeVersion: string;
}

// Ordered: most specific first. First matching rule per directory wins,
// except package.json which only counts when nothing stronger matched.
const RULES: MarkerRule[] = [
  { file: /^next\.config\./, framework: 'nextjs', appType: 'FULLSTACK_SSR', buildCommand: 'npm run build', installCommand: 'npm install', startCommand: 'npm start', outputDirectory: '.next', runtimeVersion: 'node:20' },
  { file: /^nest-cli\.json$/, framework: 'nestjs', appType: 'BACKEND', buildCommand: 'npm run build', installCommand: 'npm install', startCommand: 'npm run start:prod', outputDirectory: 'dist', runtimeVersion: 'node:20' },
  { file: /^angular\.json$/, framework: 'angular', appType: 'FRONTEND_STATIC', buildCommand: 'npm run build', installCommand: 'npm install', startCommand: '', outputDirectory: 'dist', runtimeVersion: 'node:20' },
  { file: /^vite\.config\./, framework: 'vite', appType: 'FRONTEND_STATIC', buildCommand: 'npm run build', installCommand: 'npm install', startCommand: '', outputDirectory: 'dist', runtimeVersion: 'node:20' },
  { file: /^artisan$/, framework: 'laravel', appType: 'BACKEND', buildCommand: '', installCommand: 'composer install --no-dev --optimize-autoloader --no-interaction', startCommand: '', outputDirectory: 'public', runtimeVersion: 'php:8.3' },
  { file: /^manage\.py$/, framework: 'django', appType: 'BACKEND', buildCommand: 'pip install -r requirements.txt', installCommand: 'pip install -r requirements.txt', startCommand: 'python manage.py runserver 0.0.0.0:3000', outputDirectory: '', runtimeVersion: 'python:3.11' },
  { file: /^go\.mod$/, framework: 'go', appType: 'BACKEND', buildCommand: 'CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/server .', installCommand: 'go mod download', startCommand: '/app/server', outputDirectory: '', runtimeVersion: 'go:1.23' },
  { file: /^pom\.xml$/, framework: 'java', appType: 'BACKEND', buildCommand: 'mvn -B -DskipTests clean package', installCommand: '', startCommand: '', outputDirectory: '', runtimeVersion: 'java:21' },
  { file: /^composer\.json$/, framework: 'php', appType: 'BACKEND', buildCommand: '', installCommand: 'composer install --no-dev --optimize-autoloader --no-interaction', startCommand: '', outputDirectory: '.', runtimeVersion: 'php:8.3' },
  { file: /^requirements\.txt$/, framework: 'fastapi', appType: 'BACKEND', buildCommand: 'pip install -r requirements.txt', installCommand: 'pip install -r requirements.txt', startCommand: 'uvicorn main:app --host 0.0.0.0 --port 3000', outputDirectory: '', runtimeVersion: 'python:3.11' },
  { file: /^Dockerfile$/, framework: 'docker', appType: 'BACKEND', buildCommand: '', installCommand: '', startCommand: '', outputDirectory: '', runtimeVersion: 'node:20' },
  { file: /^package\.json$/, framework: 'nodejs', appType: 'BACKEND', buildCommand: 'npm run build', installCommand: 'npm install', startCommand: 'npm start', outputDirectory: 'dist', runtimeVersion: 'node:20' },
];

const IGNORED_SEGMENTS = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', 'vendor', 'target',
  '__pycache__', '.turbo', 'coverage', 'test', 'tests', '__tests__',
  'fixtures', 'examples', 'example', 'docs', 'e2e',
]);

/** Max directory depth for a service root (apps/web = 2, services/api/v2 = 3). */
const MAX_DEPTH = 3;
export const MAX_DETECTED_SERVICES = 10;

function suggestedNameFor(rootDirectory: string, framework: string): string {
  if (!rootDirectory) return framework === 'nodejs' ? 'app' : framework;
  const last = rootDirectory.split('/').filter(Boolean).pop() || 'app';
  const clean = last.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-|-$/g, '');
  return clean || 'app';
}

/**
 * Detect deployable services from repo-relative file paths.
 * Nested services inside another service directory are dropped (the outer
 * service owns its subtree), except a root package.json (workspace root)
 * never hides real services below it.
 */
export function detectMonorepoServices(paths: string[]): DetectedService[] {
  const byDir = new Map<string, string[]>();
  for (const raw of paths || []) {
    const path = String(raw || '').replace(/^\/+/, '');
    if (!path || path.includes('..')) continue;
    const segments = path.split('/');
    const file = segments.pop() as string;
    if (segments.some((s) => IGNORED_SEGMENTS.has(s))) continue;
    if (segments.length > MAX_DEPTH) continue;
    const dir = segments.join('/');
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir)!.push(file);
  }

  const candidates: DetectedService[] = [];
  for (const [dir, files] of byDir.entries()) {
    for (const rule of RULES) {
      const markers = files.filter((f) => rule.file.test(f));
      if (markers.length === 0) continue;
      // A root package.json next to workspace dirs is the monorepo root,
      // not a service, when other directories also look deployable. Keep
      // it as a candidate for now; filtered below.
      candidates.push({
        rootDirectory: dir,
        suggestedName: suggestedNameFor(dir, rule.framework),
        framework: rule.framework,
        appType: rule.appType,
        buildCommand: rule.buildCommand,
        installCommand: rule.installCommand,
        startCommand: rule.startCommand,
        outputDirectory: rule.outputDirectory,
        runtimeVersion: rule.runtimeVersion,
        markers,
      });
      break;
    }
  }

  const nonRoot = candidates.filter((c) => c.rootDirectory !== '');
  const root = candidates.find((c) => c.rootDirectory === '');
  // Root counts as a service only when it is not merely a workspace shell:
  // a strong framework marker at root (next/nest/laravel/...) is a real app
  // even if subdirectories exist; a bare root package.json/Dockerfile with
  // services below is the monorepo shell.
  const rootIsShell =
    root &&
    nonRoot.length > 0 &&
    (root.framework === 'nodejs' || root.framework === 'docker');

  let services = candidates.filter((c) => !(rootIsShell && c === root));

  // Drop services nested inside another (non-root) service directory.
  services = services.filter(
    (svc) =>
      !services.some(
        (other) =>
          other !== svc &&
          other.rootDirectory !== '' &&
          svc.rootDirectory.startsWith(`${other.rootDirectory}/`),
      ),
  );

  services.sort((a, b) => a.rootDirectory.localeCompare(b.rootDirectory));
  return services.slice(0, MAX_DETECTED_SERVICES);
}

export function isMonorepo(services: DetectedService[]): boolean {
  return services.length > 1;
}
