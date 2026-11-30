import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { BillingService } from './billing.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';

@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('plans')
  getPlans() {
    return this.billingService.getPlans();
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  @Get('subscription')
  getSubscription(@Req() req: any) {
    return this.billingService.getSubscriptionSummary(req.user.id);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('checkout')
  checkout(@Req() req: any, @Body() dto: CreateCheckoutDto) {
    return this.billingService.initiateCheckout(req.user.id, dto);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('sandbox/complete/:txRef')
  completeSandbox(@Req() req: any, @Param('txRef') txRef: string) {
    return this.billingService.simulateSandboxPayment(req.user.id, txRef);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  @Get('verify/:txRef')
  verify(@Req() req: any, @Param('txRef') txRef: string) {
    return this.billingService.verifyTransaction(req.user.id, txRef);
  }

  @Post('webhook/chapa')
  @HttpCode(200)
  chapaWebhookAlias(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: any,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.billingService.handleChapaWebhook(req.rawBody, body, headers);
  }

  @Post('webhooks/chapa')
  @HttpCode(200)
  chapaWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: any,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.billingService.handleChapaWebhook(req.rawBody, body, headers);
  }
}
