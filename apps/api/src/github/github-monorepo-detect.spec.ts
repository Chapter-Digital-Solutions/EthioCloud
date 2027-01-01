jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import { BadRequestException } from '@nestjs/common';
import { GithubService } from './github.service';

const TREE = {
  truncated: false,
  tree: [
    { type: 'blob', path: 'client/package.json' },
    { type: 'blob', path: 'client/vite.config.js' },
    { type: 'blob', path: 'server/package.json' },
  ],
};

function makeService(accessToken: string | null) {
  const prisma: any = {
    oAuthAccount: {
      findFirst: jest.fn().mockResolvedValue(
        accessToken ? { accessToken } : null,
      ),
    },
  };
  return new GithubService(prisma, {} as any);
}

describe('GithubService.detectMonorepo', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('retries without auth when a stale saved token gets 401 for a public repo', async () => {
    const svc = makeService('stale-token');
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 401 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => TREE,
      });
    global.fetch = fetchMock as any;

    const res = await svc.detectMonorepo(
      'user-1',
      'tsediworku123/Syncwrite',
      'main',
    );

    expect(res.repository).toBe('tsediworku123/Syncwrite');
    expect(res.isMonorepo).toBe(true);
    expect(res.services.length).toBe(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      'Bearer stale-token',
    );
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBeUndefined();
  });

  it('still fails with a clear message when GitHub rejects both attempts', async () => {
    const svc = makeService('stale-token');
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 401 });
    global.fetch = fetchMock as any;

    await expect(
      svc.detectMonorepo('user-1', 'tsediworku123/PrivateRepo', 'main'),
    ).rejects.toThrow(BadRequestException);
    await expect(
      svc.detectMonorepo('user-1', 'tsediworku123/PrivateRepo', 'main'),
    ).rejects.toThrow(/Reconnect GitHub in Settings/);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
