jest.mock('@nestjs/bullmq', () => ({
  InjectQueue: () => () => {},
}));
jest.mock('bullmq', () => ({}));

import { DeploymentsService } from './deployments.service';

function makeService() {
  const prisma = {
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  } as any;
  return new DeploymentsService(
    prisma,
    { decrypt: jest.fn((v: string) => v.replace(/^enc\(|\)$/g, '')) } as any,
    {} as any,
    { emitLog: jest.fn(), emitStatus: jest.fn() } as any,
    { add: jest.fn() } as any,
  );
}

const project = {
  id: 'proj-1',
  name: 'demo',
  envVars: [
    { key: 'SHARED', value: 'enc(all)', environment: 'ALL' },
    { key: 'API_URL', value: 'enc(prod-url)', environment: 'PRODUCTION' },
    { key: 'API_URL', value: 'enc(preview-url)', environment: 'PREVIEW' },
    { key: 'PROD_SECRET', value: 'enc(s3cret)', environment: 'PRODUCTION' },
    { key: 'DEV_ONLY', value: 'enc(dev)', environment: 'DEVELOPMENT' },
    { key: 'OVERRIDE_ME', value: 'enc(all-value)', environment: 'ALL' },
    { key: 'OVERRIDE_ME', value: 'enc(preview-value)', environment: 'PREVIEW' },
  ],
};

describe('per-environment env var injection', () => {
  it('preview gets ALL + PREVIEW only; production secrets never leak in', () => {
    const svc: any = makeService();
    const resolved = svc.resolveProjectWithDecryptedEnv(project, 'PREVIEW');
    const map = Object.fromEntries(resolved.envVars.map((v: any) => [v.key, v.value]));
    expect(map).toEqual({
      SHARED: 'all',
      API_URL: 'preview-url',
      OVERRIDE_ME: 'preview-value',
    });
  });

  it('production gets ALL + PRODUCTION only', () => {
    const svc: any = makeService();
    const resolved = svc.resolveProjectWithDecryptedEnv(project, 'PRODUCTION');
    const map = Object.fromEntries(resolved.envVars.map((v: any) => [v.key, v.value]));
    expect(map).toEqual({
      SHARED: 'all',
      API_URL: 'prod-url',
      PROD_SECRET: 's3cret',
      OVERRIDE_ME: 'all-value',
    });
  });
});
