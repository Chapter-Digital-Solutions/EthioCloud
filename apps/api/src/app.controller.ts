import {
  Body,
  Controller,
  Get,
  Optional,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { AppService } from './app.service';
import { EmailService } from './common/email/email.service';
import { PrismaService } from './common/prisma/prisma.service';
import { AuthRateLimitGuard } from './auth/guards/rate-limit.guard';

export class ContactDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsEmail()
  email: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  message: string;
}

@Controller()
export class AppController {
  constructor(
    private readonly appService: AppService,
    @Optional() private readonly emailService?: EmailService,
    @Optional() private readonly prisma?: PrismaService,
  ) {}

  @Get()
  getHello(): string {
    return this.appService.getHello();
  }

  @Get('health')
  getHealth() {
    return {
      status: 'ok',
      service: 'semay-api',
      timestamp: new Date().toISOString(),
    };
  }

  @Get('announcements/active')
  async getActiveAnnouncements() {
    if (!this.prisma) {
      return { maintenanceMode: false, announcements: [] };
    }
    const now = new Date();
    const [announcements, maintenanceRow] = await Promise.all([
      this.prisma.platformAnnouncement
        .findMany({
          where: {
            active: true,
            AND: [
              { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
              { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        })
        .catch(() => []),
      this.prisma.systemSetting
        .findUnique({ where: { key: 'maintenanceMode' } })
        .catch(() => null),
    ]);
    return {
      maintenanceMode: maintenanceRow?.value === true,
      announcements,
    };
  }

  @Post('contact')
  @UseGuards(AuthRateLimitGuard)
  async submitContact(@Body() dto: ContactDto) {
    if (this.emailService) {
      await this.emailService.sendContactInquiry({
        name: dto.name.trim(),
        email: dto.email.trim(),
        subject: dto.subject.trim(),
        message: dto.message.trim(),
      });
    }
    return {
      sent: true,
      message:
        'Your inquiry has been received. We will respond within one business day.',
    };
  }
}
