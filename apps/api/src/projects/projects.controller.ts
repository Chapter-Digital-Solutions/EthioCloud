import { Controller, Get, Post, Patch, Body, Param, Delete, UseGuards, Request } from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projectsService: ProjectsService) {}

  @Post()
  create(@Request() req: any, @Body() createProjectDto: CreateProjectDto) {
    return this.projectsService.create(req.user.id, createProjectDto);
  }

  @Get()
  findAll(@Request() req: any) {
    return this.projectsService.findAll(req.user.id);
  }

  @Get(':id')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.findOne(req.user.id, id);
  }

  @Patch(':id')
  update(
    @Request() req: any,
    @Param('id') id: string,
    @Body() updateProjectDto: UpdateProjectDto,
  ) {
    return this.projectsService.update(req.user.id, id, updateProjectDto);
  }

  @Post(':id/stop')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.stop(req.user.id, id);
  }

  @Post(':id/start')
  start(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.start(req.user.id, id);
  }

  @Post(':id/restart')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.restart(req.user.id, id);
  }

  @Delete(':id')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.remove(req.user.id, id);
  }

  @Post(':id/env')
  addEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { key: string; value: string; isSecret?: boolean; environment?: string },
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
  removeEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Param('key') key: string,
  ) {
    return this.projectsService.removeEnvVar(req.user.id, id, key);
  }

  @Post(':id/link-service')
  linkService(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { targetProjectId: string },
  ) {
    return this.projectsService.linkBackendService(req.user.id, id, body.targetProjectId);
  }
}
