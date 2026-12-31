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
  NestInterceptor,
  OnModuleDestroy,
  Options,
  Param,
  Post,
  UseInterceptors,
  Query,
  Ip,
  UseGuards,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { ProjectInsightsService } from './project-insights.service';
import { SharedRateLimiter } from '../common/guards/rate-limit.helper';
import { PrismaService } from '../common/prisma/prisma.service';
import { evaluateFeatureToggle } from '../platform/platform.service';

@Injectable()
export class TelemetryRateLimitGuard implements CanActivate, OnModuleDestroy {
  private readonly limiter = new SharedRateLimiter('telemetry');
  private readonly limit = Number(process.env.TELEMETRY_RATE_LIMIT_MAX || 120);
  // Per-project cap as well as per-IP: project ids are public (they sit
  // in the snippet), so a distributed sender must not be able to flood
  // one project's analytics or the table itself.
  private readonly projectLimit = Number(
    process.env.TELEMETRY_PROJECT_RATE_LIMIT_MAX || 600,
  );
  private readonly windowMs = Number(
    process.env.TELEMETRY_RATE_LIMIT_WINDOW_MS || 60_000,
  );

  async onModuleDestroy() {
    await this.limiter.close();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const checks: Array<[string, number]> = [[`ip:${ip}`, this.limit]];
    const projectId = extractTelemetryProjectId(req.body);
    if (projectId) {
      checks.push([`project:${projectId}`, this.projectLimit]);
    }
    for (const [key, limit] of checks) {
      const result = await this.limiter.consume(key, limit, this.windowMs);
      if (!result.allowed) {
        res?.setHeader?.('Retry-After', String(result.retryAfterSec));
        throw new HttpException(
          'Telemetry rate limit exceeded.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    return true;
  }
}

/**
 * Telemetry ingestion accepts two body shapes:
 *  - application/json (server-side callers, curl), and
 *  - form-encoded JSON via navigator.sendBeacon (the browser snippet:
 *    a single `payload` field holding the JSON string).
 * The beacon form is a CORS "simple request", so it reaches the API from
 * a customer's deployed site even though the global CORS policy only
 * allows the Semay console origin. Bodies are parsed and validated by
 * hand because the global ValidationPipe cannot validate a form body.
 * (Proper long-term fix, reported as shared wiring: exempt /telemetry/*
 * from the global CORS allowlist in main.ts.)
 */
export function parseTelemetryBody(body: unknown): Record<string, any> {
  let value: any = body;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new BadRequestException('Telemetry body must be JSON.');
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('Telemetry body must be a JSON object.');
  }
  if (typeof value.payload === 'string') {
    try {
      const inner = JSON.parse(value.payload);
      if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
        return inner;
      }
    } catch {
      throw new BadRequestException('Telemetry payload must be JSON.');
    }
    throw new BadRequestException('Telemetry payload must be a JSON object.');
  }
  return value;
}

/** Best-effort project id for rate-limit keying; never throws. */
export function extractTelemetryProjectId(body: unknown): string | null {
  try {
    const parsed = parseTelemetryBody(body);
    return typeof parsed.projectId === 'string' && parsed.projectId
      ? parsed.projectId.slice(0, 100)
      : null;
  } catch {
    return null;
  }
}

function requireProjectId(body: Record<string, any>): string {
  const projectId = body.projectId;
  if (typeof projectId !== 'string' || !projectId || projectId.length > 100) {
    throw new BadRequestException('projectId is required.');
  }
  return projectId;
}

function optionalString(
  body: Record<string, any>,
  key: string,
  maxLength: number,
): string | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new BadRequestException(`${key} must be a short string.`);
  }
  return value;
}

function optionalNumber(
  body: Record<string, any>,
  key: string,
  max: number,
): number | undefined {
  const raw = body[key];
  if (raw === undefined || raw === null || raw === '') return undefined;
  const value = typeof raw === 'string' ? Number(raw) : raw;
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > max
  ) {
    throw new BadRequestException(
      `${key} must be a number between 0 and ${max}.`,
    );
  }
  return value;
}

export function isDoNotTrack(headers: { dnt?: string; gpc?: string }): boolean {
  return headers.dnt === '1' || headers.gpc === '1';
}

/**
 * Telemetry is a public, credential-free beacon endpoint: any origin may
 * POST, nothing sensitive is returned. (Preflight for application/json
 * is still answered by the global CORS middleware first, which is why
 * the snippet uses sendBeacon; see parseTelemetryBody.)
 */
@Injectable()
export class TelemetryCorsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: any): Observable<any> {
    const res = context.switchToHttp().getResponse();
    res?.setHeader?.('Access-Control-Allow-Origin', '*');
    res?.setHeader?.('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
    res?.setHeader?.('Access-Control-Allow-Headers', 'Content-Type');
    res?.setHeader?.('Vary', 'Origin');
    return next.handle();
  }
}

@UseGuards(TelemetryRateLimitGuard)
@UseInterceptors(TelemetryCorsInterceptor)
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

  @Options('pageview')
  pageViewPreflight() {
    return {};
  }

  @Options('vitals')
  vitalsPreflight() {
    return {};
  }

  @Post('pageview')
  @HttpCode(202)
  async collectPageView(
    @Body() rawBody: unknown,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('cf-ipcountry') cfCountry?: string,
    @Headers('dnt') dnt?: string,
    @Headers('sec-gpc') gpc?: string,
  ) {
    if (isDoNotTrack({ dnt, gpc })) {
      return { accepted: false, reason: 'do-not-track' };
    }
    const body = parseTelemetryBody(rawBody);
    const projectId = requireProjectId(body);
    await this.assertProjectExists(projectId);
    const result = await this.insights.recordPageView({
      projectId,
      path: optionalString(body, 'path', 300),
      referrer: optionalString(body, 'referrer', 200),
      // Country comes only from the edge header, never the client body
      // (a body-supplied country is trivially fabricated). Unknown
      // stays unknown downstream.
      country: cfCountry,
      ip,
      userAgent,
    });
    return {
      accepted: result.recorded,
      ...(result.recorded ? {} : { reason: result.reason }),
    };
  }

  @Post('vitals')
  @HttpCode(202)
  async collectVitals(
    @Body() rawBody: unknown,
    @Headers('user-agent') userAgent?: string,
    @Headers('dnt') dnt?: string,
    @Headers('sec-gpc') gpc?: string,
  ) {
    if (isDoNotTrack({ dnt, gpc })) {
      return { accepted: false, reason: 'do-not-track' };
    }
    const body = parseTelemetryBody(rawBody);
    const projectId = requireProjectId(body);
    await this.assertProjectExists(projectId);
    const result = await this.insights.recordWebVital({
      projectId,
      path: optionalString(body, 'path', 300),
      lcp: optionalNumber(body, 'lcp', 600_000),
      cls: optionalNumber(body, 'cls', 100),
      inp: optionalNumber(body, 'inp', 600_000),
      fcp: optionalNumber(body, 'fcp', 600_000),
      ttfb: optionalNumber(body, 'ttfb', 600_000),
      device: optionalString(body, 'device', 40),
      userAgent,
    });
    return {
      accepted: result.recorded,
      ...(result.recorded ? {} : { reason: result.reason }),
    };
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
      toggles: evaluated,
    };
  }
}
