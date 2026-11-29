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
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@UseGuards(JwtAuthGuard)
@Controller('databases')
export class DatabasesController {
  constructor(private readonly databasesService: DatabasesService) {}

  @Post()
  create(@Request() req: any, @Body() dto: CreateDatabaseDto) {
    return this.databasesService.create(req.user.id, dto);
  }

  @Get()
  findAll(@Request() req: any) {
    return this.databasesService.findAll(req.user.id);
  }

  @Get(':id')
  findOne(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.findOne(req.user.id, id);
  }

  @Get(':id/metrics')
  getMetrics(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.getMetrics(req.user.id, id);
  }

  @Post(':id/start')
  start(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'start');
  }

  @Post(':id/stop')
  stop(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'stop');
  }

  @Post(':id/restart')
  restart(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.controlContainer(req.user.id, id, 'restart');
  }

  @Post(':id/backup')
  backup(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.createBackup(req.user.id, id);
  }

  @Post(':id/backups/:backupId/restore')
  restoreBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.restoreBackup(req.user.id, id, backupId);
  }

  @Delete(':id/backups/:backupId')
  deleteBackup(
    @Request() req: any,
    @Param('id') id: string,
    @Param('backupId') backupId: string,
  ) {
    return this.databasesService.deleteBackup(req.user.id, id, backupId);
  }

  @Patch(':id/access')
  updateAccess(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { ipWhitelist: string },
  ) {
    return this.databasesService.updateAccess(req.user.id, id, body.ipWhitelist);
  }

  @Patch(':id/resources')
  updateResources(
    @Request() req: any,
    @Param('id') id: string,
    @Body() body: { cpuLimit?: number; memoryLimitMb?: number },
  ) {
    return this.databasesService.updateResources(req.user.id, id, body.cpuLimit, body.memoryLimitMb);
  }

  @Post(':id/attach')
  attachToProject(@Request() req: any, @Param('id') id: string, @Body() dto: AttachDatabaseDto) {
    return this.databasesService.attachToProject(req.user.id, id, dto.projectId);
  }

  @Delete(':id')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.remove(req.user.id, id);
  }
}
