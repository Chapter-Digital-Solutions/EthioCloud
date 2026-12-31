import { EmailService } from './email.service';

describe('EmailService delivery log', () => {
  const oldEnv = { ...process.env };
  beforeEach(() => {
    delete process.env.SMTP_USER; delete process.env.SMTP_PASS; delete process.env.RESEND_API_KEY;
    process.env.NODE_ENV = 'test';
  });
  afterAll(() => { process.env = oldEnv; });

  it('dev-logs receipt and records delivery', async () => {
    const created: any[] = [];
    const prisma: any = { emailDelivery: { create: jest.fn(async ({ data }: any) => { created.push(data); return data; }) } };
    const svc = new EmailService(prisma);
    await svc.sendReceiptEmail('user@example.com', 'Pro', 1800, 'tx-1');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ template: 'receipt', status: 'DEV_LOGGED', provider: 'dev-log' });
  });

  it('templates render spend guard and deploy failed', async () => {
    const created: any[] = [];
    const prisma: any = { emailDelivery: { create: jest.fn(async ({ data }: any) => { created.push(data); return data; }) } };
    const svc = new EmailService(prisma);
    await svc.sendSpendGuardWarningEmail('u@example.com', 2500, 2100);
    await svc.sendDeployFailedEmail('u@example.com', 'shop', 'build error');
    await svc.sendSupportReplyEmail('u@example.com', 'Help', 'We fixed it.');
    expect(created.map((c) => c.template)).toEqual(['spend-guard', 'deploy-failed', 'support-reply']);
  });
});
