import {
  Body,
  Controller,
  Delete,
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
  ArrayMaxSize,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { ProjectInsightsService } from './project-insights.service';

class PurgeEdgeCacheDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  path?: string;
}

class UpsertLogDrainDto {
  @IsString()
  @MaxLength(500)
  url: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsBoolean()
  rotateSecret?: boolean;
}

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
  @ArrayMaxSize(500)
  @IsString({ each: true })
  blockedIps?: string[];

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(10000)
  rateLimitRpm?: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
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

  @Get('alerts')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getAlerts(@Request() req: any, @Param('id') id: string) {
    return this.insights.getProjectAlerts(req.user.id, id, req.organizationId);
  }

  @Post('edge-cache/purge')
  @RequireRole('OWNER', 'DEVELOPER')
  purgeEdgeCache(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: PurgeEdgeCacheDto,
  ) {
    return this.insights.purgeProjectEdgeCache(
      req.user.id,
      id,
      dto?.path,
      req.organizationId,
    );
  }

  @Get('log-drain')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getLogDrain(@Request() req: any, @Param('id') id: string) {
    return this.insights.getLogDrain(req.user.id, id, req.organizationId);
  }

  @Put('log-drain')
  @RequireRole('OWNER', 'DEVELOPER')
  upsertLogDrain(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpsertLogDrainDto,
  ) {
    return this.insights.upsertLogDrain(
      req.user.id,
      id,
      dto,
      req.organizationId,
    );
  }

  @Delete('log-drain')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteLogDrain(@Request() req: any, @Param('id') id: string) {
    return this.insights.deleteLogDrain(req.user.id, id, req.organizationId);
  }

  @Post('log-drain/test')
  @RequireRole('OWNER', 'DEVELOPER')
  testLogDrain(@Request() req: any, @Param('id') id: string) {
    return this.insights.testLogDrain(req.user.id, id, req.organizationId);
  }

  @Post('log-drain/deliver')
  @RequireRole('OWNER', 'DEVELOPER')
  deliverLogDrain(@Request() req: any, @Param('id') id: string) {
    return this.insights.deliverLogDrainBatch(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Get('runtime-logs')
  @RequireRole('OWNER', 'DEVELOPER')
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

  @Get('storage/attachment')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getStorageAttachment(@Request() req: any, @Param('id') id: string) {
    return this.insights.getStorageAttachment(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post('storage/detach-bucket')
  @RequireRole('OWNER', 'DEVELOPER')
  detachBucket(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AttachBucketDto,
  ) {
    return this.insights.detachStorageBucket(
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
