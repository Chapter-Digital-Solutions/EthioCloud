import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { BillingService } from './billing.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { UpdateSpendGuardDto } from './dto/update-spend-guard.dto';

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
    return this.billingService.getSubscriptionSummary(
      req.user.id,
      req.organizationId,
      req.orgRole,
    );
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('checkout')
  checkout(@Req() req: any, @Body() dto: CreateCheckoutDto) {
    return this.billingService.initiateCheckout(
      req.user.id,
      dto,
      req.organizationId,
    );
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  @Get('spend-guard')
  getSpendGuard(@Req() req: any) {
    return this.billingService.getSpendGuard(req.user.id, req.organizationId);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Put('spend-guard')
  updateSpendGuard(@Req() req: any, @Body() dto: UpdateSpendGuardDto) {
    return this.billingService.updateSpendGuard(
      req.user.id,
      dto,
      req.organizationId,
      req.orgRole,
    );
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('cancel')
  cancel(@Req() req: any) {
    return this.billingService.cancelSubscription(
      req.user.id,
      req.organizationId,
    );
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('resume')
  resume(@Req() req: any) {
    return this.billingService.resumeSubscription(req.user.id, req.organizationId);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Get('plan-change-preview/:planId')
  previewPlanChange(@Req() req: any, @Param('planId') planId: string) {
    return this.billingService.previewPlanChange(req.user.id, planId, req.organizationId);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('refund-request')
  refundRequest(@Req() req: any, @Body() body: { txRef?: string; reason?: string }) {
    return this.billingService.requestRefund(
      req.user.id,
      req.organizationId,
      (body?.txRef || '').trim(),
      body?.reason,
    );
  }

  // Declared before invoices/:id so "export.csv" is never read as an id.
  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Get('invoices/export.csv')
  async exportInvoicesCsv(@Req() req: any, @Res() res: Response) {
    const csv = await this.billingService.exportPaymentsCsv(req.user.id, req.organizationId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="semay-payment-history.csv"');
    res.send(csv);
  }

  // Invoices carry payer identity: OWNER-only, unlike plan/usage summary.
  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Get('invoices')
  listInvoices(@Req() req: any) {
    return this.billingService.listInvoices(req.user.id, req.organizationId);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Get('invoices/:id/download')
  async downloadInvoice(
    @Req() req: any,
    @Res() res: Response,
    @Param('id') id: string,
    @Query('format') format?: string,
  ) {
    const out = await this.billingService.getInvoiceDownload(
      req.user.id,
      id,
      req.organizationId,
      format === 'html' ? 'html' : 'pdf',
    );
    res.setHeader('Content-Type', out.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${out.filename}"`,
    );
    res.send(out.buffer);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Post('sandbox/complete/:txRef')
  completeSandbox(
    @Req() req: any,
    @Param('txRef') txRef: string,
    @Body() body?: { telebirrPhone?: string },
  ) {
    return this.billingService.simulateSandboxPayment(
      req.user.id,
      txRef,
      req.organizationId,
      body?.telebirrPhone,
    );
  }

  // Verify can settle a payment and upgrade the workspace: OWNER-only.
  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER')
  @Get('verify/:txRef')
  verify(@Req() req: any, @Param('txRef') txRef: string) {
    return this.billingService.verifyTransaction(
      req.user.id,
      txRef,
      req.organizationId,
    );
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

  @Post('webhook/telebirr')
  @HttpCode(200)
  telebirrWebhookAlias(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: any,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.billingService.handleTelebirrWebhook(
      req.rawBody,
      body,
      headers,
    );
  }

  @Post('webhooks/telebirr')
  @HttpCode(200)
  telebirrWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: any,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.billingService.handleTelebirrWebhook(
      req.rawBody,
      body,
      headers,
    );
  }
}
