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
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ProjectsService } from './projects.service';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { MAX_ARCHIVE_UPLOAD_BYTES } from '../deployments/archive.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DeployRateLimitGuard } from '../common/guards/deploy-rate-limit.guard';

class EnvVarBodyDto {
  @IsString()
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/, {
    message: 'Environment variable key must be a valid identifier',
  })
  key: string;

  @IsString()
  @MaxLength(32768)
  value: string;

  @IsBoolean()
  @IsOptional()
  isSecret?: boolean;

  @IsString()
  @IsOptional()
  @IsIn(['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'])
  environment?: string;
}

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
  @ArrayMaxSize(20)
  @IsString({ each: true })
  tags: string[];
}

class MonorepoServiceDto {
  @IsString()
  @MaxLength(63)
  @Matches(/^[a-z0-9][a-z0-9-]{1,62}$/, {
    message:
      'Project name must be lowercase letters, numbers and hyphens (used as subdomain)',
  })
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(150)
  displayName?: string;

  @IsString()
  @MaxLength(50)
  framework: string;

  @IsString()
  @IsOptional()
  @IsIn(['BACKEND', 'FRONTEND_STATIC', 'FULLSTACK_SSR', 'DOCKER'])
  appType?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  rootDirectory?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  buildCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  installCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  startCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  outputDirectory?: string;

  @IsString()
  @IsOptional()
  @MaxLength(50)
  runtimeVersion?: string;
}

class CreateMonorepoDto {
  @IsString()
  @MaxLength(500)
  repositoryUrl: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/, {
    message: 'Branch name contains invalid characters',
  })
  branch?: string;

  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => MonorepoServiceDto)
  services: MonorepoServiceDto[];
}

class EnvImportEntryDto {
  @IsString()
  @MaxLength(128)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/, {
    message: 'Environment variable key must be a valid identifier',
  })
  key: string;

  @IsString()
  @MaxLength(32768)
  value: string;
}

class EnvImportDto {
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EnvImportEntryDto)
  entries: EnvImportEntryDto[];

  @IsString()
  @IsOptional()
  @IsIn(['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'])
  environment?: string;
}

class LinkServiceDto {
  @IsString()
  @MaxLength(100)
  targetProjectId: string;
}

class AddTagsDto {
  @IsOptional()
  @IsString()
  tag?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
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

  @UseGuards(DeployRateLimitGuard)
  @Post('monorepo')
  @RequireRole('OWNER', 'DEVELOPER')
  createMonorepo(@Request() req: any, @Body() dto: CreateMonorepoDto) {
    return this.projectsService.createMonorepo(
      req.user.id,
      dto,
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
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.projectsService.findAll(req.user.id, req.organizationId, {
      archived,
      tag,
      tags,
      search,
      status,
      limit,
      offset,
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
  getOverviewMetrics(
    @Request() req: any,
    @Query('range') range?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.projectsService.getOverviewMetrics(
      req.user.id,
      range,
      req.organizationId,
      from,
      to,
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
  @RequireRole('OWNER', 'DEVELOPER')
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
    return this.projectsService.findOne(
      req.user.id,
      id,
      req.organizationId,
      req.orgRole,
    );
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

  // Irreversible cascade delete is owner-only; developers can stop/archive.
  @Delete(':id')
  @RequireRole('OWNER')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.remove(req.user.id, id, req.organizationId);
  }

  @Post(':id/env')
  @RequireRole('OWNER', 'DEVELOPER')
  addEnvVar(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: EnvVarBodyDto,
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

  @Post(':id/webhook-secret/rotate')
  @RequireRole('OWNER', 'DEVELOPER')
  rotateWebhookSecret(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.rotateWebhookSecret(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/env/import')
  @RequireRole('OWNER', 'DEVELOPER')
  importEnv(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: EnvImportDto,
  ) {
    return this.projectsService.importEnvVars(
      req.user.id,
      id,
      body.entries,
      body.environment,
      req.organizationId,
    );
  }

  // Safe export: secret values are never included (see service).
  @Get(':id/env/export')
  @RequireRole('OWNER', 'DEVELOPER')
  exportEnv(@Request() req: any, @Param('id') id: string) {
    return this.projectsService.exportEnvVars(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/link-service')
  @RequireRole('OWNER', 'DEVELOPER')
  linkService(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: LinkServiceDto,
  ) {
    return this.projectsService.linkBackendService(
      req.user.id,
      id,
      body.targetProjectId,
      req.organizationId,
    );
  }
}
