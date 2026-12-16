import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsArray,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { ProjectInsightsService } from './project-insights.service';

class AttachBucketDto {
  @IsString()
  bucketId: string;
}

class UpdateFirewallDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  ddosProtection?: boolean;

  @IsOptional()
  @IsBoolean()
  blockBots?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  blockedIps?: string[];

  @IsOptional()
  @IsInt()
  rateLimitRpm?: number;

  @IsOptional()
  @IsString()
  rateLimitPath?: string;
}

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('projects/:id')
export class ProjectInsightsController {
  constructor(private readonly insights: ProjectInsightsService) {}

  @Get('analytics')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getAnalytics(
    @Request() req: any,
    @Param('id') id: string,
    @Query('range') range?: string,
  ) {
    return this.insights.getAnalytics(
      req.user.id,
      id,
      range,
      req.organizationId,
    );
  }

  @Post('analytics/test-event')
  @RequireRole('OWNER', 'DEVELOPER')
  async recordTestEvent(@Request() req: any, @Param('id') id: string) {
    const paths = ['/', '/pricing', '/docs', '/api/health'];
    const refs = ['Direct', 'google.com', 'github.com', 't.co'];
    const countries = ['ET', 'US', 'DE', 'KE'];
    const path = paths[Math.floor(Math.random() * paths.length)];
    await this.insights.recordPageView({
      projectId: id,
      path,
      referrer: refs[Math.floor(Math.random() * refs.length)],
      country: countries[Math.floor(Math.random() * countries.length)],
      ip: req.ip || '127.0.0.1',
      userAgent: req.headers?.['user-agent'] || 'SemayTestAgent/1.0',
    });
    await this.insights.recordWebVital({
      projectId: id,
      path,
      lcp: Math.round(900 + Math.random() * 1100),
      cls: Math.round(Math.random() * 60) / 1000,
      inp: Math.round(40 + Math.random() * 110),
      fcp: Math.round(500 + Math.random() * 600),
      ttfb: Math.round(80 + Math.random() * 180),
      device: 'desktop',
    });
    return { recorded: true, path };
  }

  @Get('speed-insights')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getSpeedInsights(
    @Request() req: any,
    @Param('id') id: string,
    @Query('range') range?: string,
  ) {
    return this.insights.getSpeedInsights(
      req.user.id,
      id,
      range,
      req.organizationId,
    );
  }

  @Get('runtime-logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getRuntimeLogs(
    @Request() req: any,
    @Param('id') id: string,
    @Query('tail') tail?: string,
  ) {
    return this.insights.getRuntimeLogs(
      req.user.id,
      id,
      tail ? Number(tail) : 200,
      req.organizationId,
    );
  }

  @Post('storage/attach-bucket')
  @RequireRole('OWNER', 'DEVELOPER')
  attachBucket(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AttachBucketDto,
  ) {
    return this.insights.attachStorageBucket(
      req.user.id,
      id,
      dto.bucketId,
      req.organizationId,
    );
  }

  @Get('firewall')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getFirewall(@Request() req: any, @Param('id') id: string) {
    return this.insights.getFirewall(req.user.id, id, req.organizationId);
  }

  @Put('firewall')
  @RequireRole('OWNER', 'DEVELOPER')
  updateFirewall(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateFirewallDto,
  ) {
    return this.insights.updateFirewall(
      req.user.id,
      id,
      dto,
      req.organizationId,
    );
  }
}
