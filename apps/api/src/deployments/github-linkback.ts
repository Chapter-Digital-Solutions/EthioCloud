/**
 * GitHub link-back for deployments: commit status + one upserted PR comment.
 *
 * Auth: the project owner's GitHub OAuth token (scope includes `repo`, see
 * github.strategy). There is no Semay GitHub App yet, so statuses/comments
 * appear as the owner. If the owner never linked GitHub, or the token was
 * revoked, link-back is skipped silently — deployment must never fail
 * because GitHub reporting failed. A GitHub App (installation tokens,
 * checks API) is the proper long-term identity; see slice report.
 *
 * The PR comment carries a hidden marker per project so re-deploys edit the
 * same comment instead of spamming the PR. No comment id is stored (no
 * schema for it); we find it by scanning recent PR comments.
 */

export type LinkbackState = 'pending' | 'success' | 'failure' | 'error';

export interface LinkbackTarget {
  /** owner/repo */
  repoFullName: string;
  commitSha: string;
  environment: 'PRODUCTION' | 'PREVIEW';
  prNumber?: number | null;
  projectId: string;
  projectName: string;
}

type FetchFn = typeof fetch;

export function parseRepoFullNameFromUrl(
  repositoryUrl?: string | null,
): string | null {
  if (!repositoryUrl) return null;
  const match = String(repositoryUrl)
    .trim()
    .match(
      /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/i,
    );
  if (!match || match[1].includes('..')) return null;
  return match[1];
}

export function linkbackContext(environment: string): string {
  return environment === 'PREVIEW' ? 'semay/preview' : 'semay/production';
}

export function prCommentMarker(projectId: string): string {
  return `<!-- semay-deployment:${projectId} -->`;
}

export function buildPrCommentBody(input: {
  projectId: string;
  projectName: string;
  state: LinkbackState;
  previewUrl?: string | null;
  consoleUrl?: string | null;
  commitSha: string;
  protectedPreview?: boolean;
}): string {
  const marker = prCommentMarker(input.projectId);
  const shortSha = input.commitSha.slice(0, 7);
  const lines: string[] = [marker, `### Semay preview — ${input.projectName}`, ''];
  if (input.state === 'pending') {
    lines.push(`⏳ Building preview for \`${shortSha}\`…`);
  } else if (input.state === 'success') {
    lines.push(`✅ Preview ready for \`${shortSha}\``);
    if (input.previewUrl) lines.push('', `**Preview:** ${input.previewUrl}`);
    if (input.protectedPreview) {
      lines.push(
        '',
        '🔒 This preview is password-protected (deployment protection is on for this project).',
      );
    }
  } else {
    lines.push(`❌ Preview deployment failed for \`${shortSha}\`.`);
  }
  if (input.consoleUrl) {
    lines.push('', `[View deployment in Semay](${input.consoleUrl})`);
  }
  lines.push(
    '',
    '_Preview is removed automatically when this PR closes, and expires after the project preview TTL._',
  );
  return lines.join('\n');
}

async function githubRequest(
  fetchFn: FetchFn,
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; json: any }> {
  const res = await fetchFn(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'User-Agent': 'Semay-App',
      Accept: 'application/vnd.github+json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json: any = null;
  try {
    json = await res.json();
  } catch {}
  return { ok: res.ok, status: res.status, json };
}

/**
 * Post/update link-back. Returns what actually happened so callers can log
 * honestly. Never throws; never includes the token in results or errors.
 */
export async function reportDeploymentToGithub(input: {
  token?: string | null;
  target: LinkbackTarget;
  state: LinkbackState;
  description: string;
  targetUrl?: string | null;
  previewUrl?: string | null;
  protectedPreview?: boolean;
  fetchFn?: FetchFn;
}): Promise<{ statusPosted: boolean; commentPosted: boolean; skipped?: string }> {
  const { token, target } = input;
  if (!token) return { statusPosted: false, commentPosted: false, skipped: 'no-github-token' };
  if (!/^[0-9a-f]{7,40}$/i.test(target.commitSha || '')) {
    return { statusPosted: false, commentPosted: false, skipped: 'no-commit-sha' };
  }
  const fetchFn = input.fetchFn || fetch;
  let statusPosted = false;
  let commentPosted = false;
  try {
    const status = await githubRequest(
      fetchFn,
      token,
      'POST',
      `/repos/${target.repoFullName}/statuses/${target.commitSha}`,
      {
        state: input.state,
        context: linkbackContext(target.environment),
        description: input.description.slice(0, 140),
        ...(input.targetUrl ? { target_url: input.targetUrl } : {}),
      },
    );
    statusPosted = status.ok;
  } catch {}
  if (target.environment === 'PREVIEW' && target.prNumber) {
    try {
      const body = buildPrCommentBody({
        projectId: target.projectId,
        projectName: target.projectName,
        state: input.state,
        previewUrl: input.previewUrl,
        consoleUrl: input.targetUrl,
        commitSha: target.commitSha,
        protectedPreview: input.protectedPreview,
      });
      const marker = prCommentMarker(target.projectId);
      const list = await githubRequest(
        fetchFn,
        token,
        'GET',
        `/repos/${target.repoFullName}/issues/${target.prNumber}/comments?per_page=100&sort=created&direction=desc`,
      );
      const existing = Array.isArray(list.json)
        ? list.json.find(
            (c: any) => typeof c?.body === 'string' && c.body.includes(marker),
          )
        : null;
      const res = existing?.id
        ? await githubRequest(
            fetchFn,
            token,
            'PATCH',
            `/repos/${target.repoFullName}/issues/comments/${existing.id}`,
            { body },
          )
        : await githubRequest(
            fetchFn,
            token,
            'POST',
            `/repos/${target.repoFullName}/issues/${target.prNumber}/comments`,
            { body },
          );
      commentPosted = res.ok;
    } catch {}
  }
  return { statusPosted, commentPosted };
}

export function consoleDeploymentUrl(
  projectId: string,
  deploymentId?: string,
): string {
  const base = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  return deploymentId
    ? `${base}/projects/${projectId}?tab=deployments&deployment=${deploymentId}`
    : `${base}/projects/${projectId}?tab=deployments`;
}
