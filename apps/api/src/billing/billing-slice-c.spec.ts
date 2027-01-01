import * as crypto from 'crypto';
import { BillingService, DEFAULT_PLANS } from './billing.service';

/** Slice C: prod fail-closed webhooks, scheduled downgrade, preview, CSV,
 * refund request, OWNER-only ledger, checkout rate limit. */
describe('BillingService Slice C', () => {
  let service: BillingService;
  let prisma: any;
  let subs: any[];
  let payments: any[];
  let tickets: any[];
  const plans = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.id, { ...p }]));
  const attach = (s: any) => (s ? { ...s, plan: plans[s.planId] } : null);
  const savedEnv = { ...process.env };

  beforeEach(() => {
    subs = [
      {
        id: 'sub-1', userId: 'user-1', organizationId: 'org-1', planId: 'pro',
        status: 'ACTIVE', provider: 'CHAPA',
        currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 10 * 864e5),
        gracePeriodEndsAt: null, cancelledAt: null,
      },
    ];
    payments = [];
    tickets = [];
    prisma = {
      plan: {
        upsert: jest.fn(({ where, create }) => Promise.resolve(plans[where.id] || create)),
        findUnique: jest.fn(({ where }) => Promise.resolve(plans[where.id] || null)),
        findMany: jest.fn(() => Promise.resolve(Object.values(plans))),
      },
      subscription: {
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(attach(subs.find((s) => s.organizationId === where.organizationId)))),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(attach(subs.find((s) => s.userId === where.userId)))),
        findMany: jest.fn(({ where }) =>
          Promise.resolve(subs.filter((s) =>
            (where.status === undefined || s.status === where.status) &&
            (where.planId === undefined || (where.planId.not ? s.planId !== where.planId.not : s.planId === where.planId)) &&
            (where.currentPeriodEnd === undefined || s.currentPeriodEnd < where.currentPeriodEnd.lt)))),
        create: jest.fn(({ data }) => { const r = { id: 'sub-x', ...data }; subs.push(r); return Promise.resolve(attach(r)); }),
        update: jest.fn(({ where, data }) => {
          const r = subs.find((s) => s.id === where.id); Object.assign(r, data); return Promise.resolve(attach(r));
        }),
        upsert: jest.fn(({ where, update, create }) => {
          const r = subs.find((s) => s.organizationId === where.organizationId);
          if (r) { Object.assign(r, update); return Promise.resolve(attach(r)); }
          const row = { id: 'sub-y', ...create }; subs.push(row); return Promise.resolve(attach(row));
        }),
      },
      paymentTransaction: {
        create: jest.fn(({ data }) => { const r = { id: `tx-${payments.length + 1}`, createdAt: new Date(), ...data }; payments.push(r); return Promise.resolve(r); }),
        findUnique: jest.fn(({ where }) => Promise.resolve(payments.find((p) => p.txRef === where.txRef) || null)),
        findFirst: jest.fn(({ where }) => Promise.resolve(payments.find((p) => p.txRef === where.txRef) || null)),
        findMany: jest.fn(() => Promise.resolve([...payments])),
        count: jest.fn(() => Promise.resolve(payments.length)),
        update: jest.fn(({ where, data }) => { const r = payments.find((p) => p.id === where.id); Object.assign(r, data); return Promise.resolve(r); }),
      },
      user: { findUnique: jest.fn(() => Promise.resolve({ id: 'user-1', email: 'a@b.et', firstName: 'A', lastName: 'B' })) },
      project: { count: jest.fn(() => Promise.resolve(12)) },
      databaseInstance: { count: jest.fn(() => Promise.resolve(3)) },
      storageBucket: { findMany: jest.fn(() => Promise.resolve([{ sizeMb: 5000, usedMb: 100 }])) },
      organization: { findUnique: jest.fn(() => Promise.resolve({ monthlySpendCapEtb: null, spendGuardAutoPause: true })) },
      supportTicket: {
        findFirst: jest.fn(({ where }) => Promise.resolve(tickets.find((t) => t.subject === where.subject && where.status.in.includes(t.status)) || null)),
        create: jest.fn(({ data }) => { const r = { id: `ticket-${tickets.length + 1}`, status: 'OPEN', ...data }; tickets.push(r); return Promise.resolve(r); }),
      },
    };
    delete process.env.CHAPA_SECRET_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    delete process.env.NODE_ENV;
    service = new BillingService(prisma);
  });

  afterEach(() => { process.env = { ...savedEnv }; });

  it('production + test key + webhook secret: signed fake success is REJECTED', async () => {
    payments.push({ id: 'tx-1', txRef: 'semay-x', userId: 'user-1', organizationId: 'org-1', planId: 'pro', amountEtb: 1800, currency: 'ETB', provider: 'CHAPA', status: 'PENDING', createdAt: new Date() });
    process.env.NODE_ENV = 'production';
    process.env.CHAPA_SECRET_KEY = 'CHASECK_TEST_abc';
    process.env.CHAPA_WEBHOOK_SECRET = 'some-webhook-secret';
    const payload = JSON.stringify({ tx_ref: 'semay-x', status: 'success', amount: '1800', currency: 'ETB' });
    const sig = crypto.createHmac('sha256', 'some-webhook-secret').update(payload).digest('hex');
    await expect(
      service.handleChapaWebhook(payload, JSON.parse(payload), { 'x-chapa-signature': sig }),
    ).rejects.toThrow(/not configured/);
    expect(payments[0].status).toBe('PENDING');
  });

  it('production Telebirr webhook without live config is rejected', async () => {
    process.env.NODE_ENV = 'production';
    await expect(service.handleTelebirrWebhook('{}', {}, {})).rejects.toThrow(/not configured/);
  });

  it('downgrade to Free schedules at period end instead of confiscating paid days', async () => {
    const res: any = await service.initiateCheckout('user-1', { planId: 'free' }, 'org-1');
    expect(res.scheduledDowngrade).toBe(true);
    expect(res.currentPlanId).toBe('pro');
    expect(subs[0].planId).toBe('pro');
    expect(subs[0].cancelledAt).toBeTruthy();
  });

  it('reconcile: cancelled subscription past period end goes to Free with no grace', async () => {
    subs[0].cancelledAt = new Date(Date.now() - 864e5);
    subs[0].currentPeriodEnd = new Date(Date.now() - 3600e3);
    const res = await service.reconcileExpiredSubscriptions(new Date());
    expect(res.downgradedAfterGrace).toBe(1);
    expect(subs[0]).toMatchObject({ planId: 'free', status: 'CANCELLED' });
  });

  it('preview warns where usage exceeds target quotas and states no-proration', async () => {
    const preview = await service.previewPlanChange('user-1', 'starter', 'org-1');
    expect(preview.isDowngrade).toBe(true);
    expect(preview.overTargetLimits.join(' ')).toMatch(/12 services vs 10/);
    expect(preview.warnings.join(' ')).toMatch(/keep running/);
    expect(preview.warnings.join(' ')).toMatch(/No pro-rata/);
  });

  it('summary hides the payment ledger from DEVELOPER/VIEWER', async () => {
    payments.push({ id: 'tx-1', txRef: 'semay-x', amountEtb: 1800, status: 'SUCCESS', createdAt: new Date(), rawWebhookPayload: 'secret-ish' });
    const viewer = await service.getSubscriptionSummary('user-1', 'org-1', 'VIEWER');
    expect(viewer.payments).toEqual([]);
    expect(viewer.paymentsVisible).toBe(false);
    const owner = await service.getSubscriptionSummary('user-1', 'org-1', 'OWNER');
    expect(owner.payments).toHaveLength(1);
    expect((owner.payments[0] as any).rawWebhookPayload).toBeUndefined();
  });

  it('CSV export is formula-injection safe and covers all rows', async () => {
    payments.push(
      { id: 'tx-1', txRef: '=cmd', planId: 'pro', amountEtb: 1800, currency: 'ETB', provider: 'CHAPA', status: 'SUCCESS', createdAt: new Date(), verifiedAt: new Date() },
      { id: 'tx-2', txRef: 'semay-y', planId: 'pro', amountEtb: 1800, currency: 'ETB', provider: 'CHAPA', status: 'FAILED', createdAt: new Date() },
    );
    const csv = await service.exportPaymentsCsv('user-1', 'org-1');
    expect(csv).toContain('"\'=cmd"');
    expect(csv.split('\n')).toHaveLength(3);
  });

  it('refund request files a tracked ticket once, never moves money', async () => {
    payments.push({ id: 'tx-1', txRef: 'semay-x', userId: 'user-1', organizationId: 'org-1', planId: 'pro', amountEtb: 1800, currency: 'ETB', provider: 'CHAPA', status: 'SUCCESS', verifiedAt: new Date(), createdAt: new Date() });
    const first = await service.requestRefund('user-1', 'org-1', 'semay-x', 'Charged twice for the same month');
    expect(first.requested).toBe(true);
    expect(first.message).toMatch(/no money has moved/);
    const second = await service.requestRefund('user-1', 'org-1', 'semay-x', 'Charged twice for the same month');
    expect(second.alreadyOpen).toBe(true);
    expect(tickets).toHaveLength(1);
    await expect(service.requestRefund('user-1', 'org-1', 'semay-x', 'short')).rejects.toThrow();
  });

  it('checkout rate limit after 10 attempts in an hour', async () => {
    for (let i = 0; i < 10; i++) payments.push({ id: `tx-${i}`, txRef: `semay-${i}`, createdAt: new Date() });
    await expect(
      service.initiateCheckout('user-1', { planId: 'starter', provider: 'CHAPA' }, 'org-1'),
    ).rejects.toThrow(/Too many checkout attempts/);
  });
});
