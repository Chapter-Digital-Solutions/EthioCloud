import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Logger,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformBackupService } from '../common/backup/platform-backup.service';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';

class UpdateUserStatusDto {
  @IsString()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status: 'ACTIVE' | 'SUSPENDED';
}

class RestorePlatformBackupDto {
  @IsString()
  @IsNotEmpty()
  key: string;

  @IsString()
  @IsIn(['RESTORE'])
  confirm: 'RESTORE';
}

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin')
export class AdminController {
  private readonly logger = new Logger(AdminController.name);

  constructor(
    private readonly adminService: AdminService,
    private readonly platformBackupService: PlatformBackupService,
  ) {}

  @Get('overview')
  getOverview() {
    return this.adminService.getOverview();
  }

  @Get('users')
  listUsers() {
    return this.adminService.listUsers();
  }

  @Patch('users/:id/status')
  updateUserStatus(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(req.user.id, id, dto.status);
  }

  @Get('backups')
  listBackups() {
    return this.platformBackupService.listBackups();
  }

  @Post('backups')
  createBackup() {
    return this.platformBackupService.backupNow();
  }

  @Post('backups/restore')
  async restoreBackup(@Request() req: any, @Body() dto: RestorePlatformBackupDto) {
    if (dto.confirm !== 'RESTORE') {
      throw new BadRequestException('Confirmation "RESTORE" is required.');
    }
    const result = await this.platformBackupService.restoreBackup(dto.key);
    this.logger.warn(
      `[AUDIT] PLATFORM_DB_RESTORE by admin=${req.user.id} key=${dto.key} bytes=${result.bytes}`,
    );
    return result;
  }
}
