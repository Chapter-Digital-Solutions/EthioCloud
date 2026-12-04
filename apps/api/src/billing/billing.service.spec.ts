import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { BillingService, DEFAULT_PLANS } from './billing.service';

describe('BillingService (Plan Limits & Chapa Sandbox Webhook)', () => {
  let service: BillingService;
  let prismaMock: any;

  // In-memory state simulating database tables
  let plansTable: Record<string, any>;
  let subscriptionRow: any;
  let paymentRows: Record<string, any>;
  let projectCount = 0;
  let databaseCount = 0;
  let bucketsList: Array<{ sizeMb: number; usedMb: number }> = [];

  beforeEach(() => {
    plansTable = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.id, { ...p }]));
    subscriptionRow = {
      id: 'sub-1',
      userId: 'user-1',
      planId: 'free',
      status: 'ACTIVE',
      provider: 'FREE',
      currentPeriodStart: new Date(),
      currentPeriodEnd: null,
      plan: plansTable['free'],
    };
    paymentRows = {};
    projectCount = 0;
    databaseCount = 0;
    bucketsList = [];

    prismaMock = {
      plan: {
        upsert: jest.fn(({ where, create }) => {
          plansTable[where.id] = plansTable[where.id] || create;
          return Promise.resolve(plansTable[where.id]);
        }),
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(plansTable[where.id] || null),
        ),
        findMany: jest.fn(() => Promise.resolve(Object.values(plansTable))),
      },
      subscription: {
        findUnique: jest.fn(() =>
          Promise.resolve(
            subscriptionRow
              ? { ...subscriptionRow, plan: plansTable[subscriptionRow.planId] }
              : null,
          ),
        ),
        create: jest.fn(({ data }) => {
          subscriptionRow = {
            id: 'sub-1',
            ...data,
            plan: plansTable[data.planId],
          };
          return Promise.resolve(subscriptionRow);
        }),
        upsert: jest.fn(({ update }) => {
          subscriptionRow = {
            ...subscriptionRow,
            ...update,
            plan: plansTable[update.planId],
          };
          return Promise.resolve(subscriptionRow);
        }),
      },
      paymentTransaction: {
        create: jest.fn(({ data }) => {
          const row = {
            id: `tx-${Object.keys(paymentRows).length + 1}`,
            ...data,
          };
          paymentRows[data.txRef] = row;
          return Promise.resolve(row);
        }),
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(paymentRows[where.txRef] || null),
        ),
        findFirst: jest.fn(({ where }) =>
          Promise.resolve(
            Object.values(paymentRows).find(
              (r) => r.txRef === where.txRef && r.userId === where.userId,
            ) || null,
          ),
        ),
        update: jest.fn(({ where, data }) => {
          const row = Object.values(paymentRows).find((r) => r.id === where.id);
          if (!row) return Promise.resolve(null);
          Object.assign(row, data);
          return Promise.resolve(row);
        }),
        findMany: jest.fn(() => Promise.resolve(Object.values(paymentRows))),
      },
      user: {
        findUnique: jest.fn(() =>
          Promise.resolve({
            id: 'user-1',
            email: 'dev@semay.et',
            firstName: 'Abebe',
            lastName: 'Kebede',
          }),
        ),
      },
      project: {
        count: jest.fn(() => Promise.resolve(projectCount)),
      },
      databaseInstance: {
        count: jest.fn(() => Promise.resolve(databaseCount)),
      },
      storageBucket: {
        findMany: jest.fn(() => Promise.resolve(bucketsList)),
      },
    };

    delete process.env.CHAPA_SECRET_KEY;
    delete process.env.CHAPA_WEBHOOK_SECRET;
    service = new BillingService(prismaMock);
  });

  it('enforces Free plan limits for projects, memory, CPU, databases, and storage', async () => {
    // Free plan allows 2 projects up to 512 MB / 0.5 vCPU
    await expect(
      service.assertCanCreateProject('user-1', 512, 0.5),
    ).resolves.toBeUndefined();

    // Exceeding memory or CPU on Free plan fails
    await expect(
      service.assertCanCreateProject('user-1', 1024, 0.5),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      service.assertCanCreateProject('user-1', 512, 1.0),
    ).rejects.toThrow(ForbiddenException);

    // 3rd project on Free plan fails
    projectCount = 2;
    await expect(
      service.assertCanCreateProject('user-1', 512, 0.5),
    ).rejects.toThrow(ForbiddenException);

    // Managed databases: Free allows 1, blocks 2nd
    await expect(
      service.assertCanCreateDatabase('user-1'),
    ).resolves.toBeUndefined();
    databaseCount = 1;
    await expect(service.assertCanCreateDatabase('user-1')).rejects.toThrow(
      ForbiddenException,
    );

    // Storage > 1024 MB is blocked on Free plan (both bucket allocation and file upload)
    await expect(
      service.assertCanAllocateStorage('user-1', 20480),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.assertCanUploadFile('user-1', 1025)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects Chapa webhooks with invalid or missing HMAC signature', async () => {
    const payload = JSON.stringify({ tx_ref: 'semay-fake', status: 'success' });

    await expect(
      service.handleChapaWebhook(payload, JSON.parse(payload), {}),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      service.handleChapaWebhook(payload, JSON.parse(payload), {
        'x-chapa-signature': 'deadbeef',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('upgrades subscription on verified Chapa sandbox webhook and applies new limits', async () => {
    // 1. User hits Free plan limits (2/2 projects, 1/1 database)
    projectCount = 2;
    databaseCount = 1;
    await expect(
      service.assertCanCreateProject('user-1', 2048, 1.0),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.assertCanCreateDatabase('user-1')).rejects.toThrow(
      ForbiddenException,
    );

    // 2. Initiate Chapa sandbox checkout for Starter (450 ETB) using planTier
    const checkout = await service.initiateCheckout('user-1', {
      planTier: 'STARTER',
      provider: 'CHAPA',
    });
    expect(checkout.txRef).toMatch(/^semay-/);
    expect(checkout.amountEtb).toBe(450);
    expect(checkout.sandbox).toBe(true);

    // 3. Deliver signed Chapa webhook
    const webhookPayload = JSON.stringify({
      event: 'charge.success',
      tx_ref: checkout.txRef,
      status: 'success',
      amount: '450',
      currency: 'ETB',
      reference: 'CHAPA-REF-123',
    });
    const signature = crypto
      .createHmac('sha256', service.getWebhookSecret())
      .update(webhookPayload)
      .digest('hex');

    const webhookResult = await service.handleChapaWebhook(
      webhookPayload,
      JSON.parse(webhookPayload),
      { 'x-chapa-signature': signature },
    );
    expect(webhookResult).toEqual({
      received: true,
      upgraded: true,
      txRef: checkout.txRef,
      planId: 'starter',
    });

    // 4. Verify Starter plan limits now apply (10 projects, 2048 MB, 1.0 vCPU, 5 DBs, 20 GB storage)
    await expect(
      service.assertCanCreateProject('user-1', 2048, 1.0),
    ).resolves.toBeUndefined();
    await expect(
      service.assertCanCreateDatabase('user-1'),
    ).resolves.toBeUndefined();
    await expect(
      service.assertCanAllocateStorage('user-1', 20480),
    ).resolves.toBeUndefined();
  });

  it('rejects Telebirr webhook with invalid signature and upgrades subscription on valid Telebirr sandbox completion', async () => {
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'pro', provider: 'TELEBIRR' },
      'org-1',
    );
    expect(checkout.provider).toBe('TELEBIRR');
    expect(checkout.sandbox).toBe(true);
    expect(checkout.checkoutUrl).toContain('provider=TELEBIRR');

    const badPayload = JSON.stringify({
      merch_order_id: checkout.txRef,
      trade_status: 'Completed',
    });
    await expect(
      service.handleTelebirrWebhook(badPayload, JSON.parse(badPayload), {
        'x-telebirr-signature': 'invalid-sig',
      }),
    ).rejects.toThrow(UnauthorizedException);

    const completed = await service.simulateSandboxPayment(
      'user-1',
      checkout.txRef!,
      'org-1',
    );
    expect(completed).toMatchObject({
      received: true,
      upgraded: true,
      provider: 'TELEBIRR',
      planId: 'pro',
    });
  });

  it('scopes quota counts by organizationId when provided', async () => {
    await service.getSubscriptionSummary('user-1', 'org-team-1');
    expect(prismaMock.project.count).toHaveBeenCalledWith({
      where: { organizationId: 'org-team-1' },
    });
    expect(prismaMock.databaseInstance.count).toHaveBeenCalledWith({
      where: { organizationId: 'org-team-1' },
    });
    expect(prismaMock.storageBucket.findMany).toHaveBeenCalledWith({
      where: { organizationId: 'org-team-1' },
      select: { sizeMb: true, usedMb: true },
    });
  });
});
