import { Injectable, Logger, Optional } from '@nestjs/common';
import { Resend } from 'resend';
import * as nodemailer from 'nodemailer';
import { promises as dnsPromises } from 'dns';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private resend: Resend | null = null;
  private transporter: nodemailer.Transporter | null = null;
  private smtpHost: string | null = null;
  private smtpPort = 465;
  private smtpSecure = true;

  constructor(@Optional() private readonly prisma?: PrismaService) {
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    if (smtpUser && smtpPass) {
      const host = process.env.SMTP_HOST || 'smtp.gmail.com';
      const port = Number(process.env.SMTP_PORT || 465);
      const secure = process.env.SMTP_SECURE === 'true' || port === 465;
      this.smtpHost = host;
      this.smtpPort = port;
      this.smtpSecure = secure;
      this.transporter = this.createSmtpTransporter(host, smtpUser, smtpPass);
      this.logger.log(
        `EmailService configured with SMTP (${host}:${port} as ${smtpUser})`,
      );
    } else if (process.env.RESEND_API_KEY) {
      this.resend = new Resend(process.env.RESEND_API_KEY);
    } else {
      this.logger.warn(
        'Neither SMTP nor RESEND_API_KEY is set. EmailService will run in MOCK mode.',
      );
    }
  }

  private createSmtpTransporter(
    host: string,
    user: string,
    pass: string,
    tlsServername?: string,
  ) {
    return nodemailer.createTransport({
      host,
      port: this.smtpPort,
      secure: this.smtpSecure,
      auth: { user, pass },
      tls: {
        rejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== 'false',
        ...(tlsServername ? { servername: tlsServername } : {}),
      },
    });
  }

  /**
   * When the local DNS server fails, ask a public DNS server for the IP of
   * the SMTP host. This keeps email working on networks with a broken router DNS.
   */
  private async resolveSmtpAddress(): Promise<string | null> {
    if (!this.smtpHost) return null;
    try {
      const addr = await dnsPromises.lookup(this.smtpHost);
      return addr.address;
    } catch {}
    try {
      const resolver = new dnsPromises.Resolver();
      resolver.setServers(['8.8.8.8', '1.1.1.1']);
      const addresses = await resolver.resolve4(this.smtpHost);
      return addresses[0] || null;
    } catch {
      return null;
    }
  }

  private async sendViaSmtp(
    transporter: nodemailer.Transporter,
    message: { from: string; to: string; subject: string; html: string },
  ) {
    try {
      await transporter.sendMail(message);
    } catch (err: any) {
      const code = String(err?.code || '');
      const dnsFailed = /ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EDNS/i.test(code);
      const smtpUser = process.env.SMTP_USER;
      const smtpPass = process.env.SMTP_PASS;
      if (!dnsFailed || !this.smtpHost || !smtpUser || !smtpPass) throw err;
      const address = await this.resolveSmtpAddress();
      if (!address || address === this.smtpHost) throw err;
      const fallback = this.createSmtpTransporter(
        address,
        smtpUser,
        smtpPass,
        this.smtpHost,
      );
      await fallback.sendMail(message);
    }
  }

  private async logDelivery(to: string, template: string, subject: string, provider: string, status: string, error?: string, attempts = 1) {
    try {
      await (this.prisma as any)?.emailDelivery?.create?.({
        data: { to, template, subject: subject.slice(0, 255), provider, status, error: error?.slice(0, 1000) || null, attempts },
      });
    } catch { /* delivery logging must never break sending */ }
  }

  private providerName() {
    return this.transporter ? 'smtp' : this.resend ? 'resend' : 'dev-log';
  }

  private async sendEmail(
    rawTo: string,
    rawSubject: string,
    html: string,
    mockNote: string,
    template = 'generic',
  ) {
    try {
      await this.sendEmailOnce(rawTo, rawSubject, html, mockNote);
      await this.logDelivery(rawTo.trim(), template, rawSubject, this.providerName(),
        this.providerName() === 'dev-log' ? 'DEV_LOGGED' : 'SENT');
    } catch (err: any) {
      // Retry once, then log the failure where admins can see it.
      try {
        await this.sendEmailOnce(rawTo, rawSubject, html, mockNote);
        await this.logDelivery(rawTo.trim(), template, rawSubject, this.providerName(), 'SENT', undefined, 2);
      } catch (err2: any) {
        await this.logDelivery(rawTo.trim(), template, rawSubject, this.providerName(), 'FAILED', String(err2?.message || err2), 2);
        throw err2;
      }
    }
  }

  private async sendEmailOnce(
    rawTo: string,
    rawSubject: string,
    html: string,
    mockNote: string,
  ) {
    const to = rawTo.replace(/[\r\n]+/g, '').trim();
    const subject = rawSubject.replace(/[\r\n]+/g, ' ').slice(0, 200);
    if (this.transporter) {
      const fromEmail = process.env.EMAIL_FROM || process.env.SMTP_USER;
      const from = fromEmail?.includes('<')
        ? fromEmail
        : `"Semay" <${fromEmail}>`;
      await this.sendViaSmtp(this.transporter, { from, to, subject, html });
      this.logger.log(`Email sent to ${to} via SMTP (${subject})`);
      return;
    }

    if (this.resend) {
      const { error } = await this.resend.emails.send({
        from: process.env.EMAIL_FROM || 'onboarding@resend.dev',
        to,
        subject,
        html,
      });
      if (error) {
        this.logger.error(`Resend rejected email to ${to}: ${error.message}`);
        throw new Error(error.message);
      }
      this.logger.log(`Email sent to ${to} via Resend (${subject})`);
      return;
    }

    if (process.env.NODE_ENV === 'production') {
      // Fail closed: silently "sending" verification/reset/invite mail that
      // never arrives strands users and logs live OTPs/tokens. Surface the
      // misconfiguration as an honest error instead.
      this.logger.error(
        'Email delivery attempted in production with no SMTP or RESEND_API_KEY configured.',
      );
      throw new Error(
        'Email delivery is not configured on this server. Contact the platform administrator.',
      );
    }
    this.logger.log(
      `[MOCK EMAIL] To: ${to} | Subject: ${subject} | ${mockNote}`,
    );
  }

  async sendPipelineDeliveryEmail(
    email: string,
    pipelineName: string,
    subject?: string,
    body?: string,
    runId?: string,
  ) {
    const finalSubject =
      subject && subject.trim()
        ? subject.trim()
        : `Semay pipeline finished: ${pipelineName}`;
    const finalBody =
      body && body.trim()
        ? body.trim()
        : `Your durable pipeline ${pipelineName} finished all steps.`;
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #10B981; margin-top: 0;">Pipeline delivered</h2>
        <p>${this.escapeHtml(finalBody)}</p>
        <p style="font-size: 12px; color: #64748b;">Run: ${this.escapeHtml(pipelineName)}${runId ? ` (${this.escapeHtml(runId)})` : ''}. Sent at ${new Date().toISOString()} by Semay Durable Pipelines.</p>
      </div>
    `;
    await this.sendEmail(email, finalSubject, html, finalBody, 'pipeline');
  }

  async sendVerificationEmail(email: string, otp: string) {
    const verificationUrl = `${this.frontendBaseUrl()}/verify-email?token=${otp}&email=${encodeURIComponent(email)}`;
    const subject = 'Your Semay Verification Code';
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #7c3aed; margin-top: 0;">Verify your account</h2>
        <p>Thank you for signing up. Enter this 6-digit verification code to activate your account:</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; text-align: center; margin: 20px 0;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0f172a; font-family: monospace;">${otp}</span>
        </div>
        <p style="font-size: 14px; color: #475569;">This code expires in <strong>15 minutes</strong>. You can also verify automatically by clicking <a href="${verificationUrl}">${verificationUrl}</a>.</p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
        <p style="font-size: 12px; color: #64748b;">If you did not request this email, you can safely ignore it.</p>
      </div>
    `;
    await this.sendEmail(email, subject, html, `Verification OTP: ${otp}`, 'otp');
  }

  async sendPasswordResetEmail(email: string, otp: string) {
    const resetUrl = `${this.frontendBaseUrl()}/reset-password?token=${otp}&email=${encodeURIComponent(email)}`;
    const subject = 'Your Semay Password Reset Code';
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #7c3aed; margin-top: 0;">Reset Your Password</h2>
        <p>We received a request to reset your password. Enter this 6-digit OTP code to set a new password:</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 18px; text-align: center; margin: 20px 0;">
          <span style="font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #0f172a; font-family: monospace;">${otp}</span>
        </div>
        <p style="color: #64748b; font-size: 14px;">This code expires in <strong>15 minutes</strong>. You can also reset by opening <a href="${resetUrl}">${resetUrl}</a>. If you did not request this, ignore this email.</p>
      </div>
    `;
    await this.sendEmail(email, subject, html, `Password Reset OTP: ${otp}`, 'password-reset');
  }

  private frontendBaseUrl(): string {
    const first = (process.env.FRONTEND_URL || 'http://localhost:3000')
      .split(',')[0]
      .trim()
      .replace(/\/+$/, '');
    try {
      const parsed = new URL(first);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin + parsed.pathname.replace(/\/+$/, '');
      }
    } catch {
      // fall through
    }
    return 'http://localhost:3000';
  }

  async sendOrganizationInviteEmail(
    email: string,
    orgName: string,
    role: string,
    token: string,
  ) {
    const acceptUrl = `${this.frontendBaseUrl()}/invite/accept?token=${encodeURIComponent(token)}`;
    const subject = `You are invited to join ${orgName.replace(/[\r\n]+/g, ' ').slice(0, 120)} on Semay`;
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #10B981; margin-top: 0;">Workspace Invitation</h2>
        <p>You have been invited to join <strong>${this.escapeHtml(orgName)}</strong> on Semay as a <strong>${this.escapeHtml(role)}</strong>.</p>
        <p>Accept the invitation in your Settings page or use token:</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; text-align: center; margin: 16px 0;">
          <code style="font-size: 14px; color: #0f172a;">${this.escapeHtml(token)}</code>
        </div>
        <p><a href="${acceptUrl}">${acceptUrl}</a></p>
      </div>
    `;
    await this.sendEmail(email, subject, html, `Org Invite Token: ${token}`, 'invite');
  }

  private escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async sendContactInquiry(payload: {
    name: string;
    email: string;
    subject: string;
    message: string;
  }) {
    const configuredSupport = await this.prisma?.systemSetting
      ?.findUnique?.({ where: { key: 'supportEmail' } })
      ?.catch(() => null);
    const dynamicSupportEmail =
      typeof configuredSupport?.value === 'string' &&
      configuredSupport.value.trim().includes('@')
        ? configuredSupport.value.trim()
        : null;
    const supportEmail =
      dynamicSupportEmail ||
      process.env.SUPPORT_EMAIL ||
      process.env.EMAIL_FROM ||
      process.env.SMTP_USER ||
      'atoradepuda694@gmail.com';
    const subject = `[Semay Contact] ${payload.subject.trim()}`;
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;">
        <h2 style="color: #0EA5E9; margin-top: 0;">New Contact Inquiry</h2>
        <p><strong>From:</strong> ${this.escapeHtml(payload.name)} (${this.escapeHtml(payload.email)})</p>
        <p><strong>Subject:</strong> ${this.escapeHtml(payload.subject)}</p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; white-space: pre-wrap;">${this.escapeHtml(payload.message)}</div>
      </div>
    `;
    await this.sendEmail(
      supportEmail,
      subject,
      html,
      `Contact from ${payload.email}: ${payload.subject}`,
    );
  }

  private simpleTemplate(title: string, bodyHtml: string) {
    return `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px;"><h2 style="color:#059669;margin-top:0;">${this.escapeHtml(title)}</h2>${bodyHtml}<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;"/><p style="font-size:12px;color:#64748b;">Semay — cloud for Ethiopian developers. Manage notifications in Settings.</p></div>`;
  }

  async sendReceiptEmail(email: string, planName: string, amountEtb: number, txRef: string) {
    const subject = `Semay receipt: ${planName} — ${amountEtb} ETB`;
    const html = this.simpleTemplate('Payment receipt',
      `<p>We received <strong>${amountEtb} ETB</strong> for the <strong>${this.escapeHtml(planName)}</strong> plan.</p><p>Reference: <code>${this.escapeHtml(txRef)}</code></p><p>Download the invoice any time from Billing in your console.</p>`);
    await this.sendEmail(email, subject, html, `Receipt ${txRef}`, 'receipt');
  }

  async sendDeployFailedEmail(email: string, projectName: string, reason: string) {
    const subject = `Deploy failed: ${projectName}`;
    const html = this.simpleTemplate('Deployment failed',
      `<p>Your deployment for <strong>${this.escapeHtml(projectName)}</strong> failed.</p><p>${this.escapeHtml(reason.slice(0, 500))}</p><p>Open Deployments in Semay, or ask Copilot "why did my deploy fail?" for a diagnosis.</p>`);
    await this.sendEmail(email, subject, html, `Deploy failed ${projectName}`, 'deploy-failed');
  }

  async sendSpendGuardWarningEmail(email: string, capEtb: number, spentEtb: number) {
    const subject = 'Birr Spend Guard warning';
    const html = this.simpleTemplate('Spend Guard warning',
      `<p>You have used <strong>${spentEtb} ETB</strong> of your <strong>${capEtb} ETB</strong> monthly cap.</p><p>Semay will pause new paid checkouts at the cap; running apps keep running. Raise the cap in Billing if needed.</p>`);
    await this.sendEmail(email, subject, html, 'Spend Guard warning', 'spend-guard');
  }

  async sendSupportReplyEmail(email: string, ticketSubject: string, reply: string) {
    const subject = `Re: ${ticketSubject}`;
    const html = this.simpleTemplate('Support reply',
      `<div style="white-space:pre-wrap;">${this.escapeHtml(reply.slice(0, 4000))}</div><p>Reply from Help Desk in your Semay console.</p>`);
    await this.sendEmail(email, subject, html, 'Support reply', 'support-reply');
  }
}
