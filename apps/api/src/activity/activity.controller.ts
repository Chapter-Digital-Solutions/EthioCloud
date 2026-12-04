import {
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { ActivityService } from './activity.service';

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller()
export class ActivityController {
  constructor(private readonly activityService: ActivityService) {}

  @Get('audit-logs')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listAuditLogs(
    @Request() req: any,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
  ) {
    return this.activityService.listAuditLogs(
      req.user.id,
      req.organizationId,
      category,
      limit ? Number(limit) : 50,
    );
  }

  @Get('notifications')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  listNotifications(
    @Request() req: any,
    @Query('unread') unread?: string,
  ) {
    return this.activityService.listNotifications(
      req.user.id,
      req.organizationId,
      unread === 'true',
    );
  }

  @Patch('notifications/:id/read')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  markRead(@Request() req: any, @Param('id') id: string) {
    return this.activityService.markNotificationRead(req.user.id, id);
  }

  @Post('notifications/read-all')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  markAllRead(@Request() req: any) {
    return this.activityService.markAllNotificationsRead(
      req.user.id,
      req.organizationId,
    );
  }
}
