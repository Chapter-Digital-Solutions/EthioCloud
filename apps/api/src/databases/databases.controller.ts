import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Delete,
  UseGuards,
  Request,
} from '@nestjs/common';
import { DatabasesService } from './databases.service';
import {
  CreateDatabaseDto,
  UpdateDatabaseResourcesDto,
} from './dto/create-database.dto';
import { AttachDatabaseDto } from './dto/attach-database.dto';
import { UpdateDatabaseAccessDto } from './dto/update-database-access.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('databases')
export class DatabasesController {
  constructor(private readonly databasesService: DatabasesService) {}

  @Post()
  @RequireRole('OWNER', 'DEVELOPER')
  create(@Request() req: any, @Body() dto: CreateDatabaseDto) {
    return this.databasesService.create(req.user.id, dto, req.organizationId);
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(@Request() req: any) {
    return this.databasesService.findAll(
      req.user.id,
      req.organizationId,
      req.orgRole,
    );
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.findOne(
      req.user.id,
      id,
      req.organizationId,
      req.orgRole,
    );
  }

  @Get(':id/metrics')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMetrics(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.getMetrics(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/start')
  @RequireRole('OWNER', 'DEVELOPER')
  start(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(
      req.user.id,
      id,
      'start',
      req.organizationId,
    );
  }

  @Post(':id/stop')
  @RequireRole('OWNER', 'DEVELOPER')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(
      req.user.id,
      id,
      'stop',
      req.organizationId,
    );
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(
      req.user.id,
      id,
      'restart',
      req.organizationId,
    );
  }

  @Post(':id/backup')
  @RequireRole('OWNER', 'DEVELOPER')
  backup(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.createBackup(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/backups/:backupId/restore')
  @RequireRole('OWNER', 'DEVELOPER')
  restoreBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.restoreBackup(
      req.user.id,
      id,
      backupId,
      req.organizationId,
    );
  }

  @Delete(':id/backups/:backupId')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.deleteBackup(
      req.user.id,
      id,
      backupId,
      req.organizationId,
    );
  }

  @Patch(':id/access')
  @RequireRole('OWNER', 'DEVELOPER')
  updateAccess(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: UpdateDatabaseAccessDto,
  ) {
    return this.databasesService.updateAccess(
      req.user.id,
      id,
      body,
      req.organizationId,
    );
  }

  @Patch(':id/resources')
  @RequireRole('OWNER', 'DEVELOPER')
  updateResources(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: UpdateDatabaseResourcesDto,
  ) {
    return this.databasesService.updateResources(
      req.user.id,
      id,
      body.cpuLimit,
      body.memoryLimitMb,
      req.organizationId,
    );
  }

  @Post(':id/attach')
  @RequireRole('OWNER', 'DEVELOPER')
  attachToProject(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AttachDatabaseDto,
  ) {
    return this.databasesService.attachToProject(
      req.user.id,
      id,
      dto.projectId,
      req.organizationId,
    );
  }

  @Post(':id/detach')
  @RequireRole('OWNER', 'DEVELOPER')
  detachFromProject(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AttachDatabaseDto,
  ) {
    return this.databasesService.detachFromProject(
      req.user.id,
      id,
      dto.projectId,
      req.organizationId,
    );
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.remove(req.user.id, id, req.organizationId);
  }
}
