import * as fs from 'fs';
import * as path from 'path';
import { validateSingleLineCommand } from './deploy-input.validation';

export type SemayRuntimeKind =
  'node' | 'nextjs' | 'static' | 'python' | 'php' | 'java' | 'go' | 'dotnet';

export interface DetectedRuntimeProfile {
  framework: string;
  appType: 'BACKEND' | 'FRONTEND_STATIC' | 'FULLSTACK_SSR' | 'DOCKER';
  runtimeKind: SemayRuntimeKind | 'docker';
  runtimeVersion: string;
  installCommand: string;
  buildCommand: string;
  startCommand: string;
  outputDirectory: string;
  port: number;
  hasCustomDockerfile?: boolean;
}

export const SUPPORTED_RUNTIME_IMAGES: Record<string, string> = {
  // Node.js LTS & Current
  'node:18': 'node:18-alpine',
  'node:20': 'node:20-alpine',
  'node:22': 'node:22-alpine',
  // Python
  'python:3.10': 'python:3.10-slim',
  'python:3.11': 'python:3.11-slim',
  'python:3.12': 'python:3.12-slim',
  'python:3.13': 'python:3.13-slim',
  // PHP (Laravel & general PHP)
  'php:8.2': 'php:8.2-apache',
  'php:8.3': 'php:8.3-apache',
  'php:8.4': 'php:8.4-apache',
  // Java (Spring Boot / Maven / Gradle)
  'java:17': 'eclipse-temurin:17',
  'java:21': 'eclipse-temurin:21',
  'java:23': 'eclipse-temurin:23',
  // Go
  'go:1.22': 'golang:1.22-alpine',
  'go:1.23': 'golang:1.23-alpine',
  'go:1.24': 'golang:1.24-alpine',
  // .NET / ASP.NET Core
  'dotnet:8.0': 'mcr.microsoft.com/dotnet/aspnet:8.0-alpine',
  'dotnet:9.0': 'mcr.microsoft.com/dotnet/aspnet:9.0-alpine',
};

export function validateRuntimeVersion(
  runtimeVersion?: string | null,
): string | null {
  if (!runtimeVersion || !runtimeVersion.trim()) return null;
  const normalized = runtimeVersion
    .trim()
    .toLowerCase()
    .replace(/-alpine$|-slim$|-apache$/, '');

  if (SUPPORTED_RUNTIME_IMAGES[normalized]) {
    return normalized;
  }

  throw new Error(
    `Unsupported runtimeVersion '${runtimeVersion}'. Allowed runtimes: ${Object.keys(SUPPORTED_RUNTIME_IMAGES).join(', ')}.`,
  );
}

function escapeShellCmd(cmd: string): string {
  // Embedded in a Dockerfile CMD ["sh", "-c", "..."] JSON string.
  return cmd.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** User commands are embedded in generated Dockerfiles; single-line only. */
function userCommand(
  raw: string | null | undefined,
  label: string,
): string {
  return validateSingleLineCommand(raw, label);
}

function findMatchingFiles(
  dir: string,
  suffix: string,
  maxDepth = 2,
): string[] {
  const results: string[] = [];
  const walk = (current: string, depth: number) => {
    if (depth > maxDepth || !fs.existsSync(current)) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (
        entry.name === 'node_modules' ||
        entry.name === 'vendor' ||
        entry.name === '.git'
      ) {
        continue;
      }
      const full = path.resolve(current, entry.name);
      if (
        entry.isFile() &&
        entry.name.toLowerCase().endsWith(suffix.toLowerCase())
      ) {
        results.push(full);
      } else if (entry.isDirectory()) {
        walk(full, depth + 1);
      }
    }
  };
  walk(dir, 0);
  return results;
}

