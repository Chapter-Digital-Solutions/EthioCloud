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
  UseInterceptors,
  UploadedFile,
  Request,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { MAX_ARCHIVE_UPLOAD_BYTES } from '../deployments/archive.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DeployRateLimitGuard } from '../common/guards/deploy-rate-limit.guard';

class ScaleProjectDto {
  @IsInt()
  @Min(1)
  @Max(10)
  replicas: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  minReplicas?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxReplicas?: number;
}

class UpdateTagsDto {
  @IsArray()
  @IsString({ each: true })
  tags: string[];
}

class AddTagsDto {
  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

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

  @Post('detect-archive')
  @RequireRole('OWNER', 'DEVELOPER')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ARCHIVE_UPLOAD_BYTES },
    }),
  )
  detectArchive(@UploadedFile() file: any) {
    return this.projectsService.inspectArchiveUpload(file);
  }

  @UseGuards(DeployRateLimitGuard)
  @Post('deploy-archive')
  @RequireRole('OWNER', 'DEVELOPER')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ARCHIVE_UPLOAD_BYTES },
    }),
  )
  createFromArchive(
    @Request() req: any,
    @UploadedFile() file: any,
    @Body() body: Record<string, any>,
  ) {
    return this.projectsService.createFromArchive(
      req.user.id,
      file,
      body,
      req.organizationId,
    );
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(
    @Request() req: any,
    @Query('archived') archived?: string,
    @Query('tag') tag?: string,
    @Query('tags') tags?: string,
  ) {
    return this.projectsService.findAll(req.user.id, req.organizationId, {
      archived,
      tag,
      tags,
    });
  }

  @Get('archived')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findArchived(@Request() req: any) {
    return this.projectsService.findArchived(req.user.id, req.organizationId);
  }

  @Get('tags')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listTags(@Request() req: any) {
    return this.projectsService.getWorkspaceTags(
      req.user.id,
      req.organizationId,
    );
  }

  @Get('metrics/overview')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getOverviewMetrics(@Request() req: any, @Query('range') range?: string) {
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

  @Post(':id/archive')
  @RequireRole('OWNER', 'DEVELOPER')
  archive(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.archive(req.user.id, id, req.organizationId);
  }

  @Post(':id/unarchive')
  @RequireRole('OWNER', 'DEVELOPER')
  unarchive(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.unarchive(req.user.id, id, req.organizationId);
  }

  @Patch(':id/tags')
  @RequireRole('OWNER', 'DEVELOPER')
  setTags(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: UpdateTagsDto,
  ) {
    return this.projectsService.setTags(
      req.user.id,
      id,
      body.tags,
      req.organizationId,
    );
  }

  @Post(':id/tags')
  @RequireRole('OWNER', 'DEVELOPER')
  addTags(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: AddTagsDto,
  ) {
    const incoming = [
      ...(body.tag ? [body.tag] : []),
      ...(Array.isArray(body.tags) ? body.tags : []),
    ];
    return this.projectsService.addTags(
      req.user.id,
      id,
      incoming,
      req.organizationId,
    );
  }

  @Delete(':id/tags/:tag')
  @RequireRole('OWNER', 'DEVELOPER')
  removeTag(
    @Request() req: any,
    @Param('id') id: string,
    @Param('tag') tag: string,
  ) {
    return this.projectsService.removeTag(
      req.user.id,
      id,
      tag,
      req.organizationId,
    );
  }

  @Get(':id/scaling')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getScalingStatus(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.getScalingStatus(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @UseGuards(DeployRateLimitGuard)
  @Post(':id/scale')
  @RequireRole('OWNER', 'DEVELOPER')
  scale(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: ScaleProjectDto,
  ) {
    return this.projectsService.scale(
      req.user.id,
      id,
      body,
      req.organizationId,
    );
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
    @Query('environment') environment?: string,
  ) {
    return this.projectsService.removeEnvVar(
      req.user.id,
      id,
      key,
      environment,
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
