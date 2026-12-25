import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Request,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DeploymentsService, TriggerDeployDto } from './deployments.service';
import { MAX_ARCHIVE_UPLOAD_BYTES } from './archive.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DeployRateLimitGuard } from '../common/guards/deploy-rate-limit.guard';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listAll(
    @Request() req: any,
    @Query('status') status?: string,
    @Query('environment') environment?: string,
    @Query('projectId') projectId?: string,
    @Query('search') search?: string,
  ) {
    return this.deploymentsService.listAll(req.user.id, req.organizationId, {
      status,
      environment,
      projectId,
      search,
    });
  }

  @Post('project/:projectId')
  @UseGuards(DeployRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER')
  triggerProjectDeployment(
    @Request() req: any,
    @Param('projectId') projectId: string,
    @Body() dto: TriggerDeployDto,
  ) {
    return this.deploymentsService.triggerDeployment(
      projectId,
      dto,
      req.organizationId,
    );
  }

  @Post('project/:projectId/archive')
  @UseGuards(DeployRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ARCHIVE_UPLOAD_BYTES },
    }),
  )
  deployProjectArchive(
    @Request() req: any,
    @Param('projectId') projectId: string,
    @UploadedFile() file: any,
    @Body('commitMessage') commitMessage?: string,
  ) {
    return this.deploymentsService.deployFromArchive(
      req.user.id,
      projectId,
      file,
      commitMessage,
      req.organizationId,
    );
  }

  @Post(':id/rollback')
  @UseGuards(DeployRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER')
  rollback(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.rollback(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/redeploy')
  @UseGuards(DeployRateLimitGuard)
  @RequireRole('OWNER', 'DEVELOPER')
  redeploy(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.redeploy(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/cancel')
  @RequireRole('OWNER', 'DEVELOPER')
  cancel(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.cancel(req.user.id, id, req.organizationId);
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.restart(req.user.id, id, req.organizationId);
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOne(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getOne(req.user.id, id, req.organizationId);
  }

  @Get(':id/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getLogs(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getLogs(req.user.id, id, req.organizationId);
  }
}
