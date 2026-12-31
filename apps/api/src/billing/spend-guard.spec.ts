import {
  BadRequestException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import {
  BillingService,
  DEFAULT_PLANS,
  SPEND_CAP_EXCEEDED,
} from './billing.service';

/**
 * Birr Spend Guard + billing fail-closed / webhook-integrity tests.
 * The guard is Semay's anti-surprise-bill differentiator: a hard monthly
 * ETB cap (calendar month, Africa/Addis_Ababa) that warns at 80% and, with
 * autoPause, blocks new paid resources/checkouts at 100%.
 */
describe('Birr Spend Guard & billing hardening', () => {
  const origEnv = { ...process.env };
  let service: BillingService;
  let prisma: any;
  let org: any;
  let payments: any[];
  let subs: any[];
  const plans = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.id, { ...p }]));

  const paidTx = (amountEtb: number, daysAgo = 0, planId = 'starter') => ({
    id: `tx-paid-${payments.length + 1}`,
    userId: 'user-1',
    organizationId: 'org-1',
    planId,
    txRef: `semay-paid-${payments.length + 1}`,
    amountEtb,
    currency: 'ETB',
    provider: 'CHAPA',
    status: 'SUCCESS',
    verifiedAt: new Date(Date.now() - daysAgo * 86400_000),
    createdAt: new Date(Date.now() - daysAgo * 86400_000),
  });

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    delete process.env.CHAPA_SECRET_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    delete process.env.ALLOW_SANDBOX_PAYMENTS;
    org = { id: 'org-1', monthlySpendCapEtb: null, spendGuardAutoPause: true };
    payments = [];
    subs = [
      {
        id: 'sub-1',
        userId: 'user-1',
        organizationId: 'org-1',
        planId: 'free',
        status: 'ACTIVE',
        provider: 'FREE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: null,
      },
    ];
    const attach = (s: any) => (s ? { ...s, plan: plans[s.planId] } : null);
    prisma = {
      organization: {
        findUnique: jest.fn(async () => ({ ...org })),
        update: jest.fn(async ({ data }: any) => {
          Object.assign(org, data);
          return { ...org };
        }),
      },
      plan: {
        upsert: jest.fn(
          async ({ where, create }: any) => plans[where.id] || create,
        ),
        findUnique: jest.fn(async ({ where }: any) => plans[where.id] || null),
        findMany: jest.fn(async () => Object.values(plans)),
      },
      subscription: {
        findUnique: jest.fn(async ({ where }: any) =>
          attach(subs.find((s) => s.organizationId === where.organizationId)),
        ),
        findFirst: jest.fn(async ({ where }: any) =>
          attach(
            subs.find(
              (s) =>
                (where.userId === undefined || s.userId === where.userId) &&
                (where.organizationId === undefined ||
                  s.organizationId === where.organizationId),
            ),
          ),
        ),
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: `sub-${subs.length + 1}`,
            organizationId: null,
            ...data,
          };
          subs.push(row);
          return attach(row);
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = subs.find((s) => s.id === where.id);
          Object.assign(row, data);
          return attach(row);
        }),
        upsert: jest.fn(async ({ where, update, create }: any) => {
          const row = subs.find(
            (s) => s.organizationId === where.organizationId,
          );
          if (row) {
            Object.assign(row, update);
            return attach(row);
          }
          const created = { id: `sub-${subs.length + 1}`, ...create };
          subs.push(created);
          return attach(created);
        }),
      },
      paymentTransaction: {
        create: jest.fn(async ({ data }: any) => {
          const row = {
            id: `tx-${payments.length + 1}`,
            organizationId: null,
            createdAt: new Date(),
            ...data,
          };
          payments.push(row);
          return row;
        }),
        findUnique: jest.fn(
          async ({ where }: any) =>
            payments.find((t) => t.txRef === where.txRef) || null,
        ),
        findFirst: jest.fn(async ({ where }: any) => {
          if (where.id) return payments.find((t) => t.id === where.id) || null;
          return (
            payments.find(
              (t) =>
                (!where.txRef || t.txRef === where.txRef) &&
                (!where.OR ||
                  where.OR.some((c: any) =>
                    Object.entries(c).every(([k, v]) => t[k] === v),
                  )),
            ) || null
          );
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const row = payments.find((t) => t.id === where.id);
          Object.assign(row, data);
          return row;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const row = payments.find((t) => t.id === where.id);
          if (!row || row.status === 'SUCCESS') return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }),
        findMany: jest.fn(async () => [...payments]),
      },
      user: {
        findUnique: jest.fn(async () => ({
          id: 'user-1',
          email: 'dev@semay.et',
          firstName: 'Abebe',
          lastName: 'Kebede',
        })),
      },
      project: { count: jest.fn(async () => 0) },
      databaseInstance: { count: jest.fn(async () => 0) },
      storageBucket: { findMany: jest.fn(async () => []) },
      customDomain: { count: jest.fn(async () => 0) },
    };
    service = new BillingService(prisma);
  });

  afterEach(() => {
    process.env = { ...origEnv };
  });

  it('warns at exactly 80% and is ok just below it', async () => {
    org.monthlySpendCapEtb = 1000;
    payments.push(paidTx(799));
    expect((await service.getSpendGuard('user-1', 'org-1')).status).toBe('ok');
    payments.push(paidTx(1));
    const guard = await service.getSpendGuard('user-1', 'org-1');
    expect(guard.spentEtb).toBe(800);
    expect(guard.status).toBe('warning');
    expect(guard.remainingEtb).toBe(200);
    // Warning does not block creation.
    await expect(
      service.assertSpendGuardAllowsPaidResource('user-1', 'org-1'),
    ).resolves.toBeUndefined();
  });

  it('is exceeded at exactly 100% and blocks paid resources with SPEND_CAP_EXCEEDED when autoPause is on', async () => {
    org.monthlySpendCapEtb = 1000;
    payments.push(paidTx(1000));
    const guard = await service.getSpendGuard('user-1', 'org-1');
    expect(guard.status).toBe('exceeded');
    await expect(
      service.assertSpendGuardAllowsPaidResource(
        'user-1',
        'org-1',
        'database creation',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: SPEND_CAP_EXCEEDED }),
    });
    // The quota path used by database creation is gated too.
    await expect(
      service.assertCanCreateDatabase('user-1', 'org-1'),
    ).rejects.toThrow(ForbiddenException);
    // With autoPause off the cap only warns; creation is allowed.
    org.spendGuardAutoPause = false;
    await expect(
      service.assertSpendGuardAllowsPaidResource('user-1', 'org-1'),
    ).resolves.toBeUndefined();
  });

  it('reserves the current plan price as commitment when renewal falls due this period', async () => {
    const probe = await service.getSpendGuard('user-1', 'org-1');
    subs[0] = {
      ...subs[0],
      planId: 'starter',
      status: 'ACTIVE',
      provider: 'CHAPA',
      currentPeriodEnd: new Date(
        new Date(probe.periodEnd).getTime() - 3600_000,
      ),
    };
    org.monthlySpendCapEtb = 450;
    const guard = await service.getSpendGuard('user-1', 'org-1');
    expect(guard.paidEtb).toBe(0);
    expect(guard.committedEtb).toBe(450);
    expect(guard.spentEtb).toBe(450);
    expect(guard.status).toBe('exceeded');
    // Renewal due next period is not committed yet.
    subs[0].currentPeriodEnd = new Date(
      new Date(probe.periodEnd).getTime() + 86400_000,
    );
    expect((await service.getSpendGuard('user-1', 'org-1')).committedEtb).toBe(
      0,
    );
  });

  it('uses Africa/Addis_Ababa calendar-month boundaries', async () => {
    org.monthlySpendCapEtb = 10000;
    const now = new Date('2026-12-31T22:30:00.000Z'); // 2027-01-01 01:30 EAT
    payments.push({
      ...paidTx(450),
      verifiedAt: new Date('2026-12-31T20:59:00.000Z'), // Dec 31 23:59 EAT
      createdAt: new Date('2026-12-31T20:59:00.000Z'),
    });
    payments.push({
      ...paidTx(450),
      id: 'tx-jan',
      txRef: 'semay-jan',
      verifiedAt: new Date('2026-12-31T21:01:00.000Z'), // Jan 1 00:01 EAT
      createdAt: new Date('2026-12-31T21:01:00.000Z'),
    });
    const guard = await service.getSpendGuard('user-1', 'org-1', now);
    expect(guard.periodStart).toBe('2026-12-31T21:00:00.000Z');
    expect(guard.periodEnd).toBe('2027-01-31T21:00:00.000Z');
    expect(guard.paidEtb).toBe(450);
  });

  it('validates cap updates, is OWNER-only, and allows a below-spent freeze cap', async () => {
    payments.push(paidTx(900));
    await expect(
      service.updateSpendGuard(
        'user-1',
        { monthlyCapEtb: -1 },
        'org-1',
        'OWNER',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateSpendGuard(
        'user-1',
        { monthlyCapEtb: 10.5 },
        'org-1',
        'OWNER',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateSpendGuard(
        'user-1',
        { monthlyCapEtb: 1_000_001 },
        'org-1',
        'OWNER',
      ),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.updateSpendGuard(
        'user-1',
        { monthlyCapEtb: 500 },
        'org-1',
        'VIEWER',
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.updateSpendGuard(
        'user-1',
        { monthlyCapEtb: 500 },
        'org-1',
        'DEVELOPER',
      ),
    ).rejects.toThrow(ForbiddenException);
    // Below already-spent is allowed: it freezes new paid resources now.
    const frozen = await service.updateSpendGuard(
      'user-1',
      { monthlyCapEtb: 500, autoPause: true },
      'org-1',
      'OWNER',
    );
    expect(frozen.status).toBe('exceeded');
    expect(org.monthlySpendCapEtb).toBe(500);
    // Null removes the cap.
    const cleared = await service.updateSpendGuard(
      'user-1',
      { monthlyCapEtb: null },
      'org-1',
      'OWNER',
    );
    expect(cleared.monthlyCapEtb).toBeNull();
    expect(cleared.status).toBe('ok');
  });

  it('blocks a paid checkout that would breach the cap, allows one that exactly fits, and never blocks downgrade to Free', async () => {
    org.monthlySpendCapEtb = 500;
    payments.push(paidTx(100));
    await expect(
      service.initiateCheckout(
        'user-1',
        { planId: 'starter', provider: 'CHAPA' },
        'org-1',
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: SPEND_CAP_EXCEEDED }),
    });
    org.monthlySpendCapEtb = 550; // 100 paid + 450 starter = exactly the cap
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'starter', provider: 'CHAPA' },
      'org-1',
    );
    expect(checkout.amountEtb).toBe(450);
    // Even fully exceeded, moving to Free is always allowed.
    org.monthlySpendCapEtb = 0;
    const free = await service.initiateCheckout(
      'user-1',
      { planId: 'free', provider: 'CHAPA' },
      'org-1',
    );
    expect(free.upgraded).toBe(true);
  });

  it('duplicate webhook delivery does not double-count spend or re-extend the period', async () => {
    org.monthlySpendCapEtb = 10000;
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'starter', provider: 'CHAPA' },
      'org-1',
    );
    const first = await service.simulateSandboxPayment(
      'user-1',
      checkout.txRef!,
      'org-1',
    );
    expect(first).toMatchObject({ upgraded: true });
    const periodEndAfterFirst = subs[0].currentPeriodEnd;
    const second = await service.simulateSandboxPayment(
      'user-1',
      checkout.txRef!,
      'org-1',
    );
    expect(second).toMatchObject({ alreadyProcessed: true });
    expect(subs[0].currentPeriodEnd).toBe(periodEndAfterFirst);
    const guard = await service.getSpendGuard('user-1', 'org-1');
    expect(guard.paidEtb).toBe(450);
  });

  it('rejects signed webhooks with wrong amount, wrong currency, or wrong provider', async () => {
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'pro', provider: 'TELEBIRR' },
      'org-1',
    );
    const sign = (payload: string) =>
      crypto
        .createHmac('sha256', service.getWebhookSecret())
        .update(payload)
        .digest('hex');

    // Chapa webhook for a Telebirr transaction.
    const cross = JSON.stringify({
      tx_ref: checkout.txRef,
      status: 'success',
      amount: '1800',
      currency: 'ETB',
    });
    await expect(
      service.handleChapaWebhook(cross, JSON.parse(cross), {
        'x-chapa-signature': sign(cross),
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Telebirr webhook underpaying by 1799 ETB.
    const underpaid = JSON.stringify({
      merch_order_id: checkout.txRef,
      trade_status: 'Completed',
      total_amount: '1',
      trans_currency: 'ETB',
    });
    await expect(
      service.handleTelebirrWebhook(underpaid, JSON.parse(underpaid), {
        'x-telebirr-signature': sign(underpaid),
      }),
    ).rejects.toThrow(UnauthorizedException);

    // Right amount, wrong currency.
    const usd = JSON.stringify({
      merch_order_id: checkout.txRef,
      trade_status: 'Completed',
      total_amount: '1800',
      trans_currency: 'USD',
    });
    await expect(
      service.handleTelebirrWebhook(usd, JSON.parse(usd), {
        'x-telebirr-signature': sign(usd),
      }),
    ).rejects.toThrow(UnauthorizedException);

    expect(subs[0].planId).toBe('free');
  });

  it('fails closed in production: sandbox override, test keys, and forged sandbox webhooks cannot upgrade', async () => {
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'starter', provider: 'CHAPA' },
      'org-1',
    );
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_SANDBOX_PAYMENTS = 'true'; // must NOT override production

    await expect(
      service.initiateCheckout(
        'user-1',
        { planId: 'pro', provider: 'CHAPA' },
        'org-1',
      ),
    ).rejects.toThrow(/not configured/);
    await expect(
      service.simulateSandboxPayment('user-1', checkout.txRef!, 'org-1'),
    ).rejects.toThrow(ForbiddenException);

    // A Chapa test key is not a live key.
    process.env.CHAPA_SECRET_KEY = 'CHASECK_TEST-abc123';
    await expect(
      service.initiateCheckout(
        'user-1',
        { planId: 'pro', provider: 'CHAPA' },
        'org-1',
      ),
    ).rejects.toThrow(/not configured/);
    delete process.env.CHAPA_SECRET_KEY;

    // Forged webhook signed with the well-known sandbox secret.
    const payload = JSON.stringify({
      tx_ref: checkout.txRef,
      status: 'success',
      amount: '450',
      currency: 'ETB',
    });
    const forged = crypto
      .createHmac('sha256', 'semay-chapa-sandbox-secret')
      .update(payload)
      .digest('hex');
    await expect(
      service.handleChapaWebhook(payload, JSON.parse(payload), {
        'x-chapa-signature': forged,
      }),
    ).rejects.toThrow(UnauthorizedException);
    expect(subs[0].planId).toBe('free');
  });

  it('intermediate webhook statuses do not mark a transaction FAILED', async () => {
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'starter', provider: 'CHAPA' },
      'org-1',
    );
    const payload = JSON.stringify({
      tx_ref: checkout.txRef,
      status: 'pending',
      amount: '450',
      currency: 'ETB',
    });
    const sig = crypto
      .createHmac('sha256', service.getWebhookSecret())
      .update(payload)
      .digest('hex');
    const res = await service.handleChapaWebhook(payload, JSON.parse(payload), {
      'x-chapa-signature': sig,
    });
    expect(res).toMatchObject({ upgraded: false, status: 'PENDING' });
    expect(payments.find((t) => t.txRef === checkout.txRef).status).toBe(
      'PENDING',
    );
  });
});
