import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { DeploymentsService, TriggerDeployDto } from './deployments.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DeployRateLimitGuard } from '../common/guards/deploy-rate-limit.guard';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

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
    return this.deploymentsService.cancel(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.restart(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOne(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getOne(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Get(':id/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getLogs(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getLogs(
      req.user.id,
      id,
      req.organizationId,
    );
  }
}
