import {
  BadRequestException,
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Headers,
  HttpCode,
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleDestroy,
  Param,
  Post,
  Query,
  Ip,
  UseGuards,
} from '@nestjs/common';
import { IsNumber, IsOptional, IsString, MaxLength } from 'class-validator';
import { ProjectInsightsService } from './project-insights.service';
import { SharedRateLimiter } from '../common/guards/rate-limit.helper';
import { PrismaService } from '../common/prisma/prisma.service';
import { evaluateFeatureToggle } from '../platform/platform.service';

@Injectable()
export class TelemetryRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('telemetry');
  private readonly limit = Number(process.env.TELEMETRY_RATE_LIMIT_MAX || 120);
  private readonly windowMs = Number(
    process.env.TELEMETRY_RATE_LIMIT_WINDOW_MS || 60_000,
  );

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const ip = req.ip || req.headers?.['x-forwarded-for'] || 'unknown';
    const result = await this.limiter.consume(
      String(ip),
      this.limit,
      this.windowMs,
    );
    if (!result.allowed) {
      res?.setHeader?.('Retry-After', String(result.retryAfterSec));
      throw new HttpException(
        'Telemetry rate limit exceeded.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}

class CollectPageViewDto {
  @IsString()
  @MaxLength(100)
  projectId: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  path?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  referrer?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  country?: string;
}

class CollectWebVitalDto {
  @IsString()
  @MaxLength(100)
  projectId: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  path?: string;

  @IsOptional()
  @IsNumber()
  lcp?: number;

  @IsOptional()
  @IsNumber()
  cls?: number;

  @IsOptional()
  @IsNumber()
  inp?: number;

  @IsOptional()
  @IsNumber()
  fcp?: number;

  @IsOptional()
  @IsNumber()
  ttfb?: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  device?: string;
}

@UseGuards(TelemetryRateLimitGuard)
@Controller('telemetry')
export class TelemetryController {
  constructor(
    private readonly insights: ProjectInsightsService,
    private readonly prisma: PrismaService,
  ) {}

  private async assertProjectExists(projectId: string) {
    const exists = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!exists) {
      throw new BadRequestException('Unknown projectId for telemetry event.');
    }
  }

  @Post('pageview')
  @HttpCode(202)
  async collectPageView(
    @Body() dto: CollectPageViewDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('cf-ipcountry') cfCountry?: string,
  ) {
    await this.assertProjectExists(dto.projectId);
    await this.insights.recordPageView({
      projectId: dto.projectId,
      path: dto.path,
      referrer: dto.referrer,
      country: dto.country || cfCountry || 'ET',
      ip,
      userAgent,
    });
    return { accepted: true };
  }

  @Post('vitals')
  @HttpCode(202)
  async collectVitals(@Body() dto: CollectWebVitalDto) {
    await this.assertProjectExists(dto.projectId);
    await this.insights.recordWebVital(dto);
    return { accepted: true };
  }

  @Get('toggles/:projectId')
  async evaluateProjectToggles(
    @Param('projectId') projectId: string,
    @Query('email') email?: string,
    @Query('key') key?: string,
  ) {
    await this.assertProjectExists(projectId);
    const toggles = await this.prisma.featureToggle.findMany({
      where: {
        projectId,
        ...(key ? { key: key.trim().toLowerCase() } : {}),
      },
      orderBy: { key: 'asc' },
    });
    const evaluated: Record<string, boolean> = {};
    for (const toggle of toggles) {
      evaluated[toggle.key] = evaluateFeatureToggle(toggle, email);
    }
    return {
      projectId,
      email: email?.trim().toLowerCase() || null,
      toggles: evaluated,
    };
  }
}
