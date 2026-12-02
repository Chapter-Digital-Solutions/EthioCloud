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

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  @RequireRole('OWNER', 'DEVELOPER')
  create(@Request() req: any, @Body() createProjectDto: CreateProjectDto) {
    return this.projectsService.create(req.user.id, createProjectDto);
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(@Request() req: any) {
    return this.projectsService.findAll(req.user.id);
  }

  @Get('metrics/overview')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOverviewMetrics(
    @Request() req: any,
    @Query('range') range?: string,
  ) {
    return this.projectsService.getOverviewMetrics(req.user.id, range);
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
    );
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.findOne(req.user.id, id);
  }

  @Patch(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  update(
    @Request() req: any,
    @Param('id') id: string,
    @Body() updateProjectDto: UpdateProjectDto,
  ) {
    return this.projectsService.update(req.user.id, id, updateProjectDto);
  }

  @Post(':id/stop')
  @RequireRole('OWNER', 'DEVELOPER')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.stop(req.user.id, id);
  }

  @Post(':id/start')
  @RequireRole('OWNER', 'DEVELOPER')
  start(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.start(req.user.id, id);
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.restart(req.user.id, id);
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.remove(req.user.id, id);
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
    );
  }

  @Delete(':id/env/:key')
  @RequireRole('OWNER', 'DEVELOPER')
  removeEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Param('key') key: string,
  ) {
    return this.projectsService.removeEnvVar(req.user.id, id, key);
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
    );
  }
}
