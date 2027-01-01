import { BadRequestException } from '@nestjs/common';
import * as dns from 'dns/promises';
import * as net from 'net';

/**
 * Hostile-input validation for everything a tenant can influence that later
 * reaches a child process, a Dockerfile, a container spec, or the network.
 * All execution is argv-only; these checks are defence in depth so that a
 * value stored in the DB (by any route, including webhooks and imports)
 * cannot become an option-injection, SSRF, or cross-tenant reference.
 */

const DEFAULT_GIT_HOSTS = [
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'codeberg.org',
];

const DEFAULT_IMAGE_REGISTRIES = [
  'docker.io',
  'index.docker.io',
  'registry-1.docker.io',
  'ghcr.io',
  'quay.io',
  'registry.gitlab.com',
  'gcr.io',
  'public.ecr.aws',
];

function envList(name: string, fallback: string[]): string[] {
  const raw = process.env[name];
  if (!raw || !raw.trim()) return fallback;
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** True for loopback / private / link-local / CGNAT / metadata addresses. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (!v) return true; // unparseable: fail closed
  if (v === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fe8') || lower.startsWith('fe9')) return true;
    if (lower.startsWith('fea') || lower.startsWith('feb')) return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('ff')) return true; // multicast
    const mapped = lower.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateOrReservedIp(mapped[1]);
    return false;
  }
  const [a, b] = ip.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast / reserved
  return false;
}

export function validateBranchName(raw: unknown): string {
  const branch = typeof raw === 'string' ? raw.trim() : '';
  if (
    !branch ||
    branch.length > 100 ||
    branch.startsWith('-') ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.endsWith('.lock') ||
    branch.includes('..') ||
    branch.includes('//') ||
    branch.includes('@{') ||
    branch === '@' ||
    /[\s~^:?*[\\\x00-\x1f\x7f]/.test(branch) ||
    !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch)
  ) {
    throw new BadRequestException(
      `Invalid branch name '${String(raw).slice(0, 60)}'. Use a normal Git branch name (letters, numbers, '.', '_', '-', '/').`,
    );
  }
  return branch;
}

export function validateCommitHash(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const hash = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[0-9a-fA-F]{7,40}$/.test(hash)) {
    throw new BadRequestException(
      'Invalid commit hash. Provide a 7-40 character hexadecimal Git commit SHA, or omit it to build the branch head.',
    );
  }
  return hash.toLowerCase();
}

/**
 * Repository URLs are fetched by `git clone` on the platform host, so they
 * are an SSRF surface: https only, no embedded credentials, allowlisted
 * public Git hosts (extend with GIT_ALLOWED_HOSTS), no IP literals, no
 * non-standard ports, no query/fragment.
 */
export function validateRepositoryUrl(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new BadRequestException(
      'Invalid repository URL. Use an https:// URL on an allowed Git host (github.com, gitlab.com, bitbucket.org, codeberg.org).',
    );
  }
  if (url.protocol !== 'https:') {
    throw new BadRequestException(
      'Repository URL must use https:// (http://, ssh:// and git:// are not accepted).',
    );
  }
  if (url.username || url.password) {
    throw new BadRequestException(
      'Repository URL must not contain embedded credentials. Connect the Git account instead; tokens are never put in URLs.',
    );
  }
  if (url.port && url.port !== '443') {
    throw new BadRequestException(
      'Repository URL must not specify a non-standard port.',
    );
  }
  if (url.search || url.hash) {
    throw new BadRequestException(
      'Repository URL must not contain a query string or fragment.',
    );
  }
  const host = url.hostname.toLowerCase();
  if (net.isIP(host) || host === 'localhost' || host.endsWith('.local')) {
    throw new BadRequestException(
      'Repository URL host must be a public Git host name, not an IP address or local name.',
    );
  }
  const allowed = envList('GIT_ALLOWED_HOSTS', DEFAULT_GIT_HOSTS);
  if (!allowed.includes(host)) {
    throw new BadRequestException(
      `Repository host '${host}' is not allowed. Allowed hosts: ${allowed.join(', ')} (operators can extend GIT_ALLOWED_HOSTS).`,
    );
  }
  if (
    !/^\/[A-Za-z0-9._~/-]+$/.test(url.pathname) ||
    url.pathname.includes('..') ||
    /(?:^|\/)\.\.(?:\/|$)/.test(value) // URL parser normalizes .. away
  ) {
    throw new BadRequestException('Invalid repository path in URL.');
  }
  return url.toString();
}

