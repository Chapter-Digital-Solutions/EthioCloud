import { Controller, Post, Get, Param, Body, UseGuards, Request } from '@nestjs/common';
import { DeploymentsService, TriggerDeployDto } from './deployments.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Post('project/:projectId')
  @RequireRole('OWNER', 'DEVELOPER')
  triggerProjectDeployment(
    @Param('projectId') projectId: string,
    @Body() dto: TriggerDeployDto,
  ) {
    return this.deploymentsService.triggerDeployment(projectId, dto);
  }

  @Post(':id/rollback')
  @RequireRole('OWNER', 'DEVELOPER')
  rollback(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.rollback(req.user.id, id);
  }

  @Post(':id/redeploy')
  @RequireRole('OWNER', 'DEVELOPER')
  redeploy(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.redeploy(req.user.id, id);
  }

  @Post(':id/cancel')
  @RequireRole('OWNER', 'DEVELOPER')
  cancel(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.cancel(req.user.id, id);
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.restart(req.user.id, id);
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOne(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getOne(req.user.id, id);
  }

  @Get(':id/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getLogs(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getLogs(req.user.id, id);
  }
}
