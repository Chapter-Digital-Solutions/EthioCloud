import * as path from 'path';

/**
 * Single source of truth for on-disk data roots.
 *
 * In production the API runs in a container while the Docker daemon is on
 * the host: bind-mount sources are interpreted by the daemon on the host,
 * so the API container and the host must see these directories at the SAME
 * absolute path. Operators set SEMAY_DATA_DIR / SEMAY_BUILDS_DIR and
 * bind-mount those paths identically (see docker-compose.prod.yml and
 * AppRunnerService, which already honors both). Every platform feature
 * must derive its root from here — never from process.cwd() directly —
 * or its files land inside the container and vanish / fail to mount.
 */

export function semayDataDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.SEMAY_DATA_DIR?.trim()
    ? path.resolve(env.SEMAY_DATA_DIR.trim())
    : path.resolve(process.cwd(), 'data');
}

export function semayBuildsDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.SEMAY_BUILDS_DIR?.trim()
    ? path.resolve(env.SEMAY_BUILDS_DIR.trim())
    : path.resolve(process.cwd(), 'builds');
}

/** Compute (pods/volumes/workers/pipelines) root: <SEMAY_DATA_DIR>/compute. */
export function computeRootDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(semayDataDir(env), 'compute');
}

/** Media optimizer cache: <SEMAY_DATA_DIR>/media-cache. */
export function mediaCacheRootDir(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(semayDataDir(env), 'media-cache');
}

/**
 * Startup consistency check. Returns human-readable warnings (empty when
 * the configuration is coherent). Callers log them loudly; in production a
 * missing SEMAY_DATA_DIR/SEMAY_BUILDS_DIR almost certainly means tenant
 * data is being written inside the API container instead of the
 * bind-mounted host paths the Docker daemon sees.
 */
export function dataRootWarnings(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const warnings: string[] = [];
  const dataSet = Boolean(env.SEMAY_DATA_DIR?.trim());
  const buildsSet = Boolean(env.SEMAY_BUILDS_DIR?.trim());
  if (dataSet !== buildsSet) {
    warnings.push(
      `SEMAY_DATA_DIR and SEMAY_BUILDS_DIR must be set together (data=${dataSet ? semayDataDir(env) : 'unset'}, builds=${buildsSet ? semayBuildsDir(env) : 'unset'}). One of them falling back to process.cwd() means bind mounts will not line up with the Docker host.`,
    );
  }
  if (!dataSet && env.NODE_ENV === 'production') {
    warnings.push(
      `SEMAY_DATA_DIR is not set in production: compute/pipeline/media data will be written under ${semayDataDir(env)} (process.cwd()/data), which the Docker daemon on the host cannot see at the same path. Set SEMAY_DATA_DIR and SEMAY_BUILDS_DIR to the bind-mounted host paths.`,
    );
  }
  if (dataSet && !path.isAbsolute(env.SEMAY_DATA_DIR!.trim())) {
    warnings.push(
      `SEMAY_DATA_DIR='${env.SEMAY_DATA_DIR}' is relative; it resolved to ${semayDataDir(env)}. Use an absolute path identical inside the container and on the Docker host.`,
    );
  }
  if (buildsSet && !path.isAbsolute(env.SEMAY_BUILDS_DIR!.trim())) {
    warnings.push(
      `SEMAY_BUILDS_DIR='${env.SEMAY_BUILDS_DIR}' is relative; it resolved to ${semayBuildsDir(env)}. Use an absolute path identical inside the container and on the Docker host.`,
    );
  }
  // Internal consistency: derived roots must live under the data dir.
  const data = semayDataDir(env);
  for (const [label, root] of [
    ['compute', computeRootDir(env)],
    ['media-cache', mediaCacheRootDir(env)],
  ] as const) {
    if (root !== data && !root.startsWith(data + path.sep)) {
      warnings.push(
        `Data root mismatch: ${label} root ${root} is not under SEMAY_DATA_DIR ${data}.`,
      );
    }
  }
  return warnings;
}
