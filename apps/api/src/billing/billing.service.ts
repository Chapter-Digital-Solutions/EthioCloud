import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';
import {
  buildInvoiceHtml,
  buildInvoicePdfBuffer,
  InvoiceDocumentData,
} from './invoice-pdf.util';

export interface PlanDefinition {
  id: string;
  name: string;
  priceEtb: number;
  maxProjects: number;
  maxMemoryMb: number;
  maxCpu: number;
  maxStorageMb: number;
  maxDatabases: number;
  description: string;
}

export const DEFAULT_PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    priceEtb: 0,
    maxProjects: 2,
    maxMemoryMb: 512,
    maxCpu: 0.5,
    maxStorageMb: 1024,
    maxDatabases: 1,
    description: 'For students and personal prototypes.',
  },
  {
    id: 'starter',
    name: 'Starter',
    priceEtb: 450,
    maxProjects: 10,
    maxMemoryMb: 2048,
    maxCpu: 1.0,
    maxStorageMb: 20480,
    maxDatabases: 5,
    description: 'For solo developers shipping production apps.',
  },
  {
    id: 'pro',
    name: 'Pro',
    priceEtb: 1800,
    maxProjects: 50,
    maxMemoryMb: 4096,
    maxCpu: 2.0,
    maxStorageMb: 102400,
    maxDatabases: 20,
    description: 'For startups and teams scaling full-stack.',
  },
];

