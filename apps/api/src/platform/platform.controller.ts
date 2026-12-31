import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { MediaRateLimitGuard } from '../common/guards/media-rate-limit.guard';
import { PlatformService } from './platform.service';
import {
  AddMediaDomainDto,
  AttachVolumeDto,
  CreatePipelineDto,
  OptimizeMediaDto,
  CreatePodDto,
  CreateSupportTicketDto,
  CreateToggleDto,
  CreateVolumeDto,
  CreateWorkerDto,
  CopilotChatDto,
  DiagnoseDeploymentDto,
  ExecPodDto,
  ExtendPodDto,
  RunQualityCheckDto,
  RunSecurityScanDto,
  SampleTraceDto,
  TestModelRouterDto,
  UpdatePipelineScheduleDto,
  UpdateToggleDto,
  UpsertPrivateLinkDto,
} from './dto/platform.dto';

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
  runCheck(@Request() req: any, @Body() dto: RunQualityCheckDto) {
    return this.platform.runCheck(req.user.id, req.organizationId, dto);
  }

  @Get('traces')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listTraces(@Request() req: any) {
    return this.platform.listTraces(req.user.id, req.organizationId);
  }

  @Post('traces/sample')
  @RequireRole('OWNER', 'DEVELOPER')
  sampleTrace(@Request() req: any, @Body() dto: SampleTraceDto) {
    return this.platform.recordSampleTrace(
      req.user.id,
      req.organizationId,
      dto,
    );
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
    return this.platform.listToggles(req.user.id, req.organizationId, req.orgRole);
  }

  @Get('toggles/evaluate')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  evaluateToggle(
    @Request() req: any,
    @Query('projectId') projectId: string,
    @Query('key') key?: string,
    @Query('email') email?: string,
  ) {
    return this.platform.evaluateToggles(req.user.id, req.organizationId, {
      projectId,
      key,
      email,
    });
  }

  @Post('toggles')
  @RequireRole('OWNER', 'DEVELOPER')
  createToggle(@Request() req: any, @Body() dto: CreateToggleDto) {
    return this.platform.createToggle(req.user.id, req.organizationId, dto);
  }

  @Patch('toggles/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  updateToggle(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateToggleDto,
  ) {
    return this.platform.updateToggle(id, dto, req.organizationId, req.user.id);
  }

  @Delete('toggles/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteToggle(@Request() req: any, @Param('id') id: string) {
    return this.platform.deleteToggle(id, req.organizationId, req.user.id);
  }

  @Get('copilot')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getCopilot(@Request() req: any) {
    return this.platform.getCopilotData(req.user.id, req.organizationId, req.orgRole);
  }

  @Post('copilot/chat')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  copilotChat(@Request() req: any, @Body() dto: CopilotChatDto) {
    return this.platform.chatCopilot(
      req.user.id,
      req.organizationId,
      req.orgRole,
      dto,
    );
  }

  @Get('copilot/history')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  copilotHistory(@Request() req: any) {
    return this.platform.getCopilotHistory(req.user.id, req.organizationId);
  }

  @Delete('copilot/history')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  clearCopilotHistory(@Request() req: any) {
    return this.platform.clearCopilotHistory(req.user.id, req.organizationId);
  }

  @Post('copilot/diagnose')
  @RequireRole('OWNER', 'DEVELOPER')
  diagnose(@Request() req: any, @Body() dto: DiagnoseDeploymentDto) {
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
  runScan(@Request() req: any, @Body() dto: RunSecurityScanDto) {
    return this.platform.runSecurityScan(
      req.user.id,
      req.organizationId,
      dto.projectId,
    );
  }

  @Get('model-router')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listModelRouter(@Request() req: any) {
    return this.platform.listModelRouter(req.organizationId, req.user.id);
  }

  @Post('model-router/test')
  @RequireRole('OWNER', 'DEVELOPER')
  testModelRouter(@Request() req: any, @Body() dto: TestModelRouterDto) {
    return this.platform.testModelRouter(req.organizationId, {
      ...dto,
      userId: req.user.id,
    });
  }

  @Get('compute')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listCompute(@Request() req: any) {
    return this.platform.listCompute(req.user.id, req.organizationId);
  }

  @Post('compute/pods')
  @RequireRole('OWNER', 'DEVELOPER')
  createPod(@Request() req: any, @Body() dto: CreatePodDto) {
    return this.platform.createPod(req.organizationId, dto);
  }

  @Post('compute/volumes')
  @RequireRole('OWNER', 'DEVELOPER')
  createVolume(@Request() req: any, @Body() dto: CreateVolumeDto) {
    return this.platform.createVolume(req.organizationId, dto);
  }

  @Post('compute/volumes/:id/attach')
  @RequireRole('OWNER', 'DEVELOPER')
  attachVolume(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AttachVolumeDto,
  ) {
    return this.platform.attachVolume(req.user.id, req.organizationId, id, dto);
  }

  @Post('compute/volumes/:id/detach')
  @RequireRole('OWNER', 'DEVELOPER')
  detachVolume(@Request() req: any, @Param('id') id: string) {
    return this.platform.detachVolume(req.organizationId, id);
  }

  @Post('compute/workers')
  @RequireRole('OWNER', 'DEVELOPER')
  createWorker(@Request() req: any, @Body() dto: CreateWorkerDto) {
    return this.platform.createWorker(req.user.id, req.organizationId, dto);
  }

  @Get('compute/pods/:id/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  podLogs(@Request() req: any, @Param('id') id: string) {
    return this.platform.getPodLogs(id, req.organizationId);
  }

  @Post('compute/pods/:id/exec')
  @RequireRole('OWNER', 'DEVELOPER')
  execPod(@Request() req: any, @Param('id') id: string, @Body() dto: ExecPodDto) {
    return this.platform.execInPod(id, dto.command, req.organizationId);
  }

  @Post('compute/pods/:id/extend')
  @RequireRole('OWNER', 'DEVELOPER')
  extendPod(@Request() req: any, @Param('id') id: string, @Body() dto: ExtendPodDto) {
    return this.platform.extendPod(id, dto.minutes, req.organizationId);
  }

  @Get('compute/workers/:id/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  workerLogs(@Request() req: any, @Param('id') id: string) {
    return this.platform.getWorkerLogs(id, req.organizationId);
  }

  @Post('compute/workers/:id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restartWorker(@Request() req: any, @Param('id') id: string) {
    return this.platform.restartWorker(id, req.organizationId);
  }

  @Get('compute/volumes/:id/files')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  volumeFiles(@Request() req: any, @Param('id') id: string) {
    return this.platform.listVolumeFiles(id, req.organizationId);
  }

  @Delete('compute/:kind/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteCompute(
    @Request() req: any,
    @Param('kind') kind: string,
    @Param('id') id: string,
  ) {
    if (!['pod', 'volume', 'worker'].includes(kind)) {
      throw new BadRequestException(
        'Invalid compute resource kind. Expected pod, volume, or worker.',
      );
    }
    return this.platform.deleteCompute(kind, id, req.organizationId);
  }

  @Get('pipelines')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listPipelines(@Request() req: any) {
    return this.platform.listPipelines(req.organizationId);
  }

  @Post('pipelines')
  @RequireRole('OWNER', 'DEVELOPER')
  createPipeline(@Request() req: any, @Body() dto: CreatePipelineDto) {
    return this.platform.createPipeline(
      req.organizationId,
      dto,
      req.user?.email,
      req.user?.id,
    );
  }

  @Get('pipelines/:id/backup')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  async getPipelineBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Res() res: any,
  ) {
    const file = await this.platform.getPipelineBackupFile(
      id,
      req.organizationId,
    );
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }

  @Get('pipelines/:id/artifact')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  async getPipelineArtifact(
    @Request() req: any,
    @Param('id') id: string,
    @Res() res: any,
  ) {
    const file = await this.platform.getPipelineArtifactFile(
      id,
      req.organizationId,
    );
    res.setHeader('Content-Type', file.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.buffer);
  }

  @Get('pipelines/:id/result')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  async getPipelineResult(
    @Request() req: any,
    @Param('id') id: string,
    @Res() res: any,
  ) {
    const file = await this.platform.getPipelineResultFile(
      id,
      req.organizationId,
    );
    res.setHeader('Content-Type', 'application/json');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    res.send(file.content);
  }

  @Patch('pipelines/:id/schedule')
  @RequireRole('OWNER', 'DEVELOPER')
  setPipelineSchedule(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdatePipelineScheduleDto,
  ) {
    return this.platform.setPipelineSchedule(
      id,
      req.organizationId,
      dto.scheduleCron ?? null,
    );
  }

  @Post('pipelines/:id/retry')
  @RequireRole('OWNER', 'DEVELOPER')
  retryPipeline(@Request() req: any, @Param('id') id: string) {
    return this.platform.retryPipeline(id, req.organizationId);
  }

  @Delete('pipelines/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deletePipeline(@Request() req: any, @Param('id') id: string) {
    return this.platform.deletePipeline(id, req.organizationId);
  }

  @Get('network-media')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listNetworkMedia(@Request() req: any) {
    return this.platform.listNetworkAndMedia(req.user.id, req.organizationId);
  }

  @Post('network-media/private-link')
  @RequireRole('OWNER', 'DEVELOPER')
  upsertPrivateLink(@Request() req: any, @Body() dto: UpsertPrivateLinkDto) {
    return this.platform.upsertPrivateLink(
      req.user.id,
      req.organizationId,
      dto,
    );
  }

  @Post('network-media/media-domain')
  @RequireRole('OWNER', 'DEVELOPER')
  addMediaDomain(@Request() req: any, @Body() dto: AddMediaDomainDto) {
    return this.platform.addMediaDomain(req.organizationId, dto);
  }

  @Post('network-media/media-domain/:id/optimize')
  @UseGuards(MediaRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER')
  optimizeMedia(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: OptimizeMediaDto,
  ) {
    return this.platform.optimizeMedia(id, req.organizationId, dto);
  }

  @Get('network-media/media-domain/:id/signed-url')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  signedMediaUrl(
    @Request() req: any,
    @Param('id') id: string,
    @Query('url') url: string,
    @Query('w') w: string,
    @Query('fmt') fmt: string,
  ) {
    return this.platform.createSignedMediaUrl(
      req.organizationId,
      id,
      url,
      w ? Number(w) : undefined,
      fmt,
    );
  }

  @Delete('network-media/media-domain/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteMediaDomain(@Request() req: any, @Param('id') id: string) {
    return this.platform.deleteMediaDomain(id, req.organizationId);
  }

  @Delete('network-media/private-link/:id')
  @RequireRole('OWNER', 'DEVELOPER')
  deletePrivateLink(@Request() req: any, @Param('id') id: string) {
    return this.platform.deletePrivateLink(id, req.organizationId);
  }

  @Get('media/optimize')
  @UseGuards(MediaRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  async optimizeMediaDirect(
    @Request() req: any,
    @Query('url') url: string,
    @Query('w') w: string,
    @Query('fmt') fmt: string,
    @Res() res: any,
  ) {
    const width = w ? Number(w) : undefined;
    const result = await this.platform.optimizeMediaDirect(
      req.organizationId,
      url,
      width,
      fmt,
    );
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', result.cacheControl);
    res.send(result.buffer);
  }

  @Get('support')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listSupport(@Request() req: any) {
    return this.platform.listSupportTickets(req.user.id, req.organizationId);
  }

  @Post('support')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  createSupport(@Request() req: any, @Body() dto: CreateSupportTicketDto) {
    return this.platform.createSupportTicket(
      req.user.id,
      req.organizationId,
      dto,
    );
  }
}

/**
 * Public signed media delivery. No session: the HMAC signature + expiry in
 * the URL is the credential, and the domain allowlist is re-checked on
 * every request. Rate-limited like the authenticated transform route.
 */
@Controller('platform/media')
export class PublicMediaController {
  constructor(private readonly platform: PlatformService) {}

  @Get('optimize')
  @UseGuards(MediaRateLimitGuard)
  async optimizeSigned(
    @Query('org') org: string,
    @Query('url') url: string,
    @Query('w') w: string,
    @Query('fmt') fmt: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() res: any,
  ) {
    const result = await this.platform.optimizeMediaPublic(
      org || '',
      url,
      w ? Number(w) : undefined,
      fmt,
      exp,
      sig,
    );
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cache-Control', result.cacheControl);
    res.send(result.buffer);
  }
}
