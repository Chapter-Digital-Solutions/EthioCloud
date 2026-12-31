import {
  isPrivateOrReservedIp,
  normalizeHealthPath,
  validateBranchName,
  validateCommitHash,
  validateContainerId,
  validateEnvVars,
  validateRepositoryUrl,
  validateSingleLineCommand,
  validateUserImageReference,
} from './deploy-input.validation';

describe('deploy input validation (hostile inputs)', () => {
  describe('branch names', () => {
    it.each([
      'main; rm -rf /',
      '$(curl evil.example)',
      '-upload-pack=touch /tmp/pwn',
      '--force',
      'a..b',
      'feat branch',
      'branch@{upstream}',
      'a//b',
      '/absolute',
      'trailing.lock',
      'back\\slash',
    ])('rejects %s', (branch) => {
      expect(() => validateBranchName(branch)).toThrow(/Invalid branch/);
    });

    it.each(['main', 'feature/login-page', 'release-1.2.3', 'fix_42'])(
      'accepts %s',
      (branch) => {
        expect(validateBranchName(branch)).toBe(branch);
      },
    );
  });

  describe('repository URLs', () => {
    it.each([
      'http://github.com/acme/app.git',
      'https://user:token@github.com/acme/app.git',
      'https://github.com@evil.example/acme/app.git',
      'ssh://git@github.com/acme/app.git',
      'git@github.com:acme/app.git',
      'https://127.0.0.1/acme/app.git',
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost/acme/app.git',
      'https://github.com:8443/acme/app.git',
      'https://github.com/acme/app.git?x=1',
      'https://evil.example/acme/app.git',
      'https://github.com/acme/../etc/passwd',
      'file:///etc/passwd',
      'ext::sh -c id',
    ])('rejects %s', (url) => {
      expect(() => validateRepositoryUrl(url)).toThrow();
    });

    it('accepts allowlisted https hosts', () => {
      expect(validateRepositoryUrl('https://github.com/acme/app.git')).toBe(
        'https://github.com/acme/app.git',
      );
      expect(validateRepositoryUrl('https://gitlab.com/acme/app')).toContain(
        'gitlab.com',
      );
    });
  });

  describe('user image references', () => {
    it.each([
      'nginx',
      'nginx:latest',
      'ghcr.io/acme/app:latest',
      'localhost:5000/app:v1',
      '127.0.0.1/app:v1',
      'evil.example/app:v1',
      'semay/other-tenant-app:dep123',
      'docker.io/semay/victim:v1',
      'ghcr.io/Acme/App:v1',
      'app:v1; rm -rf /',
      '--privileged',
      'ghcr.io/acme/app@sha256:nothex',
    ])('rejects %s', (image) => {
      expect(() => validateUserImageReference(image)).toThrow();
    });

    it('accepts pinned public images', () => {
      expect(validateUserImageReference('nginx:1.27-alpine').registry).toBe(
        'docker.io',
      );
      expect(
        validateUserImageReference('ghcr.io/acme/app:v1.2.3').tag,
      ).toBe('v1.2.3');
      const digest = `ghcr.io/acme/app@sha256:${'a'.repeat(64)}`;
      expect(validateUserImageReference(digest).digest).toContain('sha256:');
    });
  });

  describe('env vars', () => {
    it('rejects newline injection into the env file', () => {
      expect(() =>
        validateEnvVars([
          { key: 'SAFE', value: 'ok\nLD_PRELOAD=/tmp/evil.so' },
        ]),
      ).toThrow(/newline/);
    });

    it('rejects malformed keys', () => {
      expect(() => validateEnvVars([{ key: 'A B', value: 'x' }])).toThrow(
        /Invalid environment/,
      );
      expect(() => validateEnvVars([{ key: '1ABC', value: 'x' }])).toThrow();
    });

    it('drops reserved keys and duplicates', () => {
      const out = validateEnvVars([
        { key: 'PORT', value: '9999' },
        { key: 'NODE_ENV', value: 'development' },
        { key: 'API_KEY', value: 'one' },
        { key: 'API_KEY', value: 'two' },
      ]);
      expect(out).toEqual([{ key: 'API_KEY', value: 'one' }]);
    });
  });

  describe('commands', () => {
    it('rejects multi-line commands (Dockerfile injection)', () => {
      expect(() =>
        validateSingleLineCommand('npm run build\nUSER root', 'Build command'),
      ).toThrow(/single line/);
    });
  });

  describe('misc', () => {
    it('validates container ids and rejects flag injection', () => {
      expect(validateContainerId('abc123def456')).toBe('abc123def456');
      expect(() => validateContainerId('--privileged')).toThrow();
      expect(() => validateContainerId('a; rm -rf /')).toThrow();
    });

    it('validates commit hashes', () => {
      expect(validateCommitHash('ABC1234')).toBe('abc1234');
      expect(validateCommitHash('')).toBeNull();
      expect(() => validateCommitHash('main;id')).toThrow();
    });

    it('classifies private/reserved IPs', () => {
      for (const ip of [
        '127.0.0.1',
        '10.0.0.5',
        '172.16.0.1',
        '192.168.1.1',
        '169.254.169.254',
        '100.64.0.1',
        '::1',
        'fd00::1',
        'fe80::1',
        '::ffff:127.0.0.1',
      ]) {
        expect(isPrivateOrReservedIp(ip)).toBe(true);
      }
      expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
      expect(isPrivateOrReservedIp('140.82.121.4')).toBe(false);
    });

    it('normalizes hostile health paths to /', () => {
      expect(normalizeHealthPath('/healthz')).toBe('/healthz');
      expect(normalizeHealthPath('//evil.example/x')).toBe('/');
      expect(normalizeHealthPath('/a b\r\nInjected: 1')).toBe('/');
    });
  });
});
