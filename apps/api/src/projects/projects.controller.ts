import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Delete,
  Query,
  UseGuards,
  Request,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DeployRateLimitGuard } from '../common/guards/deploy-rate-limit.guard';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @UseGuards(DeployRateLimitGuard)
  @Post()
  @RequireRole('OWNER', 'DEVELOPER')
  create(@Request() req: any, @Body() createProjectDto: CreateProjectDto) {
    return this.projectsService.create(
      req.user.id,
      createProjectDto,
      req.organizationId,
    );
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(@Request() req: any) {
    return this.projectsService.findAll(req.user.id, req.organizationId);
  }

  @Get('metrics/overview')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOverviewMetrics(
    @Request() req: any,
    @Query('range') range?: string,
  ) {
    return this.projectsService.getOverviewMetrics(
      req.user.id,
      range,
      req.organizationId,
    );
  }

  @Get('metrics/summary')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMetricsSummary(
    @Request() req: any,
    @Query('range') range?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.projectsService.getMetricsSummary(
      req.user.id,
      range,
      projectId,
      req.organizationId,
    );
  }

  @Get('metrics/logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMetricsLogs(
    @Request() req: any,
    @Query('range') range?: string,
    @Query('projectId') projectId?: string,
  ) {
    return this.projectsService.getMetricsLogs(
      req.user.id,
      range,
      projectId,
      req.organizationId,
    );
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.findOne(req.user.id, id, req.organizationId);
  }

  @Patch(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  update(
    @Request() req: any,
    @Param('id') id: string,
    @Body() updateProjectDto: UpdateProjectDto,
  ) {
    return this.projectsService.update(
      req.user.id,
      id,
      updateProjectDto,
      req.organizationId,
    );
  }

  @Post(':id/stop')
  @RequireRole('OWNER', 'DEVELOPER')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.stop(req.user.id, id, req.organizationId);
  }

  @UseGuards(DeployRateLimitGuard)
  @Post(':id/start')
  @RequireRole('OWNER', 'DEVELOPER')
  start(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.start(req.user.id, id, req.organizationId);
  }

  @UseGuards(DeployRateLimitGuard)
  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.restart(req.user.id, id, req.organizationId);
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.remove(req.user.id, id, req.organizationId);
  }

  @Post(':id/env')
  @RequireRole('OWNER', 'DEVELOPER')
  addEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Body()
    body: {
      key: string;
      value: string;
      isSecret?: boolean;
      environment?: string;
    },
  ) {
    return this.projectsService.addOrUpdateEnvVar(
      req.user.id,
      id,
      body.key,
      body.value,
      body.isSecret,
      body.environment,
      req.organizationId,
    );
  }

  @Delete(':id/env/:key')
  @RequireRole('OWNER', 'DEVELOPER')
  removeEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Param('key') key: string,
  ) {
    return this.projectsService.removeEnvVar(
      req.user.id,
      id,
      key,
      req.organizationId,
    );
  }

  @Post(':id/link-service')
  @RequireRole('OWNER', 'DEVELOPER')
  linkService(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { targetProjectId: string },
  ) {
    return this.projectsService.linkBackendService(
      req.user.id,
      id,
      body.targetProjectId,
      req.organizationId,
    );
  }
}
