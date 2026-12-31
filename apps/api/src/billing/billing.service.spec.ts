import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { BillingService, DEFAULT_PLANS } from './billing.service';

describe('BillingService (Plan Limits & Chapa Sandbox Webhook)', () => {
  let service: BillingService;
  let prismaMock: any;

  // In-memory state simulating database tables
  let plansTable: Record<string, any>;
  let subscriptionRows: any[];
  let paymentRows: Record<string, any>;
  let projectCount = 0;
  let databaseCount = 0;
  let bucketsList: Array<{ sizeMb: number; usedMb: number }> = [];

  const attachPlan = (sub: any) =>
    sub ? { ...sub, plan: plansTable[sub.planId] } : null;

  beforeEach(() => {
    plansTable = Object.fromEntries(DEFAULT_PLANS.map((p) => [p.id, { ...p }]));
    subscriptionRows = [
      {
        id: 'sub-1',
        userId: 'user-1',
        organizationId: null,
        planId: 'free',
        status: 'ACTIVE',
        provider: 'FREE',
        currentPeriodStart: new Date(),
        currentPeriodEnd: null,
      },
    ];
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
        findUnique: jest.fn(({ where }) => {
          const found = subscriptionRows.find((s) =>
            where.organizationId
              ? s.organizationId === where.organizationId
              : s.id === where.id,
          );
          return Promise.resolve(attachPlan(found));
        }),
        findFirst: jest.fn(({ where }) => {
          const found = subscriptionRows.find((s) => {
            if (where.organizationId !== undefined) {
              if (where.userId !== undefined) {
                return (
                  s.userId === where.userId &&
                  s.organizationId === where.organizationId
                );
              }
              return s.organizationId === where.organizationId;
            }
            if (where.userId !== undefined) {
              return s.userId === where.userId;
            }
            return false;
          });
          return Promise.resolve(attachPlan(found));
        }),
        create: jest.fn(({ data }) => {
          const row = {
            id: `sub-${subscriptionRows.length + 1}`,
            organizationId: null,
            ...data,
          };
          subscriptionRows.push(row);
          return Promise.resolve(attachPlan(row));
        }),
        update: jest.fn(({ where, data }) => {
          const idx = subscriptionRows.findIndex((s) => s.id === where.id);
          if (idx === -1) return Promise.resolve(null);
          subscriptionRows[idx] = { ...subscriptionRows[idx], ...data };
          return Promise.resolve(attachPlan(subscriptionRows[idx]));
        }),
        upsert: jest.fn(({ where, update, create }) => {
          const idx = subscriptionRows.findIndex((s) =>
            where.organizationId
              ? s.organizationId === where.organizationId
              : s.id === where.id,
          );
          if (idx !== -1) {
            subscriptionRows[idx] = { ...subscriptionRows[idx], ...update };
            return Promise.resolve(attachPlan(subscriptionRows[idx]));
          }
          const row = {
            id: `sub-${subscriptionRows.length + 1}`,
            organizationId: null,
            ...create,
          };
          subscriptionRows.push(row);
          return Promise.resolve(attachPlan(row));
        }),
      },
      paymentTransaction: {
        create: jest.fn(({ data }) => {
          const row = {
            id: `tx-${Object.keys(paymentRows).length + 1}`,
            organizationId: null,
            ...data,
          };
          paymentRows[data.txRef] = row;
          return Promise.resolve(row);
        }),
        findUnique: jest.fn(({ where }) =>
          Promise.resolve(paymentRows[where.txRef] || null),
        ),
        findFirst: jest.fn(({ where }) => {
          const match = Object.values(paymentRows).find((r) => {
            if (where.txRef && r.txRef !== where.txRef) return false;
            if (Array.isArray(where.OR)) {
              return where.OR.some((cond: any) =>
                Object.entries(cond).every(([k, v]) => r[k] === v),
              );
            }
            if (where.userId && r.userId !== where.userId) return false;
            if (
              where.organizationId !== undefined &&
              r.organizationId !== where.organizationId
            ) {
              return false;
            }
            return true;
          });
          return Promise.resolve(match || null);
        }),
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

  it('isolates workspace subscriptions across organizations owned by the same user', async () => {
    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'pro', provider: 'TELEBIRR' },
      'org-1',
    );
    await service.simulateSandboxPayment('user-1', checkout.txRef!, 'org-1');

    // org-1 should now be on Pro plan (4096 MB / 2.0 vCPU)
    await expect(
      service.assertCanCreateProject('user-1', 4096, 2.0, 'org-1'),
    ).resolves.toBeUndefined();

    // org-2 owned by the same user must remain isolated on Free plan (max 512 MB)
    const org2Summary = await service.getSubscriptionSummary('user-1', 'org-2');
    expect(org2Summary.subscription.planId).toBe('free');
    await expect(
      service.assertCanCreateProject('user-1', 1024, 0.5, 'org-2'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('cancels at period end: paid quotas survive until the paid period ends', async () => {
    await expect(
      service.cancelSubscription('user-1', 'org-1'),
    ).rejects.toThrow();

    const checkout = await service.initiateCheckout(
      'user-1',
      { planId: 'pro', provider: 'TELEBIRR' },
      'org-1',
    );
    await service.simulateSandboxPayment('user-1', checkout.txRef!, 'org-1');

    const cancelled = await service.cancelSubscription('user-1', 'org-1');
    expect(cancelled).toMatchObject({
      cancelled: true,
      cancelAtPeriodEnd: true,
      previousPlanId: 'pro',
      effectivePlanId: 'pro',
    });

    // Days already paid for are not confiscated.
    const summary = await service.getSubscriptionSummary('user-1', 'org-1');
    expect(summary.subscription.cancelAtPeriodEnd).toBe(true);
    expect(summary.plan.id).toBe('pro');
    await expect(
      service.assertCanCreateProject('user-1', 1024, 0.5, 'org-1'),
    ).resolves.toBeUndefined();

    // Double-cancel is rejected; resume undoes the scheduled cancellation.
    await expect(service.cancelSubscription('user-1', 'org-1')).rejects.toThrow();
    const resumed = await service.resumeSubscription('user-1', 'org-1');
    expect(resumed).toMatchObject({ resumed: true, planId: 'pro' });
    const after = await service.getSubscriptionSummary('user-1', 'org-1');
    expect(after.subscription.cancelAtPeriodEnd).toBe(false);
  });

  it('transitions expired ACTIVE subscriptions to PAST_DUE with 3-day grace, then downgrades after expiry', async () => {
    const now = new Date('2026-12-15T12:00:00.000Z');
    const expiredPeriodEnd = new Date('2026-12-14T12:00:00.000Z');
    const expiredGraceEnd = new Date('2026-12-15T11:00:00.000Z');
    const prismaAny = (service as any).prisma;

    const origSubFindMany = prismaAny.subscription.findMany;
    const origSubUpdate = prismaAny.subscription.update;
    const origSubFindFirst = prismaAny.subscription.findFirst;
    const origSubFindUnique = prismaAny.subscription.findUnique;

    const activeExpiredRow = {
      id: 'sub-past-due-1',
      userId: 'user-grace',
      organizationId: 'org-grace',
      planId: 'starter',
      status: 'ACTIVE',
      provider: 'CHAPA',
      currentPeriodEnd: expiredPeriodEnd,
      gracePeriodEndsAt: null,
      cancelledAt: null,
      plan: {
        id: 'starter',
        name: 'Starter',
        priceEtb: 450,
        maxProjects: 10,
        maxMemoryMb: 2048,
        maxCpuCores: 1.0,
        maxDatabases: 5,
        maxStorageMb: 20480,
      },
    };
    const pastDueExpiredRow = {
      id: 'sub-past-due-2',
      userId: 'user-expired',
      organizationId: 'org-expired',
      planId: 'pro',
      status: 'PAST_DUE',
      provider: 'TELEBIRR',
      currentPeriodEnd: new Date('2026-12-11T00:00:00.000Z'),
      gracePeriodEndsAt: expiredGraceEnd,
      cancelledAt: null,
    };

    const updates: Array<{ id: string; data: any }> = [];
    prismaAny.subscription.findMany = jest
      .fn()
      .mockResolvedValueOnce([activeExpiredRow])
      .mockResolvedValueOnce([pastDueExpiredRow]);
    prismaAny.subscription.update = jest.fn(async ({ where, data }: any) => {
      updates.push({ id: where.id, data });
      if (where.id === 'sub-past-due-1') {
        Object.assign(activeExpiredRow, data);
        return activeExpiredRow;
      }
      return { ...pastDueExpiredRow, ...data };
    });

    try {
      const result = await service.reconcileExpiredSubscriptions(now);
      expect(result).toEqual({ movedToPastDue: 1, downgradedAfterGrace: 1 });
      expect(updates[0]).toMatchObject({
        id: 'sub-past-due-1',
        data: { status: 'PAST_DUE' },
      });
      expect(updates[0].data.gracePeriodEndsAt).toBeInstanceOf(Date);
      expect(updates[1]).toMatchObject({
        id: 'sub-past-due-2',
        data: {
          planId: 'free',
          status: 'CANCELLED',
          provider: 'FREE',
          gracePeriodEndsAt: null,
        },
      });

      // During active grace period (2 days remaining from today), Starter quotas remain active
      const graceRow = {
        ...activeExpiredRow,
        gracePeriodEndsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      };
      prismaAny.subscription.findUnique = jest.fn(async () => graceRow);
      prismaAny.subscription.findFirst = jest.fn(async () => graceRow);
      await expect(
        service.assertCanCreateProject('user-grace', 2048, 1.0, 'org-grace'),
      ).resolves.toBeUndefined();
    } finally {
      prismaAny.subscription.findMany = origSubFindMany;
      prismaAny.subscription.update = origSubUpdate;
      prismaAny.subscription.findFirst = origSubFindFirst;
      prismaAny.subscription.findUnique = origSubFindUnique;
    }
  });

  it('lists settled invoices and generates downloadable PDF and HTML receipts', async () => {
    const prismaAny = (service as any).prisma;
    const origTxFindMany = prismaAny.paymentTransaction.findMany;
    const origTxFindFirst = prismaAny.paymentTransaction.findFirst;

    const settledTx = {
      id: 'tx-uuid-100',
      userId: 'user-1',
      organizationId: 'org-1',
      planId: 'pro',
      txRef: 'semay-pro-abc12345',
      amountEtb: 1800,
      currency: 'ETB',
      provider: 'TELEBIRR',
      chapaReference: 'TB-SANDBOX-9999',
      status: 'SUCCESS',
      verifiedAt: new Date('2026-12-15T10:00:00.000Z'),
      createdAt: new Date('2026-12-15T09:59:00.000Z'),
      plan: { id: 'pro', name: 'Pro' },
      user: {
        firstName: 'Abebe',
        lastName: 'Bikila',
        email: 'abebe@semay.test',
      },
      organization: { name: 'Addis Cloud Ops' },
    };

    prismaAny.paymentTransaction.findMany = jest.fn(async () => [settledTx]);
    prismaAny.paymentTransaction.findFirst = jest
      .fn()
      .mockResolvedValueOnce(settledTx)
      .mockResolvedValueOnce(settledTx)
      .mockResolvedValueOnce({ ...settledTx, status: 'PENDING' });

    try {
      const invoices = await service.listInvoices('user-1', 'org-1');
      expect(invoices).toHaveLength(1);
      expect(invoices[0]).toMatchObject({
        id: 'tx-uuid-100',
        txRef: 'semay-pro-abc12345',
        planName: 'Pro',
        amountEtb: 1800,
        currency: 'ETB',
      });
      expect(invoices[0].invoiceNumber).toMatch(/^INV-202612-/);

      const pdfResult = await service.getInvoiceDownload(
        'user-1',
        'tx-uuid-100',
        'org-1',
        'pdf',
      );
      expect(pdfResult.contentType).toBe('application/pdf');
      expect(pdfResult.filename).toBe('semay-invoice-semay-pro-abc12345.pdf');
      const pdfText = pdfResult.buffer.toString('latin1');
      expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
      expect(pdfText).toContain('semay-pro-abc12345');
      expect(pdfText).toContain('1,800 ETB');

      const htmlResult = await service.getInvoiceDownload(
        'user-1',
        'tx-uuid-100',
        'org-1',
        'html',
      );
      expect(htmlResult.contentType).toBe('text/html; charset=utf-8');
      expect(htmlResult.buffer.toString('utf8')).toContain('Addis Cloud Ops');

      await expect(
        service.getInvoiceDownload('user-1', 'tx-pending', 'org-1', 'pdf'),
      ).rejects.toThrow(/settled transactions/i);
    } finally {
      prismaAny.paymentTransaction.findMany = origTxFindMany;
      prismaAny.paymentTransaction.findFirst = origTxFindFirst;
    }
  });
});
