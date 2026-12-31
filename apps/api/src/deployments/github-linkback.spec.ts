import {
  buildPrCommentBody,
  parseRepoFullNameFromUrl,
  prCommentMarker,
  reportDeploymentToGithub,
} from './github-linkback';

const target = {
  repoFullName: 'semay/sheger',
  commitSha: 'abcdef1234567890',
  environment: 'PREVIEW' as const,
  prNumber: 7,
  projectId: 'proj-1',
  projectName: 'sheger',
};

function fakeFetch(responses: Array<{ ok: boolean; json?: any }>) {
  const calls: Array<{ url: string; method: string; body?: any; auth?: string }> = [];
  const fetchFn = jest.fn(async (url: string, init: any) => {
    calls.push({
      url,
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
      auth: init.headers.Authorization,
    });
    const next = responses.shift() || { ok: true, json: {} };
    return {
      ok: next.ok,
      status: next.ok ? 200 : 403,
      json: async () => next.json ?? {},
    } as any;
  });
  return { fetchFn: fetchFn as any, calls };
}

describe('github link-back', () => {
  it('parses only strict github.com repo URLs', () => {
    expect(parseRepoFullNameFromUrl('https://github.com/semay/sheger')).toBe('semay/sheger');
    expect(parseRepoFullNameFromUrl('https://github.com/semay/sheger.git')).toBe('semay/sheger');
    expect(parseRepoFullNameFromUrl('https://evil.com/semay/sheger')).toBeNull();
    expect(parseRepoFullNameFromUrl('https://github.com/semay/sheger/issues')).toBeNull();
    expect(parseRepoFullNameFromUrl(null)).toBeNull();
  });

  it('posts pending status and creates the PR comment', async () => {
    const { fetchFn, calls } = fakeFetch([
      { ok: true },
      { ok: true, json: [] },
      { ok: true },
    ]);
    const res = await reportDeploymentToGithub({
      token: 'tok-secret',
      target,
      state: 'pending',
      description: 'building',
      targetUrl: 'https://console.example/projects/proj-1',
      fetchFn,
    });
    expect(res).toEqual({ statusPosted: true, commentPosted: true });
    expect(calls[0].url).toContain('/repos/semay/sheger/statuses/abcdef1234567890');
    expect(calls[0].body.context).toBe('semay/preview');
    expect(calls[2].method).toBe('POST');
    expect(calls[2].body.body).toContain(prCommentMarker('proj-1'));
    expect(JSON.stringify(calls.map((c) => c.body))).not.toContain('tok-secret');
  });

  it('edits the existing marked comment instead of spamming the PR', async () => {
    const { fetchFn, calls } = fakeFetch([
      { ok: true },
      { ok: true, json: [{ id: 99, body: `old ${prCommentMarker('proj-1')}` }] },
      { ok: true },
    ]);
    const res = await reportDeploymentToGithub({
      token: 'tok',
      target,
      state: 'success',
      description: 'ready',
      previewUrl: 'https://sheger-pr-7.semay.et',
      protectedPreview: true,
      fetchFn,
    });
    expect(res.commentPosted).toBe(true);
    expect(calls[2].method).toBe('PATCH');
    expect(calls[2].url).toContain('/issues/comments/99');
    expect(calls[2].body.body).toContain('https://sheger-pr-7.semay.et');
    expect(calls[2].body.body).toContain('password-protected');
  });

  it('skips silently without a token and never throws on GitHub failure', async () => {
    await expect(
      reportDeploymentToGithub({
        token: null,
        target,
        state: 'success',
        description: 'ready',
      }),
    ).resolves.toMatchObject({ skipped: 'no-github-token' });

    const boom = jest.fn(async () => {
      throw new Error('network down');
    }) as any;
    await expect(
      reportDeploymentToGithub({
        token: 'tok',
        target,
        state: 'failure',
        description: 'failed',
        fetchFn: boom,
      }),
    ).resolves.toEqual({ statusPosted: false, commentPosted: false });
  });

  it('comment body never invents a preview URL', () => {
    const body = buildPrCommentBody({
      projectId: 'p',
      projectName: 'x',
      state: 'failure',
      commitSha: 'abcdef1234',
    });
    expect(body).toContain('failed');
    expect(body).not.toContain('http');
  });
});
