import { Controller, Post, Get, Param, Body, UseGuards, Request } from '@nestjs/common';
import { DeploymentsService, TriggerDeployDto } from './deployments.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('deployments')
export class DeploymentsController {
  constructor(private readonly deploymentsService: DeploymentsService) {}

  @Post('project/:projectId')
  triggerProjectDeployment(
    @Param('projectId') projectId: string,
    @Body() dto: TriggerDeployDto,
  ) {
    return this.deploymentsService.triggerDeployment(projectId, dto);
  }

  @Post(':id/rollback')
  rollback(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.rollback(req.user.id, id);
  }

  @Post(':id/redeploy')
  redeploy(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.redeploy(req.user.id, id);
  }

  @Post(':id/cancel')
  cancel(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.cancel(req.user.id, id);
  }

  @Post(':id/restart')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.restart(req.user.id, id);
  }

  @Get(':id')
  getOne(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getOne(req.user.id, id);
  }

  @Get(':id/logs')
  getLogs(@Request() req: any, @Param('id') id: string) {
    return this.deploymentsService.getLogs(req.user.id, id);
  }
}
