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
import { CreateDatabaseDto } from './dto/create-database.dto';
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
    return this.databasesService.create(req.user.id, dto);
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(@Request() req: any) {
    return this.databasesService.findAll(req.user.id);
  }

  @Get(':id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.findOne(req.user.id, id);
  }

  @Get(':id/metrics')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMetrics(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.getMetrics(req.user.id, id);
  }

  @Post(':id/start')
  @RequireRole('OWNER', 'DEVELOPER')
  start(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'start');
  }

  @Post(':id/stop')
  @RequireRole('OWNER', 'DEVELOPER')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'stop');
  }

  @Post(':id/restart')
  @RequireRole('OWNER', 'DEVELOPER')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'restart');
  }

  @Post(':id/backup')
  @RequireRole('OWNER', 'DEVELOPER')
  backup(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.createBackup(req.user.id, id);
  }

  @Post(':id/backups/:backupId/restore')
  @RequireRole('OWNER', 'DEVELOPER')
  restoreBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.restoreBackup(req.user.id, id, backupId);
  }

  @Delete(':id/backups/:backupId')
  @RequireRole('OWNER', 'DEVELOPER')
  deleteBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.deleteBackup(req.user.id, id, backupId);
  }

  @Patch(':id/access')
  @RequireRole('OWNER', 'DEVELOPER')
  updateAccess(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: UpdateDatabaseAccessDto,
  ) {
    return this.databasesService.updateAccess(req.user.id, id, body);
  }

  @Patch(':id/resources')
  @RequireRole('OWNER', 'DEVELOPER')
  updateResources(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { cpuLimit?: number; memoryLimitMb?: number },
  ) {
    return this.databasesService.updateResources(
      req.user.id,
      id,
      body.cpuLimit,
      body.memoryLimitMb,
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
    );
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.remove(req.user.id, id);
  }
}
