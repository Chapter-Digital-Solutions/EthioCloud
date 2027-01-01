import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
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
import { UpdateSpendGuardDto } from './dto/update-spend-guard.dto';
import { workspaceWhere } from '../common/workspace/workspace-scope';
import { ActivityService } from '../activity/activity.service';
import { EmailService } from '../common/email/email.service';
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
  maxDomains: number;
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
    maxDomains: 2,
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
    maxDomains: 10,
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
    maxDomains: 50,
    description: 'For startups and teams scaling full-stack.',
  },
];

export const SPEND_CAP_EXCEEDED = 'SPEND_CAP_EXCEEDED';
export const MAX_SPEND_CAP_ETB = 1_000_000;

export interface SpendGuardStatus {
  monthlyCapEtb: number | null;
  autoPause: boolean;
  /** paidEtb + committedEtb, calendar-month (Africa/Addis_Ababa) cash basis. */
  spentEtb: number;
  /** Sum of SUCCESS PaymentTransactions settled in the current period. */
  paidEtb: number;
  /** Current paid-plan price reserved when its renewal falls due before period end. */
  committedEtb: number;
  remainingEtb: number | null;
  percentUsed: number | null;
  periodStart: string;
  periodEnd: string;
  status: 'ok' | 'warning' | 'exceeded';
}

