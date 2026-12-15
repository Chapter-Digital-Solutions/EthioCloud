import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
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
  @RequireRole('OWNER')
  @Post('cancel')
  cancel(@Req() req: any) {
    return this.billingService.cancelSubscription(
      req.user.id,
      req.organizationId,
    );
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  @Get('invoices')
  listInvoices(@Req() req: any) {
    return this.billingService.listInvoices(req.user.id, req.organizationId);
  }

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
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

  @UseGuards(JwtAuthGuard, OrgRoleGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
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
