import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../common/prisma/prisma.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';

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
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    try {
      await this.seedDefaultPlans();
    } catch (err: any) {
      this.logger.warn(`Failed to seed default plans: ${err.message}`);
    }
  }

  async seedDefaultPlans() {
    for (const plan of DEFAULT_PLANS) {
      await this.prisma.plan.upsert({
        where: { id: plan.id },
        update: {
          name: plan.name,
          priceEtb: plan.priceEtb,
          maxProjects: plan.maxProjects,
          maxMemoryMb: plan.maxMemoryMb,
          maxCpu: plan.maxCpu,
          maxStorageMb: plan.maxStorageMb,
          maxDatabases: plan.maxDatabases,
          description: plan.description,
        },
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

  async getOrCreateSubscription(userId: string) {
    let sub = await this.prisma.subscription.findUnique({
      where: { userId },
      include: { plan: true },
    });

    if (!sub) {
      await this.seedDefaultPlans();
      sub = await this.prisma.subscription.create({
        data: {
          userId,
          planId: 'free',
          status: 'ACTIVE',
          provider: 'FREE',
        },
        include: { plan: true },
      });
    }

    // If a paid subscription has expired, fall back to free plan limits
    if (
      sub.planId !== 'free' &&
      (sub.status !== 'ACTIVE' ||
        (sub.currentPeriodEnd && sub.currentPeriodEnd.getTime() < Date.now()))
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

  async getSubscriptionSummary(userId: string) {
    const sub = await this.getOrCreateSubscription(userId);
    const [projectsCount, databasesCount, buckets, payments] =
      await Promise.all([
        this.prisma.project.count({ where: { ownerId: userId } }),
        this.prisma.databaseInstance.count({ where: { ownerId: userId } }),
        this.prisma.storageBucket.findMany({
          where: { ownerId: userId },
          select: { sizeMb: true, usedMb: true },
        }),
        this.prisma.paymentTransaction.findMany({
          where: { userId },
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
      },
      plan: sub.plan,
      usage: {
        projectsCount,
        databasesCount,
        allocatedStorageMb,
        usedStorageMb: Number(usedStorageMb.toFixed(2)),
      },
      payments,
    };
  }

  async assertCanCreateProject(
    userId: string,
    requestedMemoryMb?: number,
    requestedCpu?: number,
  ) {
    const sub = await this.getOrCreateSubscription(userId);
    const plan = sub.plan;

    const currentProjects = await this.prisma.project.count({
      where: { ownerId: userId },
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
  ) {
    const sub = await this.getOrCreateSubscription(userId);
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

  async assertCanCreateDatabase(userId: string) {
    const sub = await this.getOrCreateSubscription(userId);
    const plan = sub.plan;

    const currentDbs = await this.prisma.databaseInstance.count({
      where: { ownerId: userId },
    });

    if (plan.maxDatabases >= 0 && currentDbs >= plan.maxDatabases) {
      throw new ForbiddenException(
        `Database limit reached for your ${plan.name} plan (${currentDbs}/${plan.maxDatabases}). Upgrade your plan to provision managed databases.`,
      );
    }
  }

  async assertCanAllocateStorage(userId: string, additionalMb: number) {
    const sub = await this.getOrCreateSubscription(userId);
    const plan = sub.plan;

    const buckets = await this.prisma.storageBucket.findMany({
      where: { ownerId: userId },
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

  async assertCanUploadFile(userId: string, fileSizeMb: number) {
    const sub = await this.getOrCreateSubscription(userId);
    const plan = sub.plan;

    const buckets = await this.prisma.storageBucket.findMany({
      where: { ownerId: userId },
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

  async initiateCheckout(userId: string, dto: CreateCheckoutDto) {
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
      const sub = await this.prisma.subscription.upsert({
        where: { userId },
        update: {
          planId: plan.id,
          status: 'ACTIVE',
          provider: 'FREE',
          currentPeriodStart: new Date(),
          currentPeriodEnd: null,
        },
        create: {
          userId,
          planId: plan.id,
          status: 'ACTIVE',
          provider: 'FREE',
        },
        include: { plan: true },
      });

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
    const chapaSecret = process.env.CHAPA_SECRET_KEY;

    let checkoutUrl = `${frontendUrl}/billing?sandbox_tx=${txRef}&plan=${plan.id}`;
    let isSandbox = true;

    if (chapaSecret && chapaSecret !== 'sandbox-mock') {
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
      isSandbox = chapaSecret.startsWith('CHASECK_TEST');
    }

    const transaction = await this.prisma.paymentTransaction.create({
      data: {
        userId,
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
      txRef: transaction.txRef,
      amountEtb: transaction.amountEtb,
      currency: transaction.currency,
      checkoutUrl,
      planId: plan.id,
    };
  }

  getWebhookSecret(): string {
    return (
      process.env.CHAPA_WEBHOOK_SECRET ||
      process.env.CHAPA_SECRET_KEY ||
      'semay-chapa-sandbox-secret'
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

    const txRef: string | undefined = body?.tx_ref || body?.trx_ref;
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
    if (eventStatus === 'success') {
      const chapaSecret = process.env.CHAPA_SECRET_KEY;
      if (chapaSecret && chapaSecret !== 'sandbox-mock') {
        const verifyRes = await fetch(
          `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(txRef)}`,
          { headers: { Authorization: `Bearer ${chapaSecret}` } },
        );
        const verifyData: any = await verifyRes.json().catch(() => ({}));
        if (
          !verifyRes.ok ||
          verifyData?.status !== 'success' ||
          verifyData?.data?.status !== 'success'
        ) {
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

    await this.prisma.subscription.upsert({
      where: { userId: tx.userId },
      update: {
        planId: tx.planId,
        status: 'ACTIVE',
        provider: tx.provider,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      },
      create: {
        userId: tx.userId,
        planId: tx.planId,
        status: 'ACTIVE',
        provider: tx.provider,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
      },
    });

    return tx;
  }

  async simulateSandboxPayment(userId: string, txRef: string) {
    const tx = await this.prisma.paymentTransaction.findFirst({
      where: { txRef, userId },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    const chapaSecret = process.env.CHAPA_SECRET_KEY;
    if (
      chapaSecret &&
      !chapaSecret.startsWith('CHASECK_TEST') &&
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

  async verifyTransaction(userId: string, txRef: string) {
    const tx = await this.prisma.paymentTransaction.findFirst({
      where: { txRef, userId },
    });
    if (!tx) {
      throw new NotFoundException(`Transaction '${txRef}' not found.`);
    }

    if (tx.status === 'SUCCESS') {
      return { verified: true, status: 'SUCCESS', planId: tx.planId };
    }

    const chapaSecret = process.env.CHAPA_SECRET_KEY;
    if (chapaSecret && chapaSecret !== 'sandbox-mock') {
      const response = await fetch(
        `https://api.chapa.co/v1/transaction/verify/${encodeURIComponent(txRef)}`,
        {
          headers: { Authorization: `Bearer ${chapaSecret}` },
        },
      );
      const data: any = await response.json().catch(() => ({}));
      if (
        response.ok &&
        data?.status === 'success' &&
        data?.data?.status === 'success'
      ) {
        await this.markTransactionSucceeded(
          tx.id,
          data.data.reference || null,
          JSON.stringify(data),
        );
        return { verified: true, status: 'SUCCESS', planId: tx.planId };
      }
    }

    return { verified: false, status: tx.status, planId: tx.planId };
  }
}