/**
 * Resolve the repo host and refuse private answers (DNS-rebinding guard).
 * There is an inherent TOCTOU window before git resolves again; the host
 * allowlist above is the primary control, this catches poisoned DNS.
 */
export async function assertRepositoryHostResolvesPublic(
  repoUrl: string,
): Promise<void> {
  let host: string;
  try {
    host = new URL(repoUrl).hostname;
  } catch {
    throw new BadRequestException('Invalid repository URL.');
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    throw new BadRequestException(
      `Could not resolve repository host '${host}'. Check the URL and try again.`,
    );
  }
  if (
    addresses.length === 0 ||
    addresses.some((a) => isPrivateOrReservedIp(a.address))
  ) {
    throw new BadRequestException(
      `Repository host '${host}' resolves to a non-public address and was refused.`,
    );
  }
}

export interface ParsedImageReference {
  reference: string;
  registry: string;
  repository: string;
  tag: string | null;
  digest: string | null;
}

/**
 * User-supplied prebuilt images: explicit immutable-ish reference (tag other
 * than `latest`, or a sha256 digest), allowlisted public registries
 * (extend with IMAGE_ALLOWED_REGISTRIES), never the platform's own
 * `semay/*` tenant images (that would let one tenant run another's build).
 */
export function validateUserImageReference(raw: unknown): ParsedImageReference {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const fail = (msg: string): never => {
    throw new BadRequestException(msg);
  };
  if (!value || value.length > 255 || /[\s\x00-\x1f\x7f]/.test(value)) {
    fail('Enter a valid image reference, for example ghcr.io/acme/app:v1.2.3.');
  }
  let digest: string | null = null;
  let rest = value;
  const at = value.indexOf('@');
  if (at !== -1) {
    digest = value.slice(at + 1);
    rest = value.slice(0, at);
    if (!/^sha256:[0-9a-f]{64}$/.test(digest)) {
      fail('Image digest must be a full sha256:<64 hex> digest.');
    }
  }
  const lastSlash = rest.lastIndexOf('/');
  const lastColon = rest.lastIndexOf(':');
  let tag: string | null = null;
  let namePart = rest;
  if (lastColon > lastSlash) {
    tag = rest.slice(lastColon + 1);
    namePart = rest.slice(0, lastColon);
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(tag)) {
      fail('Invalid image tag.');
    }
  }
  if (!digest && (!tag || tag === 'latest')) {
    fail(
      'Pin the image to a specific tag (not :latest) or a sha256 digest so deploys and rollbacks are reproducible.',
    );
  }
  const segments = namePart.split('/');
  let registry = 'docker.io';
  let repository = namePart;
  if (
    segments.length > 1 &&
    (segments[0].includes('.') ||
      segments[0].includes(':') ||
      segments[0] === 'localhost')
  ) {
    registry = segments[0].toLowerCase();
    repository = segments.slice(1).join('/');
  }
  if (
    registry === 'localhost' ||
    net.isIP(registry.split(':')[0]) ||
    registry.endsWith('.local') ||
    registry.endsWith('.internal')
  ) {
    fail('Images must come from a public registry, not a local/private one.');
  }
  const allowed = envList('IMAGE_ALLOWED_REGISTRIES', DEFAULT_IMAGE_REGISTRIES);
  const registryHost = registry.split(':')[0];
  const registryAllowed =
    allowed.includes(registry) ||
    allowed.includes(registryHost) ||
    allowed.some(
      (entry) => entry.startsWith('*.') && registryHost.endsWith(entry.slice(1)),
    );
  if (!registryAllowed) {
    fail(
      `Registry '${registry}' is not allowed. Allowed registries: ${allowed.join(', ')} (operators can extend IMAGE_ALLOWED_REGISTRIES).`,
    );
  }
  if (
    !/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(
      repository,
    )
  ) {
    fail("Invalid image repository name (lowercase letters, numbers, '.', '_', '-', '/').");
  }
  if (repository === 'semay' || repository.startsWith('semay/')) {
    fail('Platform-built semay/* images cannot be deployed directly; use rollback for a previous deployment of this project.');
  }
  return { reference: value, registry, repository, tag, digest };
}