export function detectRuntimeKind(
  project: {
    framework?: string | null;
    appType?: string | null;
    runtimeVersion?: string | null;
  },
  projectDir: string,
): SemayRuntimeKind {
  const fw = (project.framework || '').toLowerCase();
  const rv = (project.runtimeVersion || '').toLowerCase();

  // Check explicit framework or runtimeVersion first
  if (
    rv.startsWith('php:') ||
    ['php', 'laravel', 'symfony'].includes(fw) ||
    fs.existsSync(path.resolve(projectDir, 'artisan')) ||
    fs.existsSync(path.resolve(projectDir, 'composer.json')) ||
    fs.existsSync(path.resolve(projectDir, 'index.php')) ||
    fs.existsSync(path.resolve(projectDir, 'public', 'index.php'))
  ) {
    return 'php';
  }

  if (
    rv.startsWith('java:') ||
    rv.includes('temurin') ||
    ['java', 'springboot', 'spring-boot', 'spring'].includes(fw) ||
    fs.existsSync(path.resolve(projectDir, 'pom.xml')) ||
    fs.existsSync(path.resolve(projectDir, 'build.gradle')) ||
    fs.existsSync(path.resolve(projectDir, 'build.gradle.kts')) ||
    findMatchingFiles(projectDir, '.jar', 2).length > 0
  ) {
    return 'java';
  }

  if (
    rv.startsWith('go:') ||
    rv.startsWith('golang:') ||
    ['go', 'golang', 'gin', 'fiber', 'echo'].includes(fw) ||
    fs.existsSync(path.resolve(projectDir, 'go.mod')) ||
    fs.existsSync(path.resolve(projectDir, 'main.go'))
  ) {
    return 'go';
  }

  if (
    rv.startsWith('dotnet:') ||
    ['dotnet', 'aspnet', 'aspnetcore', 'csharp'].includes(fw) ||
    findMatchingFiles(projectDir, '.csproj', 2).length > 0 ||
    findMatchingFiles(projectDir, '.fsproj', 2).length > 0 ||
    findMatchingFiles(projectDir, '.sln', 1).length > 0
  ) {
    return 'dotnet';
  }

  const isPython =
    rv.includes('python') ||
    ['python', 'django', 'fastapi', 'flask'].includes(fw) ||
    fs.existsSync(path.resolve(projectDir, 'requirements.txt')) ||
    fs.existsSync(path.resolve(projectDir, 'pyproject.toml')) ||
    fs.existsSync(path.resolve(projectDir, 'main.py')) ||
    fs.existsSync(path.resolve(projectDir, 'app.py')) ||
    fs.existsSync(path.resolve(projectDir, 'manage.py'));
  if (isPython) return 'python';

  if (
    fw === 'nextjs' ||
    fs.existsSync(path.resolve(projectDir, 'next.config.js')) ||
    fs.existsSync(path.resolve(projectDir, 'next.config.mjs')) ||
    fs.existsSync(path.resolve(projectDir, 'next.config.ts'))
  ) {
    return 'nextjs';
  }

  const hasPkg = fs.existsSync(path.resolve(projectDir, 'package.json'));
  if (
    project.appType === 'FRONTEND_STATIC' ||
    ['vite', 'react', 'vue', 'angular', 'astro', 'static'].includes(fw) ||
    (!hasPkg && fs.existsSync(path.resolve(projectDir, 'index.html')))
  ) {
    return 'static';
  }

  return 'node';
}

export function validateWorkspaceForRuntime(
  runtime: SemayRuntimeKind,
  project: {
    framework?: string | null;
    runtimeVersion?: string | null;
  },
  projectDir: string,
  hasUserDockerfile: boolean,
): void {
  if (project.runtimeVersion && !hasUserDockerfile) {
    validateRuntimeVersion(project.runtimeVersion);
  }
  if (hasUserDockerfile) return;

  if (runtime === 'php') {
    const hasPhpFiles =
      fs.existsSync(path.resolve(projectDir, 'composer.json')) ||
      fs.existsSync(path.resolve(projectDir, 'artisan')) ||
      fs.existsSync(path.resolve(projectDir, 'index.php')) ||
      fs.existsSync(path.resolve(projectDir, 'public', 'index.php'));
    if (!hasPhpFiles) {
      throw new Error(
        'PHP/Laravel project validation failed: missing composer.json, artisan, index.php, or public/index.php in workspace root.',
      );
    }
  } else if (runtime === 'java') {
    const hasJavaFiles =
      fs.existsSync(path.resolve(projectDir, 'pom.xml')) ||
      fs.existsSync(path.resolve(projectDir, 'build.gradle')) ||
      fs.existsSync(path.resolve(projectDir, 'build.gradle.kts')) ||
      findMatchingFiles(projectDir, '.jar', 2).length > 0;
    if (!hasJavaFiles) {
      throw new Error(
        'Java/Spring Boot project validation failed: missing pom.xml, build.gradle(.kts), or prebuilt .jar file in workspace root.',
      );
    }
  } else if (runtime === 'go') {
    const hasGoFiles =
      fs.existsSync(path.resolve(projectDir, 'go.mod')) ||
      findMatchingFiles(projectDir, '.go', 2).length > 0;
    if (!hasGoFiles) {
      throw new Error(
        'Go project validation failed: missing go.mod or .go source files in workspace root.',
      );
    }
  } else if (runtime === 'dotnet') {
    const hasDotnetFiles =
      findMatchingFiles(projectDir, '.csproj', 2).length > 0 ||
      findMatchingFiles(projectDir, '.fsproj', 2).length > 0 ||
      findMatchingFiles(projectDir, '.sln', 1).length > 0;
    if (!hasDotnetFiles) {
      throw new Error(
        '.NET / ASP.NET Core project validation failed: missing .csproj, .fsproj, or .sln file in workspace root.',
      );
    }
  } else if (runtime === 'python') {
    const hasPyFiles =
      fs.existsSync(path.resolve(projectDir, 'requirements.txt')) ||
      fs.existsSync(path.resolve(projectDir, 'pyproject.toml')) ||
      findMatchingFiles(projectDir, '.py', 1).length > 0;
    if (!hasPyFiles) {
      throw new Error(
        'Python project validation failed: missing requirements.txt, pyproject.toml, or Python entry file in workspace root.',
      );
    }
  } else if (runtime === 'node' || runtime === 'nextjs') {
    if (!fs.existsSync(path.resolve(projectDir, 'package.json'))) {
      throw new Error(
        'Node.js project validation failed: missing package.json in workspace root (check Root Directory setting).',
      );
    }
  }
}