@Injectable()
export class BillingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);
  private reconcileTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
  ) {}

  private getGracePeriodDays(): number {
    const raw = Number(process.env.BILLING_GRACE_DAYS || 3);
    return Number.isFinite(raw) && raw >= 0 ? raw : 3;
  }

  async onModuleInit() {
    try {
      await this.seedDefaultPlans();
    } catch (err: any) {
      this.logger.warn(`Failed to seed default plans: ${err.message}`);
    }

    if (
      process.env.NODE_ENV !== 'test' &&
      process.env.JEST_WORKER_ID === undefined &&
      process.env.BILLING_RECONCILE_ENABLED !== 'false'
    ) {
      const intervalMs = Number(
        process.env.BILLING_RECONCILE_INTERVAL_MS || 60 * 60 * 1000,
      );
      this.reconcileTimer = setInterval(() => {
        this.reconcileExpiredSubscriptions().catch((err) =>
          this.logger.warn(
            `Subscription grace-period sweep failed: ${err?.message || err}`,
          ),
        );
      }, intervalMs);
      this.reconcileTimer.unref?.();
      // Initial non-blocking reconciliation pass shortly after boot
      void this.reconcileExpiredSubscriptions().catch(() => {});
    }
  }

  onModuleDestroy() {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  async reconcileExpiredSubscriptions(now = new Date()): Promise<{
    movedToPastDue: number;
    downgradedAfterGrace: number;
  }> {
    if (
      typeof this.prisma.subscription?.findMany !== 'function' ||
      typeof this.prisma.subscription?.update !== 'function'
    ) {
      return { movedToPastDue: 0, downgradedAfterGrace: 0 };
    }

    const graceMs = this.getGracePeriodDays() * 24 * 60 * 60 * 1000;
    let movedToPastDue = 0;
    let downgradedAfterGrace = 0;

    // 1. Move expired ACTIVE paid subscriptions into PAST_DUE grace period
    const expiredActive = await this.prisma.subscription.findMany({
      where: {
        planId: { not: 'free' },
        status: 'ACTIVE',
        currentPeriodEnd: { lt: now },
      },
    });

    for (const sub of expiredActive) {
      const baseEnd = sub.currentPeriodEnd
        ? new Date(sub.currentPeriodEnd)
        : now;
      const graceEnds = new Date(baseEnd.getTime() + graceMs);

      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          status: 'PAST_DUE',
          gracePeriodEndsAt: graceEnds,
        },
      });
      movedToPastDue++;

      void this.activity?.recordAudit({
        organizationId: sub.organizationId ?? null,
        actorUserId: sub.userId,
        category: 'billing',
        action: 'SUBSCRIPTION_PAST_DUE',
        title: `Subscription entered PAST_DUE grace period (${sub.planId})`,
        subtitle: `Renew before ${graceEnds.toISOString().slice(0, 10)} to retain plan quotas.`,
      });
      if (sub.organizationId) {
        void this.activity?.notifyWorkspace({
          organizationId: sub.organizationId,
          category: 'billing',
          title: `Billing renewal overdue (${sub.planId})`,
          subtitle: `Your workspace is in a ${this.getGracePeriodDays()}-day grace period ending ${graceEnds.toLocaleDateString()}.`,
        });
      } else {
        void this.activity?.notifyUser({
          userId: sub.userId,
          category: 'billing',
          title: `Billing renewal overdue (${sub.planId})`,
          subtitle: `Renew before ${graceEnds.toLocaleDateString()} to avoid downgrade to Free tier.`,
        });
      }
    }

    // 2. Downgrade PAST_DUE subscriptions whose grace period has expired
    const pastDueSubs = await this.prisma.subscription.findMany({
      where: {
        planId: { not: 'free' },
        status: 'PAST_DUE',
      },
    });

    for (const sub of pastDueSubs) {
      const graceEnds = sub.gracePeriodEndsAt
        ? new Date(sub.gracePeriodEndsAt)
        : sub.currentPeriodEnd
          ? new Date(new Date(sub.currentPeriodEnd).getTime() + graceMs)
          : now;
      if (graceEnds.getTime() >= now.getTime()) {
        continue;
      }

      const previousPlan = sub.planId;
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          planId: 'free',
          status: 'CANCELLED',
          provider: 'FREE',
          gracePeriodEndsAt: null,
          cancelledAt: now,
        },
      });
      downgradedAfterGrace++;

      void this.activity?.recordAudit({
        organizationId: sub.organizationId ?? null,
        actorUserId: sub.userId,
        category: 'billing',
        action: 'SUBSCRIPTION_DOWNGRADED_AFTER_GRACE',
        title: `Downgraded ${previousPlan} subscription after grace period`,
        subtitle: 'Moved to Free tier after unpaid grace window elapsed.',
      });
      if (sub.organizationId) {
        void this.activity?.notifyWorkspace({
          organizationId: sub.organizationId,
          category: 'billing',
          title: 'Workspace downgraded to Free plan',
          subtitle: `Your ${previousPlan} grace period elapsed. Upgrade anytime in Billing.`,
        });
      }
    }

    return { movedToPastDue, downgradedAfterGrace };
  }

  async seedDefaultPlans() {
    for (const plan of DEFAULT_PLANS) {
      await this.prisma.plan.upsert({
        where: { id: plan.id },
        // Preserve Super Admin modifications to prices and quotas across restarts.
        update: {},
        create: plan,
      });
    }
  }

  async getPlans() {
    const plans = await this.prisma.plan.findMany({
      orderBy: { priceEtb: 'asc' },
    });
    if (plans.length === 0) {
      await this.seedDefaultPlans();
      return this.prisma.plan.findMany({ orderBy: { priceEtb: 'asc' } });
    }
    return plans;
  }

  private async upsertWorkspaceSubscription(
    userId: string,
    organizationId: string | undefined,
    data: {
      planId: string;
      status: string;
      provider: string;
      currentPeriodStart?: Date;
      currentPeriodEnd: Date | null;
      gracePeriodEndsAt?: Date | null;
      cancelledAt?: Date | null;
    },
    includePlan = false,
  ) {
    if (organizationId) {
      return this.prisma.subscription.upsert({
        where: { organizationId },
        update: data,
        create: {
          userId,
          organizationId,
          ...data,
        },
        ...(includePlan ? { include: { plan: true } } : {}),
      });
    }

    const existing =
      typeof this.prisma.subscription.findFirst === 'function'
        ? await this.prisma.subscription.findFirst({
            where: { userId, organizationId: null },
          })
        : null;

    if (existing && typeof this.prisma.subscription.update === 'function') {
      return this.prisma.subscription.update({
        where: { id: existing.id },
        data,
        ...(includePlan ? { include: { plan: true } } : {}),
      });
    }

    return this.prisma.subscription.create({
      data: {
        userId,
        ...data,
      },
      ...(includePlan ? { include: { plan: true } } : {}),
    });
  }

  async getOrCreateSubscription(userId: string, organizationId?: string) {
    let sub: any = null;
    if (organizationId) {
      sub = await this.prisma.subscription.findUnique({
        where: { organizationId },
        include: { plan: true },
      });

      if (
        !sub &&
        typeof this.prisma.subscription.findFirst === 'function' &&
        typeof this.prisma.subscription.update === 'function'
      ) {
        const legacySub = await this.prisma.subscription.findFirst({
          where: { userId, organizationId: null },
          include: { plan: true },
        });
        if (legacySub) {
          sub = await this.prisma.subscription.update({
            where: { id: legacySub.id },
            data: { organizationId },
            include: { plan: true },
          });
        }
      }
    } else if (typeof this.prisma.subscription.findFirst === 'function') {
      sub = await this.prisma.subscription.findFirst({
        where: { userId, organizationId: null },
        include: { plan: true },
      });
    }

    if (!sub) {
      await this.seedDefaultPlans();
      sub = await this.prisma.subscription.create({
        data: {
          userId,
          ...(organizationId ? { organizationId } : {}),
          planId: 'free',
          status: 'ACTIVE',
          provider: 'FREE',
        },
        include: { plan: true },
      });
    }

    // If a paid subscription has expired outside any active PAST_DUE grace period, fall back to free plan limits
    const graceMs = this.getGracePeriodDays() * 24 * 60 * 60 * 1000;
    const inActiveGrace =
      sub.status === 'PAST_DUE' &&
      (sub.gracePeriodEndsAt
        ? new Date(sub.gracePeriodEndsAt).getTime() >= Date.now()
        : Boolean(
            sub.currentPeriodEnd &&
            new Date(sub.currentPeriodEnd).getTime() + graceMs >= Date.now(),
          ));

    if (
      sub.planId !== 'free' &&
      !inActiveGrace &&
      (sub.status !== 'ACTIVE' ||
        (sub.currentPeriodEnd &&
          new Date(sub.currentPeriodEnd).getTime() < Date.now()))
    ) {
      const freePlan = await this.prisma.plan.findUnique({
        where: { id: 'free' },
      });
      if (freePlan) {
        return { ...sub, plan: freePlan, effectivePlanId: 'free' };
      }
    }

    return { ...sub, effectivePlanId: sub.planId };
  }

  private isChapaLiveConfigured(): boolean {
    const key = process.env.CHAPA_SECRET_KEY;
    return Boolean(key && key !== 'sandbox-mock');
  }

  /** Sandbox checkout is for local demos and tests. It is blocked in production
   * unless ALLOW_SANDBOX_PAYMENTS=true is set on purpose. */
  private sandboxPaymentsAllowed(): boolean {
    if (process.env.ALLOW_SANDBOX_PAYMENTS === 'true') return true;
    return process.env.NODE_ENV !== 'production';
  }

  private isChapaTestKey(key?: string): boolean {
    if (!key) return false;
    return key.startsWith('CHASECK_TEST') || key.startsWith('CHAPA_TEST_');
  }

  private getTelebirrConfig() {
    return {
      baseUrl: (
        process.env.TELEBIRR_BASE_URL ||
        'https://developerportal.ethiotelebirr.com:38443/apiaccess/payment/gateway'
      ).replace(/\/+$/, ''),
      checkoutBaseUrl: (
        process.env.TELEBIRR_CHECKOUT_URL ||
        'https://developerportal.ethiotelebirr.com:38443/payment/web/paygate'
      ).replace(/\/+$/, ''),
      fabricAppId: process.env.TELEBIRR_FABRIC_APP_ID || '',
      appSecret: process.env.TELEBIRR_APP_SECRET || '',
      merchantAppId: process.env.TELEBIRR_MERCHANT_APP_ID || '',
      merchantCode: process.env.TELEBIRR_MERCHANT_CODE || '',
      privateKey: (process.env.TELEBIRR_PRIVATE_KEY || '').replace(
        /\\n/g,
        '\n',
      ),
      publicKey: (process.env.TELEBIRR_PUBLIC_KEY || '').replace(/\\n/g, '\n'),
    };
  }

  isTelebirrLiveConfigured(): boolean {
    const cfg = this.getTelebirrConfig();
    return Boolean(
      cfg.fabricAppId &&
      cfg.fabricAppId !== 'sandbox-mock' &&
      cfg.appSecret &&
      cfg.appSecret !== 'sandbox-mock' &&
      cfg.merchantAppId &&
      cfg.merchantCode &&
      cfg.privateKey,
    );
  }

  async getSubscriptionSummary(userId: string, organizationId?: string) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const scopeFilter = workspaceWhere(userId, organizationId);
    const [projectsCount, databasesCount, buckets, payments] =
      await Promise.all([
        this.prisma.project.count({ where: scopeFilter }),
        this.prisma.databaseInstance.count({ where: scopeFilter }),
        this.prisma.storageBucket.findMany({
          where: scopeFilter,
          select: { sizeMb: true, usedMb: true },
        }),
        this.prisma.paymentTransaction.findMany({
          where: organizationId ? { organizationId } : { userId },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

    const allocatedStorageMb = buckets.reduce(
      (sum, b) => sum + (b.sizeMb || 0),
      0,
    );
    const usedStorageMb = buckets.reduce((sum, b) => sum + (b.usedMb || 0), 0);

    return {
      subscription: {
        id: sub.id,
        planId: sub.effectivePlanId,
        status: sub.status,
        provider: sub.provider,
        currentPeriodStart: sub.currentPeriodStart,
        currentPeriodEnd: sub.currentPeriodEnd,
        gracePeriodEndsAt: sub.gracePeriodEndsAt ?? null,
        cancelledAt: sub.cancelledAt ?? null,
      },
      plan: sub.plan,
      usage: {
        projectsCount,
        databasesCount,
        allocatedStorageMb,
        usedStorageMb: Number(usedStorageMb.toFixed(2)),
      },
      providers: {
        chapa: {
          mode: this.isChapaLiveConfigured()
            ? this.isChapaTestKey(process.env.CHAPA_SECRET_KEY)
              ? 'test'
              : 'live'
            : this.sandboxPaymentsAllowed()
              ? 'sandbox'
              : 'disabled',
        },
        telebirr: {
          mode: this.isTelebirrLiveConfigured()
            ? 'live'
            : this.sandboxPaymentsAllowed()
              ? 'sandbox'
              : 'disabled',
        },
      },
      payments,
    };
  }

  async assertCanCreateProject(
    userId: string,
    requestedMemoryMb?: number,
    requestedCpu?: number,
    organizationId?: string,
  ) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const plan = sub.plan;

    const currentProjects = await this.prisma.project.count({
      where: workspaceWhere(userId, organizationId),
    });

    if (plan.maxProjects >= 0 && currentProjects >= plan.maxProjects) {
      throw new ForbiddenException(
        `Project limit reached for your ${plan.name} plan (${currentProjects}/${plan.maxProjects}). Upgrade your plan to deploy more services.`,
      );
    }

    this.assertResourceWithinPlan(plan, requestedMemoryMb, requestedCpu);
  }

  async assertProjectResourceLimits(
    userId: string,
    requestedMemoryMb?: number,
    requestedCpu?: number,
    organizationId?: string,
  ) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    this.assertResourceWithinPlan(sub.plan, requestedMemoryMb, requestedCpu);
  }

  private assertResourceWithinPlan(
    plan: { name: string; maxMemoryMb: number; maxCpu: number },
    requestedMemoryMb?: number,
    requestedCpu?: number,
  ) {
    if (
      typeof requestedMemoryMb === 'number' &&
      requestedMemoryMb > plan.maxMemoryMb
    ) {
      throw new ForbiddenException(
        `Requested memory (${requestedMemoryMb} MB) exceeds your ${plan.name} plan limit (${plan.maxMemoryMb} MB). Upgrade your plan to allocate more RAM.`,
      );
    }

    if (typeof requestedCpu === 'number' && requestedCpu > plan.maxCpu) {
      throw new ForbiddenException(
        `Requested CPU (${requestedCpu} vCPU) exceeds your ${plan.name} plan limit (${plan.maxCpu} vCPU). Upgrade your plan to allocate more CPU.`,
      );
    }
  }

  async assertCanCreateDatabase(
    userId: string,
    organizationId?: string,
    requestedMemoryMb?: number,
    requestedCpu?: number,
  ) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const plan = sub.plan;

    const currentDbs = await this.prisma.databaseInstance.count({
      where: workspaceWhere(userId, organizationId),
    });

    if (plan.maxDatabases >= 0 && currentDbs >= plan.maxDatabases) {
      throw new ForbiddenException(
        `Database limit reached for your ${plan.name} plan (${currentDbs}/${plan.maxDatabases}). Upgrade your plan to provision managed databases.`,
      );
    }

    this.assertResourceWithinPlan(plan, requestedMemoryMb, requestedCpu);
  }

  async assertCanAllocateStorage(
    userId: string,
    additionalMb: number,
    organizationId?: string,
  ) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const plan = sub.plan;

    const buckets = await this.prisma.storageBucket.findMany({
      where: workspaceWhere(userId, organizationId),
      select: { sizeMb: true },
    });

    const currentAllocatedMb = buckets.reduce(
      (sum, b) => sum + (b.sizeMb || 0),
      0,
    );
    if (
      plan.maxStorageMb >= 0 &&
      currentAllocatedMb + additionalMb > plan.maxStorageMb
    ) {
      throw new ForbiddenException(
        `Storage quota exceeded for your ${plan.name} plan (${currentAllocatedMb + additionalMb} MB > ${plan.maxStorageMb} MB). Upgrade your plan for more storage.`,
      );
    }
  }

  async assertCanUploadFile(
    userId: string,
    fileSizeMb: number,
    organizationId?: string,
  ) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const plan = sub.plan;

    const buckets = await this.prisma.storageBucket.findMany({
      where: workspaceWhere(userId, organizationId),
      select: { usedMb: true },
    });

    const currentUsedMb = buckets.reduce((sum, b) => sum + (b.usedMb || 0), 0);
    if (
      plan.maxStorageMb >= 0 &&
      currentUsedMb + fileSizeMb > plan.maxStorageMb
    ) {
      throw new ForbiddenException(
        `Storage upload quota exceeded for your ${plan.name} plan (${(currentUsedMb + fileSizeMb).toFixed(2)} MB > ${plan.maxStorageMb} MB). Upgrade your plan for more storage.`,
      );
    }
  }

  private signTelebirrPayload(
    params: Record<string, string>,
    privateKeyPem: string,
  ): string {
    const canonical = Object.keys(params)
      .filter(
        (k) =>
          k !== 'sign' &&
          k !== 'sign_type' &&
          params[k] !== undefined &&
          params[k] !== '',
      )
      .sort()
      .map((k) => `${k}=${params[k]}`)
      .join('&');

    const signer = crypto.createSign('RSA-SHA256');
    signer.update(canonical, 'utf8');
    signer.end();
    return signer.sign(privateKeyPem, 'base64');
  }

  private async requestTelebirrFabricToken(): Promise<string> {
    const cfg = this.getTelebirrConfig();
    const res = await fetch(`${cfg.baseUrl}/payment/v1/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-APP-Key': cfg.fabricAppId,
      },
      body: JSON.stringify({ appSecret: cfg.appSecret }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data?.token) {
      throw new BadRequestException(
        data?.errorMsg ||
          data?.message ||
          'Failed to obtain Telebirr Fabric token.',
      );
    }
    return data.token;
  }

  private async initiateTelebirrCheckout(
    plan: { id: string; name: string; priceEtb: number },
    txRef: string,
    apiUrl: string,
    frontendUrl: string,
  ): Promise<{ checkoutUrl: string; isSandbox: boolean }> {
    if (!this.isTelebirrLiveConfigured()) {
      return {
        checkoutUrl: `${frontendUrl}/billing?sandbox_tx=${txRef}&plan=${plan.id}&provider=TELEBIRR`,
        isSandbox: true,
      };
    }

    const cfg = this.getTelebirrConfig();
    const token = await this.requestTelebirrFabricToken();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = crypto.randomBytes(16).toString('hex');

    const bizContent: Record<string, string> = {
      notify_url: `${apiUrl}/api/v1/billing/webhooks/telebirr`,
      redirect_url: `${frontendUrl}/billing?tx_ref=${txRef}&provider=TELEBIRR`,
      appid: cfg.merchantAppId,
      merch_code: cfg.merchantCode,
      merch_order_id: txRef,
      trade_type: 'Checkout',
      title: `Semay ${plan.name} Plan`,
      total_amount: String(plan.priceEtb),
      trans_currency: 'ETB',
      timeout_express: '120m',
    };

    const signFields: Record<string, string> = {
      timestamp,
      nonce_str: nonceStr,
      method: 'payment.preorder',
      version: '1.0',
      ...bizContent,
    };

    const sign = this.signTelebirrPayload(signFields, cfg.privateKey);
    const res = await fetch(`${cfg.baseUrl}/payment/v1/merchant/preOrder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-APP-Key': cfg.fabricAppId,
        Authorization: token,
      },
      body: JSON.stringify({
        timestamp,
        nonce_str: nonceStr,
        method: 'payment.preorder',
        version: '1.0',
        sign_type: 'SHA256WithRSA',
        sign,
        biz_content: bizContent,
      }),
    });

    const data: any = await res.json().catch(() => ({}));
    const prepayId: string | undefined = data?.biz_content?.prepay_id;
    if (!res.ok || data?.result !== 'SUCCESS' || !prepayId) {
      throw new BadRequestException(
        data?.msg ||
          data?.errorMsg ||
          'Failed to initialize Telebirr checkout session.',
      );
    }

    const rawRequestParams: Record<string, string> = {
      appid: cfg.merchantAppId,
      merch_code: cfg.merchantCode,
      nonce_str: nonceStr,
      prepay_id: prepayId,
      timestamp,
    };
    const checkoutSign = this.signTelebirrPayload(
      rawRequestParams,
      cfg.privateKey,
    );
    const query = new URLSearchParams({
      ...rawRequestParams,
      sign: checkoutSign,
      sign_type: 'SHA256WithRSA',
    }).toString();

    return {
      checkoutUrl: `${cfg.checkoutBaseUrl}?${query}`,
      isSandbox: false,
    };
  }

  async initiateCheckout(
    userId: string,
    dto: CreateCheckoutDto,
    organizationId?: string,
  ) {
    const targetPlanId = (
      dto.planId ||
      dto.planTier?.toLowerCase() ||
      ''
    ).trim();
    if (!targetPlanId) {
      throw new BadRequestException('planId or planTier is required.');
    }
    const plan = await this.prisma.plan.findUnique({
      where: { id: targetPlanId },
    });
    if (!plan) {
      throw new NotFoundException(`Plan '${targetPlanId}' not found.`);
    }

    if (plan.priceEtb === 0) {
      const sub = await this.upsertWorkspaceSubscription(
        userId,
        organizationId,
        {
          planId: plan.id,
          status: 'ACTIVE',
          provider: 'FREE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: null,
          gracePeriodEndsAt: null,
          cancelledAt: null,
        },
        true,
      );

      return {
        upgraded: true,
        sandbox: false,
        planId: plan.id,
        subscription: sub,
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    if (!user) {
      throw new NotFoundException('User not found.');
    }

    const txRef = `semay-${crypto.randomBytes(8).toString('hex')}`;
    const provider = dto.provider || 'CHAPA';
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    const apiUrl = process.env.API_URL || 'http://localhost:3001';

    let checkoutUrl = `${frontendUrl}/billing?sandbox_tx=${txRef}&plan=${plan.id}&provider=${provider}`;
    let isSandbox = true;

    if (provider === 'TELEBIRR') {
      if (!this.isTelebirrLiveConfigured() && !this.sandboxPaymentsAllowed()) {
        throw new BadRequestException(
          'Telebirr payments are not configured on this server. Choose another payment method or contact support.',
        );
      }
      const tbResult = await this.initiateTelebirrCheckout(
        plan,
        txRef,
        apiUrl,
        frontendUrl,
      );
      checkoutUrl = tbResult.checkoutUrl;
      isSandbox = tbResult.isSandbox;
    } else if (!this.isChapaLiveConfigured() && !this.sandboxPaymentsAllowed()) {
      throw new BadRequestException(
        'Chapa payments are not configured on this server. Choose another payment method or contact support.',
      );
    } else if (this.isChapaLiveConfigured()) {
      const chapaSecret = process.env.CHAPA_SECRET_KEY!;
      const isV2 = chapaSecret.startsWith('CHAPA_');

      if (isV2) {
        const response = await fetch(
          'https://api.chapa.global/v2/payments/hosted',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${chapaSecret}`,
              'Content-Type': 'application/json',
              'Idempotency-Key': txRef,
            },
            body: JSON.stringify({
              amount: plan.priceEtb * 100,
              currency: 'ETB',
              merchant_reference: txRef,
              customer: {
                email: user.email,
                first_name: user.firstName,
                last_name: user.lastName,
              },
              ...(apiUrl.startsWith('https://')
                ? { callback_url: `${apiUrl}/api/v1/billing/webhooks/chapa` }
                : {}),
              ...(frontendUrl.startsWith('https://')
                ? { return_url: `${frontendUrl}/billing?tx_ref=${txRef}` }
                : {}),
            }),
          },
        );
        const data: any = await response.json().catch(() => ({}));
        const v2Url = data?.checkout_url || data?.data?.checkout_url;
        if (!response.ok || !v2Url) {
          throw new BadRequestException(
            data?.message ||
              data?.error?.message ||
              'Failed to initialize Chapa v2 checkout session.',
          );
        }
        checkoutUrl = v2Url;
        isSandbox = false;
      } else {
        const response = await fetch(
          'https://api.chapa.co/v1/transaction/initialize',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${chapaSecret}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              amount: String(plan.priceEtb),
              currency: 'ETB',
              email: user.email,
              first_name: user.firstName,
              last_name: user.lastName,
              tx_ref: txRef,
              callback_url: `${apiUrl}/api/v1/billing/webhooks/chapa`,
              return_url: `${frontendUrl}/billing?tx_ref=${txRef}`,
              'customization[title]': `Semay ${plan.name} Plan`,
              'customization[description]': `Monthly subscription for Semay ${plan.name}`,
            }),
          },
        );

        const data: any = await response.json().catch(() => ({}));
        if (
          !response.ok ||
          data?.status !== 'success' ||
          !data?.data?.checkout_url
        ) {
          throw new BadRequestException(
            data?.message || 'Failed to initialize Chapa checkout session.',
          );
        }
        checkoutUrl = data.data.checkout_url;
        isSandbox = false;
      }
    }

    const transaction = await this.prisma.paymentTransaction.create({
      data: {
        userId,
        ...(organizationId ? { organizationId } : {}),
        planId: plan.id,
        txRef,
        amountEtb: plan.priceEtb,
        currency: 'ETB',
        provider,
        status: 'PENDING',
        checkoutUrl,
      },
    });

    return {
      upgraded: false,
      sandbox: isSandbox,
      provider,
      txRef: transaction.txRef,
      amountEtb: transaction.amountEtb,
      currency: transaction.currency,
      checkoutUrl,
      planId: plan.id,
    };
  }

  getWebhookSecret(): string {
    const configured =
      process.env.CHAPA_WEBHOOK_SECRET || process.env.CHAPA_SECRET_KEY;
    if (configured) return configured;
    if (this.sandboxPaymentsAllowed()) return 'semay-chapa-sandbox-secret';
    throw new UnauthorizedException(
      'Payment webhook secret is not configured.',
    );
  }

  verifyChapaSignature(
    rawPayload: string | Buffer,
    signatureHeader?: string,
  ): boolean {
    if (!signatureHeader) return false;
    const secret = this.getWebhookSecret();
    const expected = crypto
      .createHmac('sha256', secret)
      .update(rawPayload)
      .digest('hex');

    const providedBuf = Buffer.from(signatureHeader.trim().toLowerCase());
    const expectedBuf = Buffer.from(expected.toLowerCase());
    if (providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  }

  private async verifyChapaWithApi(
    txRef: string,
    chapaSecret: string,
  ): Promise<{ ok: boolean; reference: string | null; raw: any }> {
    const isV2 = chapaSecret.startsWith('CHAPA_');
    const url = isV2
      ? `https://api.chapa.global/v2/payments/${encodeURIComponent(txRef)}/verify`
      : `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(txRef)}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${chapaSecret}`,
        'Content-Type': 'application/json',
      },
    });
    const data: any = await response.json().catch(() => ({}));

    if (isV2) {
      const st = String(data?.status || data?.data?.status || '').toLowerCase();
      const ok =
        response.ok &&
        (st === 'success' || st === 'succeeded' || st === 'paid');
      return {
        ok,
        reference: data?.data?.reference || data?.reference || null,
        raw: data,
      };
    }

    const ok =
      response.ok &&
      data?.status === 'success' &&
      data?.data?.status === 'success';
    return { ok, reference: data?.data?.reference || null, raw: data };
  }

  async handleChapaWebhook(
    rawBody: string | Buffer | undefined,
    body: any,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const sigHeaderRaw =
      headers['x-chapa-signature'] || headers['chapa-signature'];
    const signature = Array.isArray(sigHeaderRaw)
      ? sigHeaderRaw[0]
      : sigHeaderRaw;

    const payloadToVerify =
      rawBody && (typeof rawBody === 'string' || Buffer.isBuffer(rawBody))
        ? rawBody
        : JSON.stringify(body || {});

    if (!this.verifyChapaSignature(payloadToVerify, signature)) {
      throw new UnauthorizedException('Invalid Chapa webhook signature.');
    }

    const txRef: string | undefined =
      body?.tx_ref || body?.trx_ref || body?.merchant_reference;
    if (!txRef) {
      throw new BadRequestException('Missing tx_ref in Chapa webhook payload.');
    }

    const tx = await this.prisma.paymentTransaction.findUnique({
      where: { txRef },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    if (tx.status === 'SUCCESS') {
      return { received: true, alreadyProcessed: true, txRef };
    }

    const eventStatus = String(body?.status || '').toLowerCase();
    if (
      eventStatus === 'success' ||
      eventStatus === 'succeeded' ||
      eventStatus === 'paid'
    ) {
      const chapaSecret = process.env.CHAPA_SECRET_KEY;
      if (chapaSecret && chapaSecret !== 'sandbox-mock') {
        const verified = await this.verifyChapaWithApi(txRef, chapaSecret);
        if (!verified.ok) {
          throw new UnauthorizedException(
            'Chapa transaction verification failed.',
          );
        }
      }

      const updated = await this.markTransactionSucceeded(
        tx.id,
        body?.reference || body?.ref_id || null,
        typeof payloadToVerify === 'string'
          ? payloadToVerify
          : payloadToVerify.toString('utf8'),
      );
      return {
        received: true,
        upgraded: true,
        txRef,
        planId: updated.planId,
      };
    }

    await this.prisma.paymentTransaction.update({
      where: { id: tx.id },
      data: {
        status: 'FAILED',
        rawWebhookPayload:
          typeof payloadToVerify === 'string'
            ? payloadToVerify
            : payloadToVerify.toString('utf8'),
      },
    });

    return { received: true, upgraded: false, txRef, status: 'FAILED' };
  }

  private async markTransactionSucceeded(
    transactionId: string,
    chapaReference: string | null,
    rawWebhookPayload: string | null,
  ) {
    const tx = await this.prisma.paymentTransaction.update({
      where: { id: transactionId },
      data: {
        status: 'SUCCESS',
        chapaReference,
        rawWebhookPayload,
        verifiedAt: new Date(),
      },
    });

    const periodStart = new Date();
    const periodEnd = new Date(
      periodStart.getTime() + 30 * 24 * 60 * 60 * 1000,
    );

    const sub = await this.upsertWorkspaceSubscription(
      tx.userId,
      tx.organizationId ?? undefined,
      {
        planId: tx.planId,
        status: 'ACTIVE',
        provider: tx.provider,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        gracePeriodEndsAt: null,
        cancelledAt: null,
      },
    );

    void this.activity?.recordAudit({
      organizationId: sub?.organizationId ?? tx.organizationId ?? null,
      actorUserId: tx.userId,
      category: 'billing',
      action: 'PLAN_UPGRADED',
      title: `Plan upgraded to ${tx.planId}`,
      subtitle: `${tx.amountEtb} ${tx.currency} via ${tx.provider} (${tx.txRef})`,
    });
    void this.activity?.notifyUser({
      userId: tx.userId,
      organizationId: sub?.organizationId ?? tx.organizationId ?? null,
      category: 'billing',
      title: `Subscription upgraded to ${tx.planId}`,
      subtitle: `Payment verified via ${tx.provider} (${tx.amountEtb} ETB)`,
    });

    return tx;
  }

  verifyTelebirrSignature(
    rawPayload: string | Buffer,
    body: any,
    signatureHeader?: string,
  ): boolean {
    const cfg = this.getTelebirrConfig();
    if (this.isTelebirrLiveConfigured()) {
      if (!cfg.publicKey) {
        this.logger.error(
          'Telebirr live mode is configured without TELEBIRR_PUBLIC_KEY; rejecting webhook.',
        );
        return false;
      }
      const sig = signatureHeader || body?.sign;
      if (!sig || typeof sig !== 'string') return false;
      const canonical = Object.keys(body || {})
        .filter(
          (k) =>
            k !== 'sign' &&
            k !== 'sign_type' &&
            body[k] !== undefined &&
            body[k] !== '',
        )
        .sort()
        .map((k) => `${k}=${body[k]}`)
        .join('&');
      const verifier = crypto.createVerify('RSA-SHA256');
      verifier.update(canonical, 'utf8');
      verifier.end();
      try {
        return verifier.verify(cfg.publicKey, sig, 'base64');
      } catch {
        return false;
      }
    }

    // Sandbox mode uses HMAC-SHA256 verification
    return this.verifyChapaSignature(rawPayload, signatureHeader);
  }

  async handleTelebirrWebhook(
    rawBody: string | Buffer | undefined,
    body: any,
    headers: Record<string, string | string[] | undefined>,
  ) {
    const sigHeaderRaw =
      headers['x-telebirr-signature'] || headers['telebirr-signature'];
    const signature = Array.isArray(sigHeaderRaw)
      ? sigHeaderRaw[0]
      : sigHeaderRaw;

    const payloadToVerify =
      rawBody && (typeof rawBody === 'string' || Buffer.isBuffer(rawBody))
        ? rawBody
        : JSON.stringify(body || {});

    if (!this.verifyTelebirrSignature(payloadToVerify, body, signature)) {
      throw new UnauthorizedException('Invalid Telebirr webhook signature.');
    }

    const txRef: string | undefined =
      body?.merch_order_id || body?.tx_ref || body?.trx_ref;
    if (!txRef) {
      throw new BadRequestException(
        'Missing merch_order_id or tx_ref in Telebirr webhook payload.',
      );
    }

    const tx = await this.prisma.paymentTransaction.findUnique({
      where: { txRef },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    if (tx.status === 'SUCCESS') {
      return { received: true, alreadyProcessed: true, txRef };
    }

    const tradeStatus = String(
      body?.trade_status || body?.status || '',
    ).toLowerCase();
    if (tradeStatus === 'completed' || tradeStatus === 'success') {
      const updated = await this.markTransactionSucceeded(
        tx.id,
        body?.payment_order_id || body?.trans_id || body?.reference || null,
        typeof payloadToVerify === 'string'
          ? payloadToVerify
          : payloadToVerify.toString('utf8'),
      );
      return {
        received: true,
        upgraded: true,
        provider: 'TELEBIRR',
        txRef,
        planId: updated.planId,
      };
    }

    await this.prisma.paymentTransaction.update({
      where: { id: tx.id },
      data: {
        status: 'FAILED',
        rawWebhookPayload:
          typeof payloadToVerify === 'string'
            ? payloadToVerify
            : payloadToVerify.toString('utf8'),
      },
    });

    return {
      received: true,
      upgraded: false,
      provider: 'TELEBIRR',
      txRef,
      status: 'FAILED',
    };
  }

  private async queryTelebirrOrder(txRef: string): Promise<boolean> {
    if (!this.isTelebirrLiveConfigured()) return false;
    const cfg = this.getTelebirrConfig();
    const token = await this.requestTelebirrFabricToken();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const nonceStr = crypto.randomBytes(16).toString('hex');

    const bizContent: Record<string, string> = {
      appid: cfg.merchantAppId,
      merch_code: cfg.merchantCode,
      merch_order_id: txRef,
    };
    const sign = this.signTelebirrPayload(
      {
        timestamp,
        nonce_str: nonceStr,
        method: 'payment.queryorder',
        version: '1.0',
        ...bizContent,
      },
      cfg.privateKey,
    );

    const res = await fetch(`${cfg.baseUrl}/payment/v1/merchant/queryOrder`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-APP-Key': cfg.fabricAppId,
        Authorization: token,
      },
      body: JSON.stringify({
        timestamp,
        nonce_str: nonceStr,
        method: 'payment.queryorder',
        version: '1.0',
        sign_type: 'SHA256WithRSA',
        sign,
        biz_content: bizContent,
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    return (
      res.ok &&
      data?.result === 'SUCCESS' &&
      String(data?.biz_content?.order_status || '').toUpperCase() ===
        'PAY_SUCCESS'
    );
  }

  async simulateSandboxPayment(
    userId: string,
    txRef: string,
    organizationId?: string,
    telebirrPhone?: string,
  ) {
    if (!this.sandboxPaymentsAllowed()) {
      throw new ForbiddenException(
        'Sandbox payments are disabled in production.',
      );
    }
    const tx = await this.prisma.paymentTransaction.findFirst({
      where: organizationId
        ? {
            txRef,
            OR: [{ organizationId }, { userId, organizationId: null }],
          }
        : { txRef, userId },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    if (tx.provider === 'TELEBIRR') {
      if (this.isTelebirrLiveConfigured()) {
        throw new ForbiddenException(
          'Telebirr sandbox simulation is disabled in live mode.',
        );
      }

      const payload = JSON.stringify({
        event: 'telebirr.completed',
        merch_order_id: tx.txRef,
        trade_status: 'Completed',
        total_amount: String(tx.amountEtb),
        trans_currency: tx.currency,
        ...(telebirrPhone ? { msisdn: telebirrPhone } : {}),
        payment_order_id: `TB-SANDBOX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      });
      const signature = crypto
        .createHmac('sha256', this.getWebhookSecret())
        .update(payload)
        .digest('hex');

      return this.handleTelebirrWebhook(payload, JSON.parse(payload), {
        'x-telebirr-signature': signature,
      });
    }

    const chapaSecret = process.env.CHAPA_SECRET_KEY;
    if (
      chapaSecret &&
      !this.isChapaTestKey(chapaSecret) &&
      chapaSecret !== 'sandbox-mock'
    ) {
      throw new ForbiddenException(
        'Sandbox simulation is disabled in live mode.',
      );
    }

    const payload = JSON.stringify({
      event: 'charge.success',
      tx_ref: tx.txRef,
      status: 'success',
      amount: String(tx.amountEtb),
      currency: tx.currency,
      reference: `CHAPA-SANDBOX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
    });

    const signature = crypto
      .createHmac('sha256', this.getWebhookSecret())
      .update(payload)
      .digest('hex');

    return this.handleChapaWebhook(payload, JSON.parse(payload), {
      'x-chapa-signature': signature,
    });
  }

  async verifyTransaction(
    userId: string,
    txRef: string,
    organizationId?: string,
  ) {
    const tx = await this.prisma.paymentTransaction.findFirst({
      where: organizationId
        ? {
            txRef,
            OR: [{ organizationId }, { userId, organizationId: null }],
          }
        : { txRef, userId },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    if (tx.status === 'SUCCESS') {
      return {
        verified: true,
        status: 'SUCCESS',
        planId: tx.planId,
        provider: tx.provider,
      };
    }

    if (tx.provider === 'TELEBIRR') {
      const paid = await this.queryTelebirrOrder(txRef);
      if (paid) {
        await this.markTransactionSucceeded(
          tx.id,
          `TB-${txRef}`,
          JSON.stringify({ verifiedVia: 'queryorder', txRef }),
        );
        return {
          verified: true,
          status: 'SUCCESS',
          planId: tx.planId,
          provider: 'TELEBIRR',
        };
      }
      return {
        verified: false,
        status: tx.status,
        planId: tx.planId,
        provider: 'TELEBIRR',
      };
    }

    const chapaSecret = process.env.CHAPA_SECRET_KEY;
    if (chapaSecret && chapaSecret !== 'sandbox-mock') {
      const verified = await this.verifyChapaWithApi(txRef, chapaSecret);
      if (verified.ok) {
        await this.markTransactionSucceeded(
          tx.id,
          verified.reference,
          JSON.stringify(verified.raw),
        );
        return {
          verified: true,
          status: 'SUCCESS',
          planId: tx.planId,
          provider: 'CHAPA',
        };
      }
    }

    return {
      verified: false,
      status: tx.status,
      planId: tx.planId,
      provider: tx.provider,
    };
  }

  async cancelSubscription(userId: string, organizationId?: string) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    if (sub.planId === 'free' || sub.effectivePlanId === 'free') {
      throw new BadRequestException(
        'Workspace is already on the Free plan and has no active paid subscription to cancel.',
      );
    }

    const cancelledAt = new Date();
    const updated = await this.prisma.subscription.update({
      where: { id: sub.id },
      data: {
        status: 'CANCELLED',
        gracePeriodEndsAt: null,
        cancelledAt,
      },
      include: { plan: true },
    });

    void this.activity?.recordAudit({
      organizationId: sub.organizationId ?? organizationId ?? null,
      actorUserId: userId,
      category: 'billing',
      action: 'SUBSCRIPTION_CANCELLED',
      title: `Cancelled ${sub.planId} subscription`,
      subtitle: 'Workspace reverted to Free plan limits.',
    });

    if (organizationId) {
      void this.activity?.notifyWorkspace({
        organizationId,
        category: 'billing',
        title: `Subscription cancelled (${sub.planId})`,
        subtitle: 'Workspace quotas have been reverted to the Free plan.',
      });
    } else {
      void this.activity?.notifyUser({
        userId,
        category: 'billing',
        title: `Subscription cancelled (${sub.planId})`,
        subtitle: 'Your quotas have been reverted to the Free plan.',
      });
    }

    return {
      cancelled: true,
      cancelledAt: cancelledAt.toISOString(),
      previousPlanId: sub.planId,
      effectivePlanId: 'free',
      subscription: updated,
    };
  }

  private formatInvoiceNumber(tx: {
    id: string;
    txRef: string;
    createdAt: Date;
  }): string {
    const d = new Date(tx.createdAt || Date.now());
    const ym = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const short = tx.txRef
      .replace(/^semay-/i, '')
      .slice(0, 8)
      .toUpperCase();
    return `INV-${ym}-${short || tx.id.slice(0, 8).toUpperCase()}`;
  }

  async listInvoices(userId: string, organizationId?: string) {
    const rows = await this.prisma.paymentTransaction.findMany({
      where: organizationId
        ? { organizationId, status: 'SUCCESS' }
        : { userId, status: 'SUCCESS' },
      include: { plan: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return rows.map((tx: any) => ({
      id: tx.id,
      invoiceNumber: this.formatInvoiceNumber(tx),
      txRef: tx.txRef,
      planId: tx.planId,
      planName: tx.plan?.name || tx.planId,
      amountEtb: tx.amountEtb,
      currency: tx.currency,
      provider: tx.provider,
      providerReference: tx.chapaReference || null,
      issuedAt: tx.verifiedAt || tx.createdAt,
      downloadUrl: `/api/v1/billing/invoices/${tx.id}/download`,
    }));
  }

  async getInvoiceDownload(
    userId: string,
    invoiceOrTxId: string,
    organizationId?: string,
    format: 'pdf' | 'html' = 'pdf',
  ): Promise<{
    buffer: Buffer;
    contentType: string;
    filename: string;
    invoiceNumber: string;
  }> {
    const scopeWhere = organizationId
      ? {
          OR: [{ organizationId }, { userId, organizationId: null }],
        }
      : { userId };

    const tx: any = await this.prisma.paymentTransaction.findFirst({
      where: {
        AND: [
          scopeWhere,
          { OR: [{ id: invoiceOrTxId }, { txRef: invoiceOrTxId }] },
        ],
      },
      include: {
        plan: true,
        user: { select: { firstName: true, lastName: true, email: true } },
        organization: { select: { name: true } },
      },
    });

    if (!tx) {
      throw new NotFoundException(`Invoice '${invoiceOrTxId}' not found.`);
    }
    if (tx.status !== 'SUCCESS') {
      throw new BadRequestException(
        `Invoice download is only available for settled transactions (current status: ${tx.status}).`,
      );
    }

    const invoiceNumber = this.formatInvoiceNumber(tx);
    const data: InvoiceDocumentData = {
      invoiceNumber,
      txRef: tx.txRef,
      provider: tx.provider,
      providerReference: tx.chapaReference || 'Verified',
      planName: tx.plan?.name || tx.planId,
      planId: tx.planId,
      amountEtb: tx.amountEtb,
      currency: tx.currency || 'ETB',
      status: tx.status,
      issuedAt: new Date(tx.verifiedAt || tx.createdAt || Date.now()),
      workspaceName: tx.organization?.name || 'Personal Workspace',
      customerName:
        `${tx.user?.firstName || ''} ${tx.user?.lastName || ''}`.trim() ||
        'Semay Customer',
      customerEmail: tx.user?.email || '',
    };

    if (format === 'html') {
      const html = buildInvoiceHtml(data);
      return {
        buffer: Buffer.from(html, 'utf8'),
        contentType: 'text/html; charset=utf-8',
        filename: `semay-invoice-${tx.txRef}.html`,
        invoiceNumber,
      };
    }

    return {
      buffer: buildInvoicePdfBuffer(data),
      contentType: 'application/pdf',
      filename: `semay-invoice-${tx.txRef}.pdf`,
      invoiceNumber,
    };
  }
}