/** Internal images built by the platform itself (rollback / scale). */
export function isPlatformImageReference(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^semay\/[a-z0-9][a-z0-9-]{0,100}:[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(
      value.trim(),
    )
  );
}

export function validateContainerId(raw: unknown): string {
  const id = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,127}$/.test(id)) {
    throw new Error(`Invalid container identifier '${String(raw).slice(0, 40)}'.`);
  }
  return id;
}

export function isValidContainerId(raw: unknown): boolean {
  try {
    validateContainerId(raw);
    return true;
  } catch {
    return false;
  }
}

const RESERVED_ENV_KEYS = new Set(['PORT', 'NODE_ENV']);

/**
 * Env vars are written to a docker --env-file. A newline in a value would
 * inject extra variables (e.g. LD_PRELOAD) into the tenant container, and a
 * malformed key corrupts the file, so both are rejected outright.
 */
export function validateEnvVars(
  vars: Array<{ key: string; value: string }> | undefined | null,
): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = [];
  const seen = new Set<string>();
  for (const v of vars || []) {
    const key = String(v?.key ?? '').trim();
    const value = String(v?.value ?? '');
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)) {
      throw new BadRequestException(
        `Invalid environment variable name '${key.slice(0, 40)}'. Use letters, numbers and underscores, starting with a letter or underscore.`,
      );
    }
    if (/[\r\n\x00]/.test(value)) {
      throw new BadRequestException(
        `Environment variable '${key}' contains a newline, which cannot be stored safely. Remove line breaks from the value.`,
      );
    }
    if (value.length > 32_768) {
      throw new BadRequestException(
        `Environment variable '${key}' exceeds the 32 KB value limit.`,
      );
    }
    if (RESERVED_ENV_KEYS.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, value });
  }
  if (out.length > 200) {
    throw new BadRequestException(
      'Too many environment variables (limit 200 per project).',
    );
  }
  return out;
}

/**
 * Install/build/start commands run inside the tenant's build/container by
 * design, but they are embedded into a generated Dockerfile: a newline
 * would let a command add arbitrary Dockerfile instructions (USER root,
 * extra COPY, ...), so commands must be single-line.
 */
export function validateSingleLineCommand(
  raw: string | null | undefined,
  label: string,
): string {
  const cmd = (raw || '').trim();
  if (/[\r\n\x00]/.test(cmd)) {
    throw new BadRequestException(
      `${label} must be a single line. Multi-line commands are not accepted; put complex logic in a script in your repository and call it.`,
    );
  }
  if (cmd.length > 1000) {
    throw new BadRequestException(`${label} exceeds the 1000 character limit.`);
  }
  return cmd;
}

export function normalizeHealthPath(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed) return '/';
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (
    withSlash.length > 255 ||
    /[\s\x00-\x1f\x7f\\]/.test(withSlash) ||
    withSlash.startsWith('//')
  ) {
    return '/';
  }
  return withSlash;
}

export function clampCpuLimit(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0.5;
  return Math.min(8, Math.max(0.1, Math.round(n * 100) / 100));
}

export function clampMemoryMb(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 512;
  return Math.min(16_384, Math.max(128, Math.floor(n)));
}

export function clampContainerPort(raw: unknown, fallback = 3000): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65_535) return fallback;
  return n;
}