export function inspectWorkspaceRuntime(
  projectDir: string,
): DetectedRuntimeProfile {
  const hasDockerfile = fs.existsSync(path.resolve(projectDir, 'Dockerfile'));
  const runtimeKind = detectRuntimeKind({}, projectDir);

  if (runtimeKind === 'php') {
    let phpVer = 'php:8.3';
    let isLaravel = fs.existsSync(path.resolve(projectDir, 'artisan'));
    const composerPath = path.resolve(projectDir, 'composer.json');
    if (fs.existsSync(composerPath)) {
      try {
        const comp = JSON.parse(fs.readFileSync(composerPath, 'utf8'));
        const reqs = {
          ...(comp.require || {}),
          ...(comp['require-dev'] || {}),
        };
        if (reqs['laravel/framework']) isLaravel = true;
        const phpConstraint = String(reqs.php || '');
        if (phpConstraint.includes('8.4')) phpVer = 'php:8.4';
        else if (phpConstraint.includes('8.2')) phpVer = 'php:8.2';
      } catch {}
    }

    return {
      framework: isLaravel ? 'laravel' : 'php',
      appType: 'BACKEND',
      runtimeKind: 'php',
      runtimeVersion: phpVer,
      installCommand: fs.existsSync(composerPath)
        ? 'composer install --no-dev --optimize-autoloader --no-interaction'
        : '',
      buildCommand:
        isLaravel && fs.existsSync(path.resolve(projectDir, 'package.json'))
          ? 'npm ci && npm run build'
          : '',
      startCommand: '',
      outputDirectory: fs.existsSync(path.resolve(projectDir, 'public'))
        ? 'public'
        : '.',
      port: 8080,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'java') {
    let javaVer = 'java:21';
    let isSpring = false;
    let buildCmd = '';
    const pomPath = path.resolve(projectDir, 'pom.xml');
    const gradlePath = path.resolve(projectDir, 'build.gradle');
    const gradleKtsPath = path.resolve(projectDir, 'build.gradle.kts');

    if (fs.existsSync(pomPath)) {
      const pom = fs.readFileSync(pomPath, 'utf8');
      if (/spring-boot/i.test(pom)) isSpring = true;
      if (
        /<java\.version>\s*17\s*<\/java\.version>|<maven\.compiler\.(?:source|target)>\s*17/.test(
          pom,
        )
      ) {
        javaVer = 'java:17';
      } else if (/<java\.version>\s*23\s*<\/java\.version>/.test(pom)) {
        javaVer = 'java:23';
      }
      buildCmd = fs.existsSync(path.resolve(projectDir, 'mvnw'))
        ? './mvnw -B -DskipTests clean package'
        : 'mvn -B -DskipTests clean package';
    } else if (fs.existsSync(gradlePath) || fs.existsSync(gradleKtsPath)) {
      const gradle = fs.readFileSync(
        fs.existsSync(gradlePath) ? gradlePath : gradleKtsPath,
        'utf8',
      );
      if (/org\.springframework\.boot/i.test(gradle)) isSpring = true;
      if (/JavaLanguageVersion\.of\(17\)|VERSION_17/.test(gradle)) {
        javaVer = 'java:17';
      }
      buildCmd = fs.existsSync(path.resolve(projectDir, 'gradlew'))
        ? './gradlew --no-daemon bootJar'
        : 'gradle --no-daemon build -x test';
    }

    return {
      framework: isSpring ? 'springboot' : 'java',
      appType: 'BACKEND',
      runtimeKind: 'java',
      runtimeVersion: javaVer,
      installCommand: '',
      buildCommand: buildCmd,
      startCommand: '',
      outputDirectory: '',
      port: 8080,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'go') {
    let goVer = 'go:1.23';
    const goModPath = path.resolve(projectDir, 'go.mod');
    if (fs.existsSync(goModPath)) {
      const mod = fs.readFileSync(goModPath, 'utf8');
      const m = mod.match(/^go\s+(1\.(?:22|23|24))/m);
      if (m) goVer = `go:${m[1]}`;
    }

    return {
      framework: 'go',
      appType: 'BACKEND',
      runtimeKind: 'go',
      runtimeVersion: goVer,
      installCommand: fs.existsSync(goModPath) ? 'go mod download' : '',
      buildCommand:
        'CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/server .',
      startCommand: '/app/server',
      outputDirectory: '',
      port: 8080,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'dotnet') {
    let dotnetVer = 'dotnet:8.0';
    const csprojs = findMatchingFiles(projectDir, '.csproj', 2);
    let dllName = 'app';
    if (csprojs.length > 0) {
      const firstCsproj = csprojs[0];
      dllName = path.basename(firstCsproj, '.csproj');
      try {
        const xml = fs.readFileSync(firstCsproj, 'utf8');
        if (/<TargetFramework>net9\.0<\/TargetFramework>/i.test(xml)) {
          dotnetVer = 'dotnet:9.0';
        }
        const asmMatch = xml.match(/<AssemblyName>([^<]+)<\/AssemblyName>/i);
        if (asmMatch) dllName = asmMatch[1].trim();
      } catch {}
    }

    return {
      framework: 'dotnet',
      appType: 'BACKEND',
      runtimeKind: 'dotnet',
      runtimeVersion: dotnetVer,
      installCommand: 'dotnet restore',
      buildCommand: 'dotnet publish -c Release -o /app/publish --no-restore',
      startCommand: `dotnet ${dllName}.dll`,
      outputDirectory: '',
      port: 8080,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'python') {
    const isDjango = fs.existsSync(path.resolve(projectDir, 'manage.py'));
    const isFastApi =
      fs.existsSync(path.resolve(projectDir, 'main.py')) &&
      fs
        .readFileSync(path.resolve(projectDir, 'main.py'), 'utf8')
        .includes('FastAPI');
    return {
      framework: isDjango ? 'django' : isFastApi ? 'fastapi' : 'python',
      appType: 'BACKEND',
      runtimeKind: 'python',
      runtimeVersion: 'python:3.11',
      installCommand: 'pip install -r requirements.txt',
      buildCommand: '',
      startCommand: isDjango
        ? 'python manage.py runserver 0.0.0.0:3000'
        : isFastApi
          ? 'uvicorn main:app --host 0.0.0.0 --port 3000'
          : 'python main.py',
      outputDirectory: '',
      port: 3000,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'nextjs') {
    return {
      framework: 'nextjs',
      appType: 'FULLSTACK_SSR',
      runtimeKind: 'nextjs',
      runtimeVersion: 'node:20',
      installCommand: 'npm install',
      buildCommand: 'npm run build',
      startCommand: 'npm start',
      outputDirectory: '.next',
      port: 3000,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (runtimeKind === 'static') {
    const hasPkg = fs.existsSync(path.resolve(projectDir, 'package.json'));
    return {
      framework: hasPkg ? 'react' : 'static',
      appType: 'FRONTEND_STATIC',
      runtimeKind: 'static',
      runtimeVersion: 'node:20',
      installCommand: hasPkg ? 'npm install' : '',
      buildCommand: hasPkg ? 'npm run build' : '',
      startCommand: '',
      outputDirectory: hasPkg ? 'dist' : '.',
      port: 80,
      hasCustomDockerfile: hasDockerfile,
    };
  }

  if (hasDockerfile) {
    return {
      framework: 'docker',
      appType: 'DOCKER',
      runtimeKind: 'docker',
      runtimeVersion: 'node:20',
      installCommand: '',
      buildCommand: '',
      startCommand: '',
      outputDirectory: '',
      port: 3000,
      hasCustomDockerfile: true,
    };
  }

  const pkgPath = path.resolve(projectDir, 'package.json');
  let framework = 'nodejs';
  let startCommand = 'npm start';
  let buildCommand = 'npm run build';
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const deps = {
        ...(pkg.dependencies || {}),
        ...(pkg.devDependencies || {}),
      };
      if (deps['@nestjs/core']) {
        framework = 'nestjs';
        startCommand = 'npm run start:prod';
      } else if (deps['express']) {
        framework = 'express';
        buildCommand = '';
        startCommand = pkg.scripts?.start
          ? 'npm start'
          : `node ${pkg.main || 'index.js'}`;
      }
    } catch {}
  }

  return {
    framework,
    appType: 'BACKEND',
    runtimeKind: 'node',
    runtimeVersion: 'node:20',
    installCommand: 'npm install',
    buildCommand,
    startCommand,
    outputDirectory: 'dist',
    port: 3000,
    hasCustomDockerfile: false,
  };
}

export function generateRuntimeDockerfile(
  project: {
    framework?: string | null;
    appType?: string | null;
    runtimeVersion?: string | null;
    installCommand?: string | null;
    buildCommand?: string | null;
    startCommand?: string | null;
  },
  projectDir: string,
  containerPort: number,
  runtime: SemayRuntimeKind,
): string {
  const selectRuntimeVersion = (prefix: string, fallback: string): string => {
    const validated = validateRuntimeVersion(project.runtimeVersion);
    return validated && validated.startsWith(`${prefix}:`)
      ? validated
      : fallback;
  };

  // 1. PHP & Laravel
  if (runtime === 'php') {
    const validatedRv = selectRuntimeVersion('php', 'php:8.3');
    const baseImage = SUPPORTED_RUNTIME_IMAGES[validatedRv] || 'php:8.3-apache';
    const hasPublicDir = fs.existsSync(
      path.resolve(projectDir, 'public', 'index.php'),
    );
    const hasComposer = fs.existsSync(
      path.resolve(projectDir, 'composer.json'),
    );
    const docRoot = hasPublicDir ? '/app/public' : '/app';

    const installCmd =
      userCommand(project.installCommand, 'Install command') ||
      (hasComposer
        ? 'composer install --no-dev --optimize-autoloader --no-interaction'
        : 'true');
    const buildCmd = userCommand(project.buildCommand, 'Build command');
    const customStart = userCommand(project.startCommand, 'Start command');

    const lines = [
      `FROM ${baseImage}`,
      'WORKDIR /app',
      'RUN apt-get update && apt-get install -y --no-install-recommends git unzip libzip-dev libpq-dev && rm -rf /var/lib/apt/lists/* && docker-php-ext-install zip pdo_mysql pdo_pgsql opcache && (pecl install redis && docker-php-ext-enable redis || true)',
      'COPY --from=composer:2.8 /usr/bin/composer /usr/bin/composer',
      'COPY . .',
      `RUN ${installCmd}`,
      ...(buildCmd ? [`RUN ${buildCmd}`] : []),
      `RUN a2enmod rewrite && \\`,
      `    sed -ri -e 's!/var/www/html!${docRoot}!g' /etc/apache2/sites-available/*.conf /etc/apache2/apache2.conf /etc/apache2/conf-available/*.conf && \\`,
      `    printf "Listen \${PORT}\\n" > /etc/apache2/ports.conf && \\`,
      `    sed -ri -e 's!<VirtualHost \\*:80>!<VirtualHost *:\${PORT}>!g' /etc/apache2/sites-available/000-default.conf && \\`,
      `    echo '<Directory ${docRoot}>\\n  AllowOverride All\\n  Require all granted\\n</Directory>' > /etc/apache2/conf-enabled/semay-allow.conf && \\`,
      `    sed -ri -e 's!ErrorLog .*!ErrorLog /proc/self/fd/2!' -e 's!CustomLog .*!CustomLog /proc/self/fd/1 combined!' /etc/apache2/sites-available/000-default.conf /etc/apache2/apache2.conf`,
      'RUN groupadd -g 1000 semay 2>/dev/null || true && useradd -u 1000 -g 1000 -m semay 2>/dev/null || true && \\',
      '    mkdir -p /tmp/apache2 /app/storage /app/bootstrap/cache && \\',
      '    chown -R 1000:1000 /app /var/log/apache2 /var/run/apache2 /var/lock/apache2 /etc/apache2 /tmp/apache2',
      'ENV APACHE_RUN_USER=semay APACHE_RUN_GROUP=semay APACHE_RUN_DIR=/tmp/apache2 APACHE_PID_FILE=/tmp/apache2/apache2.pid APACHE_LOCK_DIR=/tmp/apache2',
      'USER 1000:1000',
      `ENV PORT=${containerPort}`,
      `EXPOSE ${containerPort}`,
      customStart
        ? `CMD ["sh", "-c", "${escapeShellCmd(customStart)}"]`
        : 'CMD ["apache2-foreground"]',
    ];
    return lines.join('\n');
  }

  // 2. Java / Spring Boot
  if (runtime === 'java') {
    const validatedRv = selectRuntimeVersion('java', 'java:21');
    const jdkTag = validatedRv.split(':')[1] || '21';
    const jdkImage = `eclipse-temurin:${jdkTag}-jdk-alpine`;
    const jreImage = `eclipse-temurin:${jdkTag}-jre-alpine`;

    const hasPom = fs.existsSync(path.resolve(projectDir, 'pom.xml'));
    const hasMvnw = fs.existsSync(path.resolve(projectDir, 'mvnw'));
    const hasGradle =
      fs.existsSync(path.resolve(projectDir, 'build.gradle')) ||
      fs.existsSync(path.resolve(projectDir, 'build.gradle.kts'));
    const hasGradlew = fs.existsSync(path.resolve(projectDir, 'gradlew'));
    const customStart = userCommand(project.startCommand, 'Start command');

    let buildSteps: string[];
    if (userCommand(project.buildCommand, 'Build command')) {
      const toolInstall =
        hasPom && !hasMvnw
          ? 'RUN apk add --no-cache maven'
          : hasGradle && !hasGradlew
            ? 'RUN apk add --no-cache gradle'
            : hasMvnw
              ? 'RUN sed -i "s/\\r$//" mvnw && chmod +x mvnw'
              : hasGradlew
                ? 'RUN sed -i "s/\\r$//" gradlew && chmod +x gradlew'
                : 'RUN true';
      buildSteps = [
        toolInstall,
        ...(userCommand(project.installCommand, 'Install command')
          ? [`RUN ${userCommand(project.installCommand, 'Install command')}`]
          : []),
        `RUN ${userCommand(project.buildCommand, 'Build command')}`,
      ];
    } else if (hasPom) {
      buildSteps = [
        ...(hasMvnw
          ? [
              'RUN sed -i "s/\\r$//" mvnw && chmod +x mvnw && ./mvnw -B -DskipTests clean package',
            ]
          : [
              'RUN apk add --no-cache maven && mvn -B -DskipTests clean package',
            ]),
      ];
    } else if (hasGradle) {
      buildSteps = [
        ...(hasGradlew
          ? [
              'RUN sed -i "s/\\r$//" gradlew && chmod +x gradlew && ./gradlew --no-daemon bootJar',
            ]
          : [
              'RUN apk add --no-cache gradle && gradle --no-daemon build -x test',
            ]),
      ];
    } else {
      // Prebuilt JAR fallback
      buildSteps = ['RUN true'];
    }

    const jarSelector =
      'mkdir -p /out && ' +
      'JAR_FILE=$({ for d in /src/target /src/build/libs /src; do [ -d "$d" ] && find "$d" -maxdepth 3 -type f -name "*.jar" ! -name "*-plain.jar" ! -name "*.original" ! -path "*/gradle/wrapper/*"; done; } | head -n 1) && ' +
      'if [ -z "$JAR_FILE" ]; then echo "No executable JAR produced in target/ or build/libs/" >&2; exit 1; fi && ' +
      'cp "$JAR_FILE" /out/app.jar';

    return [
      `FROM ${jdkImage} AS builder`,
      'WORKDIR /src',
      'COPY . .',
      ...buildSteps,
      `RUN ${jarSelector}`,
      '',
      `FROM ${jreImage}`,
      'WORKDIR /app',
      'COPY --from=builder /out/app.jar /app/app.jar',
      'RUN addgroup -g 1000 semay 2>/dev/null || true && adduser -D -u 1000 -G semay semay 2>/dev/null || true && chown -R 1000:1000 /app',
      'USER 1000:1000',
      `ENV PORT=${containerPort}`,
      `ENV SERVER_PORT=${containerPort}`,
      `EXPOSE ${containerPort}`,
      customStart
        ? `CMD ["sh", "-c", "${escapeShellCmd(customStart)}"]`
        : 'CMD ["sh", "-c", "java -Dserver.port=${PORT:-8080} -jar /app/app.jar"]',
    ].join('\n');
  }

  // 3. Go
  if (runtime === 'go') {
    const validatedRv = selectRuntimeVersion('go', 'go:1.23');
    const builderImage =
      SUPPORTED_RUNTIME_IMAGES[validatedRv] || 'golang:1.23-alpine';
    const hasGoMod = fs.existsSync(path.resolve(projectDir, 'go.mod'));
    const installCmd =
      userCommand(project.installCommand, 'Install command') ||
      (hasGoMod ? 'go mod download' : 'true');

    // Determine default build target (handles root package or ./cmd/<name>)
    const defaultBuildCmd =
      'PKG="."; if ! ls *.go >/dev/null 2>&1 && [ -d cmd ]; then FIRST_CMD=$(find cmd -maxdepth 2 -name main.go | head -n 1); if [ -n "$FIRST_CMD" ]; then PKG="./$(dirname "$FIRST_CMD")"; fi; fi; CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/server "$PKG"';
    const buildCmd = userCommand(project.buildCommand, 'Build command') || defaultBuildCmd;
    const customStart = userCommand(project.startCommand, 'Start command');

    return [
      `FROM ${builderImage} AS builder`,
      'WORKDIR /src',
      'RUN apk add --no-cache git ca-certificates',
      ...(hasGoMod ? ['COPY go.mod go.sum* ./', `RUN ${installCmd}`] : []),
      'COPY . .',
      `RUN mkdir -p /out && ${buildCmd}`,
      '',
      'FROM alpine:3.21',
      'WORKDIR /app',
      'RUN apk add --no-cache ca-certificates tzdata && addgroup -g 1000 semay 2>/dev/null || true && adduser -D -u 1000 -G semay semay 2>/dev/null || true',
      'COPY --from=builder /out/server /app/server',
      'RUN chown -R 1000:1000 /app && chmod +x /app/server',
      'USER 1000:1000',
      `ENV PORT=${containerPort}`,
      `EXPOSE ${containerPort}`,
      customStart
        ? `CMD ["sh", "-c", "${escapeShellCmd(customStart)}"]`
        : 'CMD ["/app/server"]',
    ].join('\n');
  }

  // 4. .NET / ASP.NET Core
  if (runtime === 'dotnet') {
    const validatedRv = selectRuntimeVersion('dotnet', 'dotnet:8.0');
    const dotnetVer = validatedRv.split(':')[1] || '8.0';
    const sdkImage = `mcr.microsoft.com/dotnet/sdk:${dotnetVer}-alpine`;
    const runtimeImage = `mcr.microsoft.com/dotnet/aspnet:${dotnetVer}-alpine`;

    const csprojs = findMatchingFiles(projectDir, '.csproj', 2);
    let dllName = '';
    if (csprojs.length > 0) {
      const firstCsproj = csprojs[0];
      dllName = path.basename(firstCsproj, '.csproj');
      try {
        const xml = fs.readFileSync(firstCsproj, 'utf8');
        const asmMatch = xml.match(/<AssemblyName>([^<]+)<\/AssemblyName>/i);
        if (asmMatch && /^[A-Za-z0-9._-]+$/.test(asmMatch[1].trim())) dllName = asmMatch[1].trim();
      } catch {}
    }

    const installCmd = userCommand(project.installCommand, 'Install command') || 'dotnet restore';
    const targetProjectArg =
      csprojs.length > 0
        ? ` "${path.relative(projectDir, csprojs[0]).replace(/\\/g, '/')}"`
        : '';
    const buildCmd =
      userCommand(project.buildCommand, 'Build command') ||
      `dotnet publish${targetProjectArg} -c Release -o /app/publish --no-restore`;
    const customStart = userCommand(project.startCommand, 'Start command');
    const defaultStart = dllName
      ? `dotnet /app/${dllName}.dll`
      : 'DLL=$(ls -1 /app/*.dll | grep -v "\\.Views\\.dll$" | head -n 1); exec dotnet "$DLL"';

    return [
      `FROM ${sdkImage} AS builder`,
      'WORKDIR /src',
      'COPY . .',
      `RUN ${installCmd}`,
      `RUN ${buildCmd}`,
      '',
      `FROM ${runtimeImage}`,
      'WORKDIR /app',
      'RUN addgroup -g 1000 semay 2>/dev/null || true && adduser -D -u 1000 -G semay semay 2>/dev/null || true',
      'COPY --from=builder /app/publish /app',
      'RUN chown -R 1000:1000 /app',
      'USER 1000:1000',
      `ENV PORT=${containerPort}`,
      `ENV ASPNETCORE_URLS=http://0.0.0.0:${containerPort}`,
      'ENV DOTNET_EnableDiagnostics=0',
      `EXPOSE ${containerPort}`,
      `CMD ["sh", "-c", "${escapeShellCmd(customStart || defaultStart)}"]`,
    ].join('\n');
  }

  // 5. Python (FastAPI, Django, Flask, generic)
  if (runtime === 'python') {
    const entry = fs.existsSync(path.resolve(projectDir, 'main.py'))
      ? 'main.py'
      : fs.existsSync(path.resolve(projectDir, 'app.py'))
        ? 'app.py'
        : 'manage.py';

    let pythonStartCmd = `python ${entry}`;
    if (userCommand(project.startCommand, 'Start command')) {
      pythonStartCmd = userCommand(project.startCommand, 'Start command');
    } else if (fs.existsSync(path.resolve(projectDir, 'manage.py'))) {
      pythonStartCmd = `python manage.py runserver 0.0.0.0:${containerPort}`;
    } else if (
      fs.existsSync(path.resolve(projectDir, 'main.py')) &&
      fs
        .readFileSync(path.resolve(projectDir, 'main.py'), 'utf8')
        .includes('FastAPI')
    ) {
      pythonStartCmd = `uvicorn main:app --host 0.0.0.0 --port ${containerPort}`;
    } else if (
      fs.existsSync(path.resolve(projectDir, 'app.py')) &&
      fs
        .readFileSync(path.resolve(projectDir, 'app.py'), 'utf8')
        .includes('Flask')
    ) {
      pythonStartCmd = `gunicorn --bind 0.0.0.0:${containerPort} app:app`;
    }

    const validatedRv = selectRuntimeVersion('python', 'python:3.11');
    const pythonImage =
      SUPPORTED_RUNTIME_IMAGES[validatedRv] || 'python:3.11-slim';

    return [
      `FROM ${pythonImage}`,
      'WORKDIR /app',
      'COPY . .',
      userCommand(project.installCommand, 'Install command')
        ? `RUN ${userCommand(project.installCommand, 'Install command')}`
        : 'RUN if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; fi',
      ...(userCommand(project.buildCommand, 'Build command')
        ? [`RUN ${userCommand(project.buildCommand, 'Build command')}`]
        : []),
      'RUN addgroup --gid 1000 semay 2>/dev/null || true && adduser --disabled-password --gecos "" --uid 1000 --gid 1000 semay 2>/dev/null || true && chown -R 1000:1000 /app',
      'USER 1000:1000',
      `ENV PORT=${containerPort}`,
      `EXPOSE ${containerPort}`,
      `CMD ["sh", "-c", "${escapeShellCmd(pythonStartCmd)}"]`,
    ].join('\n');
  }

  // 6. Node.js / Next.js
  const pkgPath = path.resolve(projectDir, 'package.json');
  let startCmd = userCommand(project.startCommand, 'Start command') || 'npm start';
  if (!userCommand(project.startCommand, 'Start command') && fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const scripts = pkg.scripts || {};
      if (scripts['start:prod']) startCmd = 'npm run start:prod';
      else if (scripts.start) startCmd = 'npm start';
      else if (scripts.dev) startCmd = 'npm run dev';
      else if (pkg.main && /^[A-Za-z0-9._/-]+$/.test(String(pkg.main))) startCmd = `node ${pkg.main}`;
    } catch {}
  }

  const hasLockfile = fs.existsSync(
    path.resolve(projectDir, 'package-lock.json'),
  );
  const requestedInstall =
    userCommand(project.installCommand, 'Install command') ||
    'npm install --production=false';
  const installCmd =
    requestedInstall === 'npm ci' && !hasLockfile
      ? 'npm install --production=false'
      : requestedInstall;
  const buildCmd =
    userCommand(project.buildCommand, 'Build command') ||
    'if grep -q \'"build"\' package.json; then npm run build; fi';
  const validatedRv = selectRuntimeVersion('node', 'node:20');
  const nodeImage = SUPPORTED_RUNTIME_IMAGES[validatedRv] || 'node:20-alpine';

  return [
    `FROM ${nodeImage}`,
    'WORKDIR /app',
    'COPY package*.json ./',
    `RUN ${installCmd}`,
    'COPY . .',
    `RUN ${buildCmd}`,
    'RUN mkdir -p /app/.next/cache && chown -R 1000:1000 /app',
    'USER 1000:1000',
    'ENV NODE_ENV=production',
    'ENV HOSTNAME=0.0.0.0',
    `ENV PORT=${containerPort}`,
    `EXPOSE ${containerPort}`,
    `CMD ["sh", "-c", "${escapeShellCmd(startCmd)}"]`,
  ].join('\n');
}
