import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { PlatformService } from './platform.service';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('platform')
export class PlatformController {
  constructor(private readonly platform: PlatformService) {}

  @Get('checks')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listChecks(@Request() req: any) {
    return this.platform.listChecks(req.user.id, req.organizationId);
  }

  @Post('checks/run')
  @RequireRole('OWNER', 'DEVELOPER')
  runCheck(
    @Request() req: any,
    @Body() dto: { projectId: string; checkType: string; branch?: string },
  ) {
    return this.platform.runCheck(req.user.id, req.organizationId, dto);
  }

  @Get('traces')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listTraces(@Request() req: any) {
    return this.platform.listTraces(req.user.id, req.organizationId);
  }

  @Post('traces/sample')
  @RequireRole('OWNER', 'DEVELOPER')
  sampleTrace(
    @Request() req: any,
    @Body() dto: { projectId: string; path?: string; method?: string },
  ) {
    return this.platform.recordSampleTrace(req.user.id, req.organizationId, dto);
  }

  @Get('edge-cache')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getEdgeCache(@Request() req: any) {
    return this.platform.getEdgeCacheStats(req.user.id, req.organizationId);
  }

  @Post('edge-cache/purge')
  @RequireRole('OWNER', 'DEVELOPER')
  purgeEdgeCache(@Request() req: any) {
    return this.platform.purgeEdgeCache(req.user.id, req.organizationId);
  }

  @Get('toggles')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listToggles(@Request() req: any) {
    return this.platform.listToggles(req.user.id, req.organizationId);
  }

  @Post('toggles')
  @RequireRole('OWNER', 'DEVELOPER')
  createToggle(@Request() req: any, @Body() dto: any) {
    return this.platform.createToggle(req.user.id, req.organizationId, dto);
  }

  @Patch('toggles/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  updateToggle(@Param('id') id: string, @Body() dto: any) {
    return this.platform.updateToggle(id, dto);
  }

  @Delete('toggles/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteToggle(@Param('id') id: string) {
    return this.platform.deleteToggle(id);
  }

  @Get('copilot')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getCopilot(@Request() req: any) {
    return this.platform.getCopilotData(req.user.id, req.organizationId);
  }

  @Post('copilot/diagnose')
  @RequireRole('OWNER', 'DEVELOPER')
  diagnose(@Request() req: any, @Body() dto: { deploymentId: string }) {
    return this.platform.diagnoseFailure(
      req.user.id,
      req.organizationId,
      dto.deploymentId,
    );
  }

  @Get('security')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listSecurity(@Request() req: any) {
    return this.platform.listSecurityReports(req.user.id, req.organizationId);
  }

  @Post('security/scan')
  @RequireRole('OWNER', 'DEVELOPER')
  runScan(@Request() req: any, @Body() dto: { projectId: string }) {
    return this.platform.runSecurityScan(
      req.user.id,
      req.organizationId,
      dto.projectId,
    );
  }

  @Get('model-router')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listModelRouter(@Request() req: any) {
    return this.platform.listModelRouter(req.organizationId);
  }

  @Post('model-router/test')
  @RequireRole('OWNER', 'DEVELOPER')
  testModelRouter(@Request() req: any, @Body() dto: any) {
    return this.platform.testModelRouter(req.organizationId, dto);
  }

  @Get('compute')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listCompute(@Request() req: any) {
    return this.platform.listCompute(req.user.id, req.organizationId);
  }

  @Post('compute/pods')
  @RequireRole('OWNER', 'DEVELOPER')
  createPod(@Request() req: any, @Body() dto: any) {
    return this.platform.createPod(req.organizationId, dto);
  }

  @Post('compute/volumes')
  @RequireRole('OWNER', 'DEVELOPER')
  createVolume(@Request() req: any, @Body() dto: any) {
    return this.platform.createVolume(req.organizationId, dto);
  }

  @Post('compute/workers')
  @RequireRole('OWNER', 'DEVELOPER')
  createWorker(@Request() req: any, @Body() dto: any) {
    return this.platform.createWorker(req.user.id, req.organizationId, dto);
  }

  @Delete('compute/:kind/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteCompute(@Param('kind') kind: string, @Param('id') id: string) {
    return this.platform.deleteCompute(kind, id);
  }

  @Get('pipelines')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listPipelines(@Request() req: any) {
    return this.platform.listPipelines(req.organizationId);
  }

  @Post('pipelines')
  @RequireRole('OWNER', 'DEVELOPER')
  createPipeline(@Request() req: any, @Body() dto: any) {
    return this.platform.createPipeline(req.organizationId, dto);
  }

  @Post('pipelines/:id/retry')
  @RequireRole('OWNER', 'DEVELOPER')
  retryPipeline(@Param('id') id: string) {
    return this.platform.retryPipeline(id);
  }

  @Get('network-media')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listNetworkMedia(@Request() req: any) {
    return this.platform.listNetworkAndMedia(req.user.id, req.organizationId);
  }

  @Post('network-media/private-link')
  @RequireRole('OWNER', 'DEVELOPER')
  upsertPrivateLink(@Request() req: any, @Body() dto: any) {
    return this.platform.upsertPrivateLink(req.user.id, req.organizationId, dto);
  }

  @Post('network-media/media-domain')
  @RequireRole('OWNER', 'DEVELOPER')
  addMediaDomain(@Request() req: any, @Body() dto: any) {
    return this.platform.addMediaDomain(req.organizationId, dto);
  }

  @Delete('network-media/media-domain/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteMediaDomain(@Param('id') id: string) {
    return this.platform.deleteMediaDomain(id);
  }

  @Get('support')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listSupport(@Request() req: any) {
    return this.platform.listSupportTickets(req.user.id, req.organizationId);
  }

  @Post('support')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  createSupport(@Request() req: any, @Body() dto: any) {
    return this.platform.createSupportTicket(
      req.user.id,
      req.organizationId,
      dto,
    );
  }
}
