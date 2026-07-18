import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';

@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private resend: Resend | null = null;

  constructor() {
    const apiKey = process.env.RESEND_API_KEY;
    if (apiKey) {
      this.resend = new Resend(apiKey);
    } else {
      this.logger.warn('RESEND_API_KEY is not set. EmailService will run in MOCK mode (logging emails to console).');
    }
  }

  async sendVerificationEmail(email: string, token: string) {
    const verificationUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/verify-email?token=${token}`;
    const subject = 'Verify your EthioCloud Account';
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; rounded-lg">
        <h2 style="color: #7c3aed;">Welcome to EthioCloud!</h2>
        <p>Thank you for signing up. Please click the button below to verify your email address and activate your account:</p>
        <a href="${verificationUrl}" style="display: inline-block; background-color: #7c3aed; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; margin: 20px 0;">Verify Account</a>
        <p>Or copy and paste this link in your browser:</p>
        <p><a href="${verificationUrl}">${verificationUrl}</a></p>
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
        <p style="font-size: 12px; color: #64748b;">If you did not request this email, you can safely ignore it.</p>
      </div>
    `;

    if (this.resend) {
      try {
        await this.resend.emails.send({
          from: process.env.EMAIL_FROM || 'onboarding@resend.dev',
          to: email,
          subject,
          html,
        });
        this.logger.log(`Verification email sent to ${email} (via Resend)`);
      } catch (error) {
        this.logger.error(`Failed to send verification email to ${email}`, error);
      }
    } else {
      this.logger.log(`[MOCK EMAIL] To: ${email} | Subject: ${subject} | Link: ${verificationUrl}`);
    }
  }

  async sendPasswordResetEmail(email: string, token: string) {
    const resetUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/reset-password?token=${token}`;
    const subject = 'Reset your EthioCloud Password';
    const html = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0;">
        <h2 style="color: #7c3aed;">Reset Your Password</h2>
        <p>We received a request to reset your EthioCloud password. Click the button below to set a new password:</p>
        <a href="${resetUrl}" style="display: inline-block; background-color: #7c3aed; color: white; padding: 12px 24px; text-decoration: none; border-radius: 6px; font-weight: bold; margin: 20px 0;">Reset Password</a>
        <p>Or copy this link:</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p style="color: #64748b; font-size: 14px;">This link expires in <strong>1 hour</strong>. If you did not request this, ignore this email — your password will not change.</p>
      </div>
    `;

    if (this.resend) {
      try {
        await this.resend.emails.send({
          from: process.env.EMAIL_FROM || 'onboarding@resend.dev',
          to: email,
          subject,
          html,
        });
        this.logger.log(`Password reset email sent to ${email} (via Resend)`);
      } catch (error) {
        this.logger.error(`Failed to send password reset email to ${email}`, error);
      }
    } else {
      this.logger.log(`[MOCK EMAIL] To: ${email} | Subject: ${subject} | Link: ${resetUrl}`);
    }
  }
}
