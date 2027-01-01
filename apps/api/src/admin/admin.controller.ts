import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ActivityService } from '../activity/activity.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PlatformBackupService } from '../common/backup/platform-backup.service';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import {
  AdminUpdatePlanDto,
  AdminUpdateProjectDto,
  AdminUpdateSubscriptionDto,
  AdminUpdateSupportTicketDto,
  AdminUpsertPlanDto,
  CreateAnnouncementDto,
  RestorePlatformBackupDto,
  UpdateAnnouncementDto,
  UpdateSystemConfigDto,
  UpdateUserStatusDto,
  VerifyPlatformBackupDto,
} from './dto/admin.dto';

@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin')
export class AdminController {
  private readonly logger = new Logger(AdminController.name);

  constructor(
    private readonly adminService: AdminService,
    private readonly platformBackupService: PlatformBackupService,
    private readonly activity: ActivityService,
  ) {}

  @Get('overview')
  getOverview() {
    return this.adminService.getOverview();
  }

  @Get('resources')
  getResources() {
    return this.adminService.getPlatformResources();
  }

  @Get('health')
  getServiceHealth() {
    return this.adminService.getServiceHealth();
  }

  // User Management
  @Get('users')
  listUsers(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listUsers(
      search,
      status,
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Patch('users/:id/status')
  updateUserStatus(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateUserStatusDto,
  ) {
    return this.adminService.updateUserStatus(
      req.user.id,
      req.user.email,
      id,
      dto.status,
    );
  }

  @Patch('users/:id/verify')
  verifyUserEmail(@Request() req: any, @Param('id') id: string) {
    return this.adminService.verifyUserEmail(req.user.id, req.user.email, id);
  }

  // Project Oversight
  @Get('projects')
  listProjects(
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listProjects(
      search,
      status,
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Patch('projects/:id/status')
  updateProjectOversight(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AdminUpdateProjectDto,
  ) {
    return this.adminService.updateProjectOversight(
      req.user.id,
      req.user.email,
      id,
      dto,
    );
  }

  // Plans & Subscriptions
  @Get('plans')
  listPlans() {
    return this.adminService.listPlans();
  }

  @Post('plans')
  createPlan(@Request() req: any, @Body() dto: AdminUpsertPlanDto) {
    return this.adminService.createPlan(req.user.id, req.user.email, dto);
  }

  @Patch('plans/:id')
  updatePlan(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AdminUpdatePlanDto,
  ) {
    return this.adminService.updatePlan(req.user.id, req.user.email, id, dto);
  }

  @Get('subscriptions')
  listSubscriptions(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listSubscriptions(
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Patch('subscriptions/:id')
  updateSubscription(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AdminUpdateSubscriptionDto,
  ) {
    return this.adminService.updateSubscription(
      req.user.id,
      req.user.email,
      id,
      dto,
    );
  }

  // Support Tickets
  @Get('support')
  listSupport(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listSupportTickets(
      status,
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Patch('support/:id')
  updateSupportTicket(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: AdminUpdateSupportTicketDto,
  ) {
    return this.adminService.updateSupportTicket(
      req.user.id,
      req.user.email,
      id,
      dto,
    );
  }

  // Audit Logs
  @Get('audit-logs')
  listAuditLogs(
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminService.listAuditLogs({
      category,
      search,
      limit: limit ? Number(limit) : undefined,
    });
  }

  // System Settings
  @Get('settings')
  getSettings() {
    return this.adminService.getSystemConfig();
  }

  @Patch('settings')
  updateSettings(@Request() req: any, @Body() dto: UpdateSystemConfigDto) {
    return this.adminService.updateSystemConfig(
      req.user.id,
      req.user.email,
      dto,
    );
  }

  // Platform Announcements
  @Get('announcements')
  listAnnouncements() {
    return this.adminService.listAnnouncements();
  }

  @Post('announcements')
  createAnnouncement(@Request() req: any, @Body() dto: CreateAnnouncementDto) {
    return this.adminService.createAnnouncement(
      req.user.id,
      req.user.email,
      dto,
    );
  }

  @Patch('announcements/:id')
  updateAnnouncement(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.adminService.updateAnnouncement(
      req.user.id,
      req.user.email,
      id,
      dto,
    );
  }

  @Delete('announcements/:id')
  deleteAnnouncement(@Request() req: any, @Param('id') id: string) {
    return this.adminService.deleteAnnouncement(
      req.user.id,
      req.user.email,
      id,
    );
  }

  // Reports & Analytics
  @Get('reports')
  generateReport(@Request() req: any, @Query('type') type?: string) {
    return this.adminService.generateReport(req.user.id, req.user.email, type);
  }

  @Get('reports/export')
  async exportReport(
    @Request() req: any,
    @Res() res: Response,
    @Query('type') type?: string,
  ) {
    const csv = await this.adminService.exportReportCsv(
      req.user.id,
      req.user.email,
      type,
    );
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="semay-admin-report-${stamp}.csv"`,
    );
    res.send(csv);
  }

  // Disaster Recovery Backups
  @Get('backups')
  listBackups() {
    return this.platformBackupService.listBackups();
  }

  @Post('backups')
  async createBackup(@Request() req: any) {
    const res = await this.platformBackupService.backupNow();
    await this.activity.recordAudit({
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      category: 'admin',
      action: 'PLATFORM_BACKUP_CREATED',
      title: 'Platform DB backup created',
      subtitle: `${res.key} (${res.sizeMb} MB)`,
    });
    return res;
  }

  @Post('backups/verify')
  async verifyBackup(
    @Request() req: any,
    @Body() dto: VerifyPlatformBackupDto,
  ) {
    const result = await this.platformBackupService.verifyBackup(dto.key);
    await this.activity.recordAudit({
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      category: 'admin',
      action: result.valid
        ? 'PLATFORM_BACKUP_VERIFIED'
        : 'PLATFORM_BACKUP_VERIFY_FAILED',
      title: result.valid
        ? 'Platform DB backup integrity verified'
        : 'Platform DB backup failed integrity verification',
      subtitle: `${dto.key} (${result.sha256.slice(0, 12)}...)`,
    });
    return result;
  }

  @Post('backups/restore')
  async restoreBackup(
    @Request() req: any,
    @Body() dto: RestorePlatformBackupDto,
  ) {
    if (dto.confirm !== 'RESTORE') {
      throw new BadRequestException('Confirmation "RESTORE" is required.');
    }
    const result = await this.platformBackupService.restoreBackup(dto.key);
    this.logger.warn(
      `[AUDIT] PLATFORM_DB_RESTORE by superadmin=${req.user.id} key=${dto.key} bytes=${result.bytes}`,
    );
    await this.activity.recordAudit({
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      category: 'admin',
      action: 'PLATFORM_DB_RESTORED',
      title: 'Platform DB restored from snapshot',
      subtitle: `${dto.key} (${result.bytes} bytes)`,
    });
    return result;
  }
}
