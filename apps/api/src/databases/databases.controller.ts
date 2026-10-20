import { Controller, Get, Post, Body, Param, Delete, UseGuards, Request } from '@nestjs/common';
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

  @Post(':id/attach')
  attachToProject(@Request() req: any, @Param('id') id: string, @Body() dto: AttachDatabaseDto) {
    return this.databasesService.attachToProject(req.user.id, id, dto.projectId);
  }

  @Delete(':id')
  remove(@Request() req: any, @Param('id') id: string) {
    return this.databasesService.remove(req.user.id, id);
  }
}