@Injectable()
export class BillingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingService.name);
  private reconcileTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly activity?: ActivityService,
    @Optional() private readonly email?: EmailService,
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
      if (sub.cancelledAt) {
        // Cancel-at-period-end: the paid period is over and the owner chose
        // not to renew, so there is no PAST_DUE grace — go straight to Free.
        // Existing resources keep running; only quotas for new creation drop.
        await this.prisma.subscription.update({
          where: { id: sub.id },
          data: {
            planId: 'free',
            status: 'CANCELLED',
            provider: 'FREE',
            gracePeriodEndsAt: null,
          },
        });
        downgradedAfterGrace++;
        void this.activity?.recordAudit({
          organizationId: sub.organizationId ?? null,
          actorUserId: sub.userId,
          category: 'billing',
          action: 'SUBSCRIPTION_ENDED_AFTER_CANCEL',
          title: `Cancelled ${sub.planId} subscription reached period end`,
          subtitle: 'Moved to Free quotas. Existing resources were not deleted.',
        });
        if (sub.organizationId) {
          void this.activity?.notifyWorkspace({
            organizationId: sub.organizationId,
            category: 'billing',
            title: 'Workspace is now on the Free plan',
            subtitle: `Your cancelled ${sub.planId} period ended. Existing resources keep running; new creation uses Free quotas.`,
          });
        }
        continue;
      }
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

  private isPlaceholderSecret(value?: string): boolean {
    if (!value) return true;
    const v = value.trim().toLowerCase();
    return (
      !v ||
      v === 'sandbox-mock' ||
      v.startsWith('change-me') ||
      v.startsWith('changeme') ||
      v.includes('your-') ||
      v.includes('placeholder')
    );
  }

  /** A Chapa *test* key is not a live key: it must never unlock paid plans in production. */
  private isChapaLiveConfigured(): boolean {
    const key = process.env.CHAPA_SECRET_KEY;
    return Boolean(
      key && !this.isPlaceholderSecret(key) && !this.isChapaTestKey(key),
    );
  }

  private isChapaTestConfigured(): boolean {
    const key = process.env.CHAPA_SECRET_KEY;
    return Boolean(key && this.isChapaTestKey(key));
  }

  /**
   * Sandbox checkout is for local development and tests only. It is ALWAYS
   * blocked in production (ALLOW_SANDBOX_PAYMENTS cannot override this), and
   * fail-closed when NODE_ENV is unset/unknown unless explicitly allowed.
   */
  private sandboxPaymentsAllowed(): boolean {
    if (process.env.NODE_ENV === 'production') return false;
    if (process.env.ALLOW_SANDBOX_PAYMENTS === 'true') return true;
    return (
      process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'
    );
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
      !this.isPlaceholderSecret(cfg.fabricAppId) &&
      !this.isPlaceholderSecret(cfg.appSecret) &&
      !this.isPlaceholderSecret(cfg.merchantAppId) &&
      !this.isPlaceholderSecret(cfg.merchantCode) &&
      cfg.privateKey &&
      cfg.privateKey.includes('PRIVATE KEY'),
    );
  }

  async getSubscriptionSummary(userId: string, organizationId?: string, callerRole?: string) {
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
        cancelAtPeriodEnd: Boolean(
          sub.cancelledAt &&
            sub.planId !== 'free' &&
            sub.currentPeriodEnd &&
            new Date(sub.currentPeriodEnd).getTime() > Date.now(),
        ),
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
            ? 'live'
            : this.isChapaTestConfigured() && this.sandboxPaymentsAllowed()
              ? 'test'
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
      // Payment history is OWNER-only financial data (amounts, refs, payer
      // trail). DEVELOPER/VIEWER see plan + usage, not the ledger. Raw
      // gateway payloads are never exposed to anyone.
      paymentsVisible: callerRole === undefined || callerRole === 'OWNER',
      payments:
        callerRole === undefined || callerRole === 'OWNER'
          ? payments.map(({ rawWebhookPayload: _raw, ...rest }: any) => rest)
          : [],
      spendGuard: await this.getSpendGuard(userId, organizationId),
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
    await this.assertSpendGuardAllowsPaidResource(
      userId,
      organizationId,
      'project creation',
    );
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
    await this.assertSpendGuardAllowsPaidResource(
      userId,
      organizationId,
      'database creation',
    );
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
    await this.assertSpendGuardAllowsPaidResource(
      userId,
      organizationId,
      'storage bucket creation',
    );
  }

  /**
   * Custom-domain quota. Plan rows have no maxDomains column yet, so the cap
   * is derived from maxProjects (free 2 / starter 10 / pro 50) until a
   * dedicated Plan.maxDomains field lands. Spend Guard also applies.
   */
  async assertCanAddDomain(userId: string, organizationId?: string) {
    await this.assertSpendGuardAllowsPaidResource(
      userId,
      organizationId,
      'custom domain creation',
    );
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    const plan = sub.plan;
    if (
      (plan.maxDomains ?? plan.maxProjects) >= 0 &&
      typeof (this.prisma as any).customDomain?.count === 'function'
    ) {
      const current = await (this.prisma as any).customDomain.count({
        where: { project: workspaceWhere(userId, organizationId) },
      });
      const domainLimit = plan.maxDomains ?? plan.maxProjects;
      if (current >= domainLimit) {
        throw new ForbiddenException(
          `Custom domain limit reached for your ${plan.name} plan (${current}/${domainLimit}). Upgrade your plan to add more domains.`,
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Birr Spend Guard: a hard, owner-set monthly ETB cap. Unlike prepaid
  // wallet-drain models, Semay never charges past the cap: at >=80% the
  // workspace is warned, at >=100% (with autoPause) new paid-resource
  // creation and paid checkouts are blocked until the cap is raised or the
  // next calendar month (Africa/Addis_Ababa) begins. Existing resources keep
  // running; nothing is deleted and no surprise bill can accrue.
  // ---------------------------------------------------------------------------

  private spendGuardPeriod(now = new Date()): {
    periodStart: Date;
    periodEnd: Date;
  } {
    // Africa/Addis_Ababa is UTC+3 year-round (no DST).
    const EAT_MS = 3 * 60 * 60 * 1000;
    const eat = new Date(now.getTime() + EAT_MS);
    const y = eat.getUTCFullYear();
    const m = eat.getUTCMonth();
    return {
      periodStart: new Date(Date.UTC(y, m, 1) - EAT_MS),
      periodEnd: new Date(Date.UTC(y, m + 1, 1) - EAT_MS),
    };
  }

  async getSpendGuard(
    userId: string,
    organizationId?: string,
    now = new Date(),
  ): Promise<SpendGuardStatus> {
    const { periodStart, periodEnd } = this.spendGuardPeriod(now);
    const base = {
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
    };
    if (
      !organizationId ||
      typeof (this.prisma as any).organization?.findUnique !== 'function'
    ) {
      return {
        monthlyCapEtb: null,
        autoPause: true,
        spentEtb: 0,
        paidEtb: 0,
        committedEtb: 0,
        remainingEtb: null,
        percentUsed: null,
        ...base,
        status: 'ok',
      };
    }

    const org = await (this.prisma as any).organization.findUnique({
      where: { id: organizationId },
      select: { monthlySpendCapEtb: true, spendGuardAutoPause: true },
    });
    const monthlyCapEtb: number | null =
      org?.monthlySpendCapEtb === undefined || org?.monthlySpendCapEtb === null
        ? null
        : Number(org.monthlySpendCapEtb);
    const autoPause = org?.spendGuardAutoPause !== false;

    const rows =
      typeof this.prisma.paymentTransaction?.findMany === 'function'
        ? await this.prisma.paymentTransaction.findMany({
            where: { organizationId, status: 'SUCCESS' },
          })
        : [];
    const paidEtb = (rows || [])
      .filter((tx: any) => {
        if (tx.status !== 'SUCCESS') return false;
        if (tx.organizationId !== organizationId) return false;
        const settled = new Date(tx.verifiedAt || tx.createdAt || 0);
        return settled >= periodStart && settled < periodEnd;
      })
      .reduce((sum: number, tx: any) => sum + (Number(tx.amountEtb) || 0), 0);

    // Commitment: reserve the current paid plan's price when its renewal
    // falls due before this period ends (including already-overdue PAST_DUE
    // inside grace). A renewal payment made this period supersedes the
    // reservation because it extends currentPeriodEnd by 30 days.
    let committedEtb = 0;
    if (typeof this.prisma.subscription?.findUnique === 'function') {
      const sub: any = await this.prisma.subscription.findUnique({
        where: { organizationId },
        include: { plan: true },
      });
      const price = Number(sub?.plan?.priceEtb || 0);
      if (sub && sub.planId !== 'free' && price > 0) {
        const graceMs = this.getGracePeriodDays() * 24 * 60 * 60 * 1000;
        const end = sub.currentPeriodEnd
          ? new Date(sub.currentPeriodEnd)
          : null;
        const stillEntitled =
          sub.status === 'ACTIVE' ||
          (sub.status === 'PAST_DUE' &&
            end !== null &&
            end.getTime() + graceMs >= now.getTime());
        if (stillEntitled && (end === null || end < periodEnd)) {
          committedEtb = price;
        }
      }
    }

    const spentEtb = paidEtb + committedEtb;
    const status: SpendGuardStatus['status'] =
      monthlyCapEtb === null
        ? 'ok'
        : spentEtb >= monthlyCapEtb
          ? 'exceeded'
          : monthlyCapEtb > 0 && spentEtb >= monthlyCapEtb * 0.8
            ? 'warning'
            : 'ok';
    return {
      monthlyCapEtb,
      autoPause,
      spentEtb,
      paidEtb,
      committedEtb,
      remainingEtb:
        monthlyCapEtb === null ? null : Math.max(0, monthlyCapEtb - spentEtb),
      percentUsed:
        monthlyCapEtb === null || monthlyCapEtb === 0
          ? null
          : Math.round((spentEtb / monthlyCapEtb) * 1000) / 10,
      ...base,
      status,
    };
  }

  async updateSpendGuard(
    userId: string,
    dto: UpdateSpendGuardDto,
    organizationId?: string,
    callerRole?: string,
  ): Promise<SpendGuardStatus> {
    if (callerRole !== undefined && callerRole !== 'OWNER') {
      throw new ForbiddenException(
        'Only the workspace OWNER can change the Birr Spend Guard cap.',
      );
    }
    if (!organizationId) {
      throw new BadRequestException(
        'Birr Spend Guard requires an organization workspace.',
      );
    }
    if (!dto || !('monthlyCapEtb' in dto)) {
      throw new BadRequestException(
        'monthlyCapEtb is required (use null to remove the cap).',
      );
    }
    const cap = dto.monthlyCapEtb;
    if (
      cap !== null &&
      (!Number.isInteger(cap) || cap < 0 || cap > MAX_SPEND_CAP_ETB)
    ) {
      throw new BadRequestException(
        `monthlyCapEtb must be null or a whole ETB amount between 0 and ${MAX_SPEND_CAP_ETB}.`,
      );
    }
    if (dto.autoPause !== undefined && typeof dto.autoPause !== 'boolean') {
      throw new BadRequestException('autoPause must be a boolean.');
    }
    const current = await this.getSpendGuard(userId, organizationId);
    // Setting a cap below already-spent is allowed on purpose: it freezes
    // new paid resources immediately (status 'exceeded'). It never cancels
    // the current plan, deletes resources, or refunds settled payments.
    const autoPause =
      dto.autoPause !== undefined ? dto.autoPause : current.autoPause;
    await (this.prisma as any).organization.update({
      where: { id: organizationId },
      data: { monthlySpendCapEtb: cap, spendGuardAutoPause: autoPause },
    });
    void this.activity?.recordAudit({
      organizationId,
      actorUserId: userId,
      category: 'billing',
      action: 'SPEND_GUARD_UPDATED',
      title:
        cap === null
          ? 'Birr Spend Guard cap removed'
          : `Birr Spend Guard cap set to ${cap} ETB/month`,
      subtitle: `autoPause=${autoPause}, spent this period=${current.spentEtb} ETB.`,
    });
    void this.activity?.notifyWorkspace({
      organizationId,
      category: 'billing',
      title:
        cap === null
          ? 'Birr Spend Guard cap removed'
          : `Birr Spend Guard: ${cap} ETB/month hard cap`,
      subtitle:
        cap === null
          ? 'Monthly spend is no longer capped for this workspace.'
          : `Spent ${current.spentEtb} ETB this period. New paid resources ${autoPause ? 'pause' : 'are warned'} at the cap; no surprise bills.`,
    });
    return this.getSpendGuard(userId, organizationId);
  }

  private spendCapExceededError(guard: SpendGuardStatus, context: string) {
    return new ForbiddenException({
      code: SPEND_CAP_EXCEEDED,
      message: `Birr Spend Guard cap reached: ${guard.spentEtb} ETB spent/committed of ${guard.monthlyCapEtb} ETB this month. ${context} is paused until the OWNER raises the cap or the next month begins. Existing resources keep running and no further charges will be made.`,
      monthlyCapEtb: guard.monthlyCapEtb,
      spentEtb: guard.spentEtb,
      periodStart: guard.periodStart,
      periodEnd: guard.periodEnd,
    });
  }

  /**
   * Plan-included resources (databases, buckets, domains, projects) have no
   * marginal ETB price in Semay's flat-plan model, so they are gated on the
   * guard state: blocked only when status is 'exceeded' and autoPause is on.
   */
  async assertSpendGuardAllowsPaidResource(
    userId: string,
    organizationId?: string,
    context = 'New paid-resource creation',
  ): Promise<void> {
    if (!organizationId) return;
    const guard = await this.getSpendGuard(userId, organizationId);
    if (guard.status === 'exceeded' && guard.autoPause) {
      void this.activity?.recordAudit({
        organizationId,
        actorUserId: userId,
        category: 'billing',
        action: SPEND_CAP_EXCEEDED,
        title: `Spend Guard blocked ${context}`,
        subtitle: `${guard.spentEtb}/${guard.monthlyCapEtb} ETB this period.`,
      });
      throw this.spendCapExceededError(guard, context);
    }
  }

  /**
   * A paid checkout has a known price, so it is blocked whenever paying it
   * would push this period's cash spend past the cap (paidEtb + price > cap),
   * even before the guard status flips to 'exceeded'. The commitment
   * reservation is not double-counted: the payment supersedes it.
   */
  private async assertSpendGuardAllowsCheckout(
    userId: string,
    organizationId: string | undefined,
    priceEtb: number,
  ): Promise<void> {
    if (!organizationId || priceEtb <= 0) return;
    const guard = await this.getSpendGuard(userId, organizationId);
    if (
      guard.monthlyCapEtb !== null &&
      guard.autoPause &&
      guard.paidEtb + priceEtb > guard.monthlyCapEtb
    ) {
      void this.activity?.recordAudit({
        organizationId,
        actorUserId: userId,
        category: 'billing',
        action: SPEND_CAP_EXCEEDED,
        title: 'Spend Guard blocked paid checkout',
        subtitle: `Checkout ${priceEtb} ETB would exceed cap ${guard.monthlyCapEtb} ETB (paid ${guard.paidEtb} ETB this period).`,
      });
      throw this.spendCapExceededError(guard, 'Paid checkout');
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
    const targetPlanId = (dto.planId || dto.planTier || '')
      .trim()
      .toLowerCase();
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
      const current = await this.getOrCreateSubscription(userId, organizationId);
      const paidTimeLeft =
        current.planId !== 'free' &&
        current.currentPeriodEnd &&
        new Date(current.currentPeriodEnd).getTime() > Date.now();
      if (paidTimeLeft) {
        // Downgrading must not confiscate days already paid for: schedule it
        // for period end (same mechanism as cancel) and say so plainly.
        const updated = await this.prisma.subscription.update({
          where: { id: current.id },
          data: { cancelledAt: new Date() },
          include: { plan: true },
        });
        void this.activity?.recordAudit({
          organizationId: organizationId ?? null,
          actorUserId: userId,
          category: 'billing',
          action: 'PLAN_DOWNGRADE_SCHEDULED',
          title: `Downgrade from ${current.planId} to Free scheduled`,
          subtitle: `Paid quotas continue until ${new Date(current.currentPeriodEnd).toISOString()}; then Free quotas apply. Existing resources are not deleted.`,
        });
        return {
          upgraded: false,
          scheduledDowngrade: true,
          sandbox: false,
          planId: plan.id,
          currentPlanId: current.planId,
          effectiveAt: new Date(current.currentPeriodEnd).toISOString(),
          subscription: updated,
        };
      }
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

      void this.activity?.recordAudit({
        organizationId: organizationId ?? null,
        actorUserId: userId,
        category: 'billing',
        action: 'PLAN_CHANGED_TO_FREE',
        title: 'Switched to Free plan',
        subtitle: 'No paid period remained. Existing resources were not deleted; new creation uses Free quotas.',
      });
      return {
        upgraded: true,
        sandbox: false,
        planId: plan.id,
        subscription: sub,
      };
    }

    // Checkout spam/abuse guard: many abandoned PENDING checkouts in an hour
    // usually means a stuck retry loop or card-testing. DB-backed so it
    // holds across replicas.
    if (typeof this.prisma.paymentTransaction.count === 'function') {
      const recentAttempts = await this.prisma.paymentTransaction.count({
        where: {
          ...(organizationId ? { organizationId } : { userId }),
          createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) },
        },
      });
      if (recentAttempts >= 10) {
        throw new HttpException(
          'Too many checkout attempts in the last hour. Wait before retrying, or contact support if payments keep failing.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }

    // Admin-granted ETB credit applies first; Spend Guard checks only the
    // amount actually charged.
    let creditAppliedEtb = 0;
    if (organizationId) {
      const org = await (this.prisma.organization as any)?.findUnique?.({
        where: { id: organizationId }, select: { creditBalanceEtb: true },
      }).catch(() => null);
      creditAppliedEtb = Math.min(Math.max(0, Number((org as any)?.creditBalanceEtb || 0)), plan.priceEtb);
    }
    const dueEtb = plan.priceEtb - creditAppliedEtb;
    if (dueEtb === 0 && creditAppliedEtb > 0 && organizationId) {
      await this.prisma.organization.update({
        where: { id: organizationId },
        data: { creditBalanceEtb: { decrement: creditAppliedEtb } },
      });
      const txRef = `semay-credit-${crypto.randomBytes(8).toString('hex')}`;
      const tx = await this.prisma.paymentTransaction.create({
        data: { userId, organizationId, planId: plan.id, txRef, amountEtb: 0, creditAppliedEtb, currency: 'ETB', provider: 'ADMIN_CREDIT', status: 'PENDING' },
      });
      await this.markTransactionSucceeded(tx.id, null, null);
      return { upgraded: true, sandbox: false, provider: 'ADMIN_CREDIT', txRef, amountEtb: 0, creditAppliedEtb, currency: 'ETB', planId: plan.id };
    }
    const effectivePlan = { ...plan, priceEtb: dueEtb };

    // Birr Spend Guard: never start a paid checkout that would breach the cap.
    await this.assertSpendGuardAllowsCheckout(
      userId,
      organizationId,
      dueEtb,
    );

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
        effectivePlan,
        txRef,
        apiUrl,
        frontendUrl,
      );
      checkoutUrl = tbResult.checkoutUrl;
      isSandbox = tbResult.isSandbox;
    } else if (
      !this.isChapaLiveConfigured() &&
      !(this.isChapaTestConfigured() && this.sandboxPaymentsAllowed()) &&
      !this.sandboxPaymentsAllowed()
    ) {
      // Fail closed: no live key (a test key does not count) and sandbox is
      // disabled (production) => no checkout, no free upgrade path.
      throw new BadRequestException(
        'Chapa payments are not configured on this server. Choose another payment method or contact support.',
      );
    } else if (
      this.isChapaLiveConfigured() ||
      (this.isChapaTestConfigured() && this.sandboxPaymentsAllowed())
    ) {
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
              amount: effectivePlan.priceEtb * 100,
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
        isSandbox = !this.isChapaLiveConfigured();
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
        isSandbox = !this.isChapaLiveConfigured();
      }
    }

    const transaction = await this.prisma.paymentTransaction.create({
      data: {
        userId,
        ...(organizationId ? { organizationId } : {}),
        planId: plan.id,
        txRef,
        amountEtb: effectivePlan.priceEtb,
        creditAppliedEtb,
        currency: 'ETB',
        provider,
        status: 'PENDING',
        checkoutUrl,
      },
    });

    if (creditAppliedEtb > 0 && organizationId) {
      await this.prisma.organization.update({
        where: { id: organizationId },
        data: { creditBalanceEtb: { decrement: creditAppliedEtb } },
      }).catch(() => undefined);
    }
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
      process.env.CHAPA_WEBHOOK_SECRET ||
      (this.isChapaLiveConfigured() ? process.env.CHAPA_SECRET_KEY : undefined);
    if (configured && !this.isPlaceholderSecret(configured)) return configured;
    if (this.sandboxPaymentsAllowed()) return 'semay-chapa-sandbox-secret';
    throw new UnauthorizedException(
      'Payment webhook secret is not configured.',
    );
  }

  /**
   * Amount/currency/txRef verification against the server-side transaction
   * row (whose amount came from the Plan table, never the client). A signed
   * webhook for the wrong amount, wrong currency, or another provider must
   * never upgrade a workspace.
   */
  private assertWebhookAmountMatches(
    tx: { amountEtb: number; currency: string; provider: string },
    provider: 'CHAPA' | 'TELEBIRR',
    rawAmount: unknown,
    rawCurrency: unknown,
    opts: { amountRequired: boolean },
  ): void {
    if (tx.provider !== provider) {
      throw new UnauthorizedException(
        `Transaction was created for ${tx.provider}, not ${provider}.`,
      );
    }
    if (rawAmount === undefined || rawAmount === null || rawAmount === '') {
      if (opts.amountRequired) {
        throw new UnauthorizedException(
          'Payment webhook is missing the settled amount; refusing to upgrade.',
        );
      }
    } else {
      const amount = Number(rawAmount);
      if (!Number.isFinite(amount) || amount !== tx.amountEtb) {
        throw new UnauthorizedException(
          `Payment amount mismatch: expected ${tx.amountEtb} ETB, webhook reported ${String(rawAmount)}.`,
        );
      }
    }
    if (
      rawCurrency === undefined ||
      rawCurrency === null ||
      rawCurrency === ''
    ) {
      if (opts.amountRequired) {
        throw new UnauthorizedException(
          'Payment webhook is missing the settled currency; refusing to upgrade.',
        );
      }
    } else if (String(rawCurrency).toUpperCase() !== (tx.currency || 'ETB')) {
      throw new UnauthorizedException(
        `Payment currency mismatch: expected ${tx.currency || 'ETB'}, webhook reported ${String(rawCurrency)}.`,
      );
    }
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
  ): Promise<{
    ok: boolean;
    reference: string | null;
    amount: unknown;
    currency: unknown;
    txRef: unknown;
    raw: any;
  }> {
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
        // v2 checkout sends minor units (amountEtb * 100); accept either the
        // exact ETB amount or its minor-unit form, nothing else.
        amount: (() => {
          const a = Number(data?.data?.amount ?? data?.amount);
          return Number.isFinite(a) && a >= 100 && a % 100 === 0 ? a / 100 : a;
        })(),
        currency: data?.data?.currency ?? data?.currency,
        txRef:
          data?.data?.merchant_reference ??
          data?.merchant_reference ??
          data?.data?.tx_ref ??
          data?.tx_ref,
        raw: data,
      };
    }

    const ok =
      response.ok &&
      data?.status === 'success' &&
      data?.data?.status === 'success';
    return {
      ok,
      reference: data?.data?.reference || null,
      amount: data?.data?.amount,
      currency: data?.data?.currency,
      txRef: data?.data?.tx_ref,
      raw: data,
    };
  }

  async handleChapaWebhook(
    rawBody: string | Buffer | undefined,
    body: any,
    headers: Record<string, string | string[] | undefined>,
  ) {
    // Fail closed in production: without a LIVE Chapa key there is no real
    // money to verify against, so even a correctly HMAC-signed payload
    // (e.g. signed with a configured webhook secret + test key) must never
    // unlock a paid plan.
    if (process.env.NODE_ENV === 'production' && !this.isChapaLiveConfigured()) {
      throw new UnauthorizedException(
        'Chapa live payments are not configured on this server; webhook rejected.',
      );
    }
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
      const live = this.isChapaLiveConfigured();
      // Body amount/currency must match when present; in sandbox (no live
      // API to ask) they are required. Live mode additionally verifies
      // amount/currency/tx_ref against Chapa's own API response.
      this.assertWebhookAmountMatches(
        tx,
        'CHAPA',
        body?.amount,
        body?.currency,
        {
          amountRequired: !live,
        },
      );
      if (live) {
        const verified = await this.verifyChapaWithApi(
          txRef,
          process.env.CHAPA_SECRET_KEY!,
        );
        if (!verified.ok) {
          throw new UnauthorizedException(
            'Chapa transaction verification failed.',
          );
        }
        this.assertWebhookAmountMatches(
          tx,
          'CHAPA',
          verified.amount,
          verified.currency,
          { amountRequired: true },
        );
        if (verified.txRef && String(verified.txRef) !== txRef) {
          throw new UnauthorizedException(
            'Chapa verification returned a different tx_ref.',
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

    if (
      ['failed', 'failure', 'cancelled', 'canceled', 'declined'].includes(
        eventStatus,
      ) &&
      tx.status === 'PENDING'
    ) {
      await this.markTransactionFailed(
        tx,
        typeof payloadToVerify === 'string'
          ? payloadToVerify
          : payloadToVerify.toString('utf8'),
      );
      return { received: true, upgraded: false, txRef, status: 'FAILED' };
    }
    // Intermediate/unknown statuses (e.g. 'pending') must not kill a
    // transaction that may still settle.
    return { received: true, upgraded: false, txRef, status: tx.status };
  }

  private async markTransactionSucceeded(
    transactionId: string,
    chapaReference: string | null,
    rawWebhookPayload: string | null,
  ) {
    // Atomic claim: only the first delivery transitions the row to SUCCESS.
    // Duplicate/concurrent webhooks (or webhook + verify race) see count 0
    // and must not extend the period or double-count spend a second time.
    const claimData = {
      status: 'SUCCESS',
      chapaReference,
      rawWebhookPayload,
      verifiedAt: new Date(),
    };
    let tx: any;
    if (
      typeof (this.prisma.paymentTransaction as any).updateMany === 'function'
    ) {
      const claimed = await (this.prisma.paymentTransaction as any).updateMany({
        where: { id: transactionId, status: { not: 'SUCCESS' } },
        data: claimData,
      });
      tx = await this.prisma.paymentTransaction.findFirst({
        where: { id: transactionId } as any,
      });
      if (!tx) {
        throw new NotFoundException('Transaction not found.');
      }
      if (!claimed || claimed.count === 0) {
        return tx; // already processed by an earlier delivery
      }
    } else {
      const existing: any = await this.prisma.paymentTransaction.findFirst({
        where: { id: transactionId } as any,
      });
      if (existing?.status === 'SUCCESS') return existing;
      tx = await this.prisma.paymentTransaction.update({
        where: { id: transactionId },
        data: claimData,
      });
    }

    const now = new Date();
    let periodStart = now;
    let periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    // Early renewal of the same plan extends from the current period end
    // instead of silently discarding already-paid days. A plan change
    // starts a fresh 30-day period (no proration in the flat ETB model).
    try {
      const existingSub: any = tx.organizationId
        ? await this.prisma.subscription.findUnique({
            where: { organizationId: tx.organizationId },
          })
        : await this.prisma.subscription.findFirst({
            where: { userId: tx.userId, organizationId: null },
          });
      if (
        existingSub &&
        existingSub.planId === tx.planId &&
        existingSub.currentPeriodEnd &&
        new Date(existingSub.currentPeriodEnd).getTime() > now.getTime()
      ) {
        periodStart = existingSub.currentPeriodStart
          ? new Date(existingSub.currentPeriodStart)
          : now;
        periodEnd = new Date(
          new Date(existingSub.currentPeriodEnd).getTime() +
            30 * 24 * 60 * 60 * 1000,
        );
      }
    } catch {
      // Extension is best-effort; the fresh-period fallback above is safe.
    }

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
    // Receipt email: failure is logged in email_deliveries, never blocks upgrade.
    try {
      const payer = await this.prisma.user.findUnique({ where: { id: tx.userId }, select: { email: true } });
      if (payer?.email && this.email) {
        void this.email.sendReceiptEmail(payer.email, tx.planId, tx.amountEtb, tx.txRef).catch(() => undefined);
      }
    } catch { /* best effort */ }
    // Spend Guard 80% warning email, at most once per period per workspace
    // (dedupe against the email delivery log). Best effort only.
    try {
      if (tx.organizationId && this.email) {
        const guard = await this.getSpendGuard(tx.userId, tx.organizationId);
        if (
          guard.monthlyCapEtb &&
          guard.status !== 'ok' &&
          typeof (this.prisma as any).emailDelivery?.findFirst === 'function'
        ) {
          const already = await (this.prisma as any).emailDelivery
            .findFirst({
              where: {
                template: 'spend-guard',
                createdAt: { gte: new Date(guard.periodStart) },
              },
            })
            .catch(() => null);
          if (!already) {
            const payer = await this.prisma.user.findUnique({
              where: { id: tx.userId },
              select: { email: true },
            });
            if (payer?.email) {
              void this.email
                .sendSpendGuardWarningEmail(
                  payer.email,
                  guard.monthlyCapEtb,
                  guard.spentEtb,
                )
                .catch(() => undefined);
            }
          }
        }
      }
    } catch { /* best effort */ }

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
    if (process.env.NODE_ENV === 'production' && !this.isTelebirrLiveConfigured()) {
      throw new UnauthorizedException(
        'Telebirr live payments are not configured on this server; webhook rejected.',
      );
    }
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
      this.assertWebhookAmountMatches(
        tx,
        'TELEBIRR',
        body?.total_amount ?? body?.amount,
        body?.trans_currency ?? body?.currency,
        { amountRequired: true },
      );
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

    if (
      [
        'failed',
        'failure',
        'cancelled',
        'canceled',
        'declined',
        'closed',
      ].includes(tradeStatus) &&
      tx.status === 'PENDING'
    ) {
      await this.markTransactionFailed(
        tx,
        typeof payloadToVerify === 'string'
          ? payloadToVerify
          : payloadToVerify.toString('utf8'),
      );
      return {
        received: true,
        upgraded: false,
        provider: 'TELEBIRR',
        txRef,
        status: 'FAILED',
      };
    }
    return {
      received: true,
      upgraded: false,
      provider: 'TELEBIRR',
      txRef,
      status: tx.status,
    };
  }

  private async queryTelebirrOrder(txRef: string): Promise<{
    paid: boolean;
    amount: unknown;
    currency: unknown;
    merchOrderId: unknown;
  }> {
    if (!this.isTelebirrLiveConfigured())
      return {
        paid: false,
        amount: undefined,
        currency: undefined,
        merchOrderId: undefined,
      };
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
    return {
      paid:
        res.ok &&
        data?.result === 'SUCCESS' &&
        String(data?.biz_content?.order_status || '').toUpperCase() ===
          'PAY_SUCCESS',
      amount: data?.biz_content?.total_amount,
      currency: data?.biz_content?.trans_currency,
      merchOrderId: data?.biz_content?.merch_order_id,
    };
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

    if (this.isChapaLiveConfigured()) {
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
      const result = await this.queryTelebirrOrder(txRef);
      if (result.paid) {
        this.assertWebhookAmountMatches(
          tx,
          'TELEBIRR',
          result.amount,
          result.currency,
          { amountRequired: true },
        );
        if (result.merchOrderId && String(result.merchOrderId) !== txRef) {
          throw new UnauthorizedException(
            'Telebirr query returned a different merch_order_id.',
          );
        }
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
    if (
      chapaSecret &&
      (this.isChapaLiveConfigured() ||
        (this.isChapaTestConfigured() && this.sandboxPaymentsAllowed()))
    ) {
      const verified = await this.verifyChapaWithApi(txRef, chapaSecret);
      if (verified.ok) {
        this.assertWebhookAmountMatches(
          tx,
          'CHAPA',
          verified.amount,
          verified.currency,
          { amountRequired: true },
        );
        if (verified.txRef && String(verified.txRef) !== txRef) {
          throw new UnauthorizedException(
            'Chapa verification returned a different tx_ref.',
          );
        }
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


  /**
   * Atomically fail a PENDING transaction and restore any admin credit that
   * was reserved at checkout. The updateMany claim makes duplicate failure
   * webhooks restore credit at most once.
   */
  private async markTransactionFailed(tx: any, rawWebhookPayload: string) {
    const claim = await (this.prisma.paymentTransaction as any).updateMany({
      where: { id: tx.id, status: 'PENDING' },
      data: { status: 'FAILED', rawWebhookPayload },
    });
    if (claim?.count === 1) {
      const credit = Number(tx.creditAppliedEtb || 0);
      if (credit > 0 && tx.organizationId) {
        await (this.prisma.organization as any)?.update?.({
          where: { id: tx.organizationId },
          data: { creditBalanceEtb: { increment: credit } },
        })?.catch?.(() => undefined);
      }
      this.notifyPaymentFailed(tx);
    }
    return claim?.count === 1;
  }

  private notifyPaymentFailed(tx: any) {
    void this.activity?.recordAudit({
      organizationId: tx.organizationId ?? null,
      actorUserId: tx.userId,
      category: 'billing',
      action: 'PAYMENT_FAILED',
      title: `Payment failed for ${tx.planId} (${tx.provider})`,
      subtitle: `${tx.amountEtb} ETB, ref ${tx.txRef}. Plan unchanged; no charge settled.`,
    });
    void this.activity?.notifyUser({
      userId: tx.userId,
      organizationId: tx.organizationId ?? null,
      category: 'billing',
      title: 'Payment failed — plan unchanged',
      subtitle: `Your ${tx.provider} payment of ${tx.amountEtb} ETB for ${tx.planId} did not settle. Retry from Billing; if money left your account, contact support with ref ${tx.txRef}.`,
    });
  }

  /**
   * Cancel = stop renewing, not "lose the days you already paid for".
   * Paid quotas run to currentPeriodEnd, then reconcile moves the workspace
   * to Free (no grace, no deletion of existing resources). Cancelling during
   * PAST_DUE grace ends the grace immediately since nothing was paid for it.
   * No pro-rata refund is issued automatically — see requestRefund().
   */
  async cancelSubscription(userId: string, organizationId?: string) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    if (sub.planId === 'free' || sub.effectivePlanId === 'free') {
      throw new BadRequestException(
        'Workspace is already on the Free plan and has no active paid subscription to cancel.',
      );
    }
    if (sub.cancelledAt) {
      throw new BadRequestException(
        'This subscription is already set to cancel at period end. Resume it from Billing if you changed your mind.',
      );
    }
    const cancelledAt = new Date();
    const periodEnd = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null;
    const paidTimeLeft = Boolean(
      periodEnd && periodEnd.getTime() > cancelledAt.getTime() && sub.status === 'ACTIVE',
    );
    const updated = await this.prisma.subscription.update({
      where: { id: sub.id },
      data: paidTimeLeft
        ? { cancelledAt }
        : {
            status: 'CANCELLED',
            planId: 'free',
            provider: 'FREE',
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
      subtitle: paidTimeLeft
        ? `Paid quotas continue until ${periodEnd!.toISOString()}, then Free quotas. No pro-rata refund.`
        : 'Moved to Free quotas immediately (no paid period remained).',
    });
    const note = paidTimeLeft
      ? `Your ${sub.planId} quotas stay active until ${periodEnd!.toLocaleDateString()}. After that the workspace uses Free quotas; existing resources keep running and nothing is deleted.`
      : 'Workspace quotas have reverted to the Free plan. Existing resources keep running; nothing was deleted.';
    if (organizationId) {
      void this.activity?.notifyWorkspace({
        organizationId,
        category: 'billing',
        title: `Subscription cancelled (${sub.planId})`,
        subtitle: note,
      });
    } else {
      void this.activity?.notifyUser({
        userId,
        category: 'billing',
        title: `Subscription cancelled (${sub.planId})`,
        subtitle: note,
      });
    }
    return {
      cancelled: true,
      cancelAtPeriodEnd: paidTimeLeft,
      effectiveAt: paidTimeLeft ? periodEnd!.toISOString() : cancelledAt.toISOString(),
      cancelledAt: cancelledAt.toISOString(),
      previousPlanId: sub.planId,
      effectivePlanId: paidTimeLeft ? sub.planId : 'free',
      subscription: updated,
    };
  }

  /** Undo a cancel-at-period-end while paid time remains. */
  async resumeSubscription(userId: string, organizationId?: string) {
    const sub = await this.getOrCreateSubscription(userId, organizationId);
    if (!sub.cancelledAt || sub.planId === 'free') {
      throw new BadRequestException('There is no scheduled cancellation to undo.');
    }
    if (!sub.currentPeriodEnd || new Date(sub.currentPeriodEnd).getTime() <= Date.now()) {
      throw new BadRequestException(
        'The paid period has already ended. Renew from Billing to restore paid quotas.',
      );
    }
    const updated = await this.prisma.subscription.update({
      where: { id: sub.id },
      data: { cancelledAt: null, status: 'ACTIVE' },
      include: { plan: true },
    });
    void this.activity?.recordAudit({
      organizationId: sub.organizationId ?? organizationId ?? null,
      actorUserId: userId,
      category: 'billing',
      action: 'SUBSCRIPTION_RESUMED',
      title: `Resumed ${sub.planId} subscription`,
      subtitle: 'Scheduled cancellation undone; renewal reminder applies at period end.',
    });
    return { resumed: true, planId: sub.planId, subscription: updated };
  }

  /**
   * Honest plan-change preview: what the target quotas are, where current
   * usage already exceeds them (existing resources keep running, new
   * creation is blocked), when it takes effect, and the no-proration rule.
   */
  async previewPlanChange(userId: string, targetPlanId: string, organizationId?: string) {
    const plan = await this.prisma.plan.findUnique({
      where: { id: (targetPlanId || '').trim().toLowerCase() },
    });
    if (!plan) throw new NotFoundException(`Plan '${targetPlanId}' not found.`);
    const summary = await this.getSubscriptionSummary(userId, organizationId, 'OWNER');
    const usage = summary.usage;
    const over: string[] = [];
    if (plan.maxProjects >= 0 && usage.projectsCount > plan.maxProjects)
      over.push(`${usage.projectsCount} services vs ${plan.maxProjects} allowed`);
    if (plan.maxDatabases >= 0 && usage.databasesCount > plan.maxDatabases)
      over.push(`${usage.databasesCount} databases vs ${plan.maxDatabases} allowed`);
    if (plan.maxStorageMb >= 0 && usage.allocatedStorageMb > plan.maxStorageMb)
      over.push(`${usage.allocatedStorageMb} MB allocated storage vs ${plan.maxStorageMb} MB allowed`);
    const current = summary.subscription;
    const isDowngrade = plan.priceEtb < summary.plan.priceEtb;
    const isRenewal = plan.id === current.planId && plan.priceEtb > 0;
    return {
      currentPlanId: current.planId,
      targetPlan: plan,
      usage,
      overTargetLimits: over,
      isDowngrade,
      isRenewal,
      takesEffect:
        plan.priceEtb === 0 && current.currentPeriodEnd && new Date(current.currentPeriodEnd).getTime() > Date.now()
          ? `At period end (${new Date(current.currentPeriodEnd).toISOString()}) — paid days are not confiscated`
          : plan.priceEtb > 0
            ? 'Immediately when payment is verified (30-day period; renewing the same plan extends from the current period end)'
            : 'Immediately',
      warnings: [
        ...(over.length
          ? [`Current usage exceeds ${plan.name} quotas (${over.join('; ')}). Existing resources keep running and data is retained, but creating new resources stays blocked until usage is under the limit or you upgrade.`]
          : []),
        ...(isDowngrade && plan.priceEtb > 0
          ? ['No pro-rata credit: the full target-plan price starts a fresh 30-day period and unused days on the current plan are not refunded.']
          : []),
        ...(plan.priceEtb === 0 && current.planId !== 'free'
          ? ['No pro-rata refund for the current paid period.']
          : []),
      ],
    };
  }

  /** Full payment-history CSV (OWNER route), spreadsheet-formula safe. */
  async exportPaymentsCsv(userId: string, organizationId?: string): Promise<string> {
    const rows = await this.prisma.paymentTransaction.findMany({
      where: organizationId ? { organizationId } : { userId },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    });
    const esc = (v: unknown) => {
      let text = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
      return `"${text.replace(/"/g, '""')}"`;
    };
    const lines = [
      ['tx_ref', 'invoice_number', 'provider', 'plan', 'amount_etb', 'currency', 'status', 'created_at', 'verified_at'].join(','),
      ...rows.map((tx: any) =>
        [
          tx.txRef,
          tx.status === 'SUCCESS' ? this.formatInvoiceNumber(tx) : '',
          tx.provider,
          tx.planId,
          tx.amountEtb,
          tx.currency,
          tx.status,
          new Date(tx.createdAt).toISOString(),
          tx.verifiedAt ? new Date(tx.verifiedAt).toISOString() : '',
        ]
          .map(esc)
          .join(','),
      ),
    ];
    return lines.join('\n');
  }

  /**
   * Refunds are NOT automated: Chapa/Telebirr refund APIs are unproven on
   * this server, so promising one would be theatre. This files a tracked
   * support ticket with the transaction facts for a human to settle, and
   * says exactly that. OWNER-only at the controller.
   */
  async requestRefund(
    userId: string,
    organizationId: string | undefined,
    txRef: string,
    reason?: string,
  ) {
    const tx = await this.prisma.paymentTransaction.findFirst({
      where: organizationId
        ? { txRef, OR: [{ organizationId }, { userId, organizationId: null }] }
        : { txRef, userId },
    });
    if (!tx) throw new NotFoundException(`Transaction '${txRef}' not found.`);
    if (tx.status !== 'SUCCESS') {
      throw new BadRequestException(
        `Only settled payments can be refunded (this one is ${tx.status}). If money left your account for a failed payment, open a support ticket with the ref.`,
      );
    }
    const cleanReason = (reason || '').trim().slice(0, 1000);
    if (cleanReason.length < 10) {
      throw new BadRequestException('Tell us why you need a refund (at least 10 characters).');
    }
    const subject = `Refund request: ${tx.txRef}`;
    const existing = await (this.prisma as any).supportTicket?.findFirst?.({
      where: { userId, subject, status: { in: ['OPEN', 'IN_PROGRESS'] } },
      select: { id: true },
    });
    if (existing) {
      return {
        requested: true,
        alreadyOpen: true,
        ticketId: existing.id,
        message: 'A refund request for this payment is already open — track it in Help Desk.',
      };
    }
    const ticket = await (this.prisma as any).supportTicket.create({
      data: {
        organizationId: organizationId ?? tx.organizationId ?? null,
        userId,
        subject,
        description: `Refund requested for ${tx.amountEtb} ${tx.currency} via ${tx.provider} (plan ${tx.planId}, ref ${tx.txRef}, settled ${tx.verifiedAt ? new Date(tx.verifiedAt).toISOString() : 'unknown'}).\n\nReason: ${cleanReason}\n\nSemay note: refunds are settled manually by support after verifying the gateway record; this ticket is the tracking record.`,
        priority: 'HIGH',
      },
    });
    void this.activity?.recordAudit({
      organizationId: organizationId ?? tx.organizationId ?? null,
      actorUserId: userId,
      category: 'billing',
      action: 'REFUND_REQUESTED',
      title: `Refund requested for ${tx.txRef}`,
      subtitle: `${tx.amountEtb} ETB via ${tx.provider}. Manual settlement via support ticket ${ticket.id}.`,
    });
    return {
      requested: true,
      alreadyOpen: false,
      ticketId: ticket.id,
      message:
        'Refund request filed as a support ticket. Refunds are verified and settled manually by support — no money has moved yet. Track it in Help Desk.',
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
        filename: `semay-invoice-${String(tx.txRef).replace(/[^a-zA-Z0-9_-]/g, '_')}.html`,
        invoiceNumber,
      };
    }

    return {
      buffer: buildInvoicePdfBuffer(data),
      contentType: 'application/pdf',
      filename: `semay-invoice-${String(tx.txRef).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
      invoiceNumber,
    };
  }
}
