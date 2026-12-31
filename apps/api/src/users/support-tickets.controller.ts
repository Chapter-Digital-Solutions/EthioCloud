import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { SupportTicketsService } from './support-tickets.service';

class CreateSupportTicketDto {
  @IsString() @MinLength(3) @MaxLength(200) subject: string;
  @IsString() @MinLength(10) @MaxLength(4000) description: string;
  @IsOptional() @IsString() @MaxLength(100) deploymentId?: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']) priority?: string;
}

class ReplySupportTicketDto {
  @IsString() @MinLength(1) @MaxLength(4000) body: string;
}

/**
 * Help Desk for the ticket author. Any workspace role (incl. VIEWER) may ask
 * for help, but tickets are private to their author — see the service.
 */
@Controller('support')
@UseGuards(JwtAuthGuard, OrgRoleGuard)
@RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
export class SupportTicketsController {
  constructor(private readonly support: SupportTicketsService) {}

  @Get()
  list(@Req() req: any) {
    return this.support.listOwnTickets(req.user.id);
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreateSupportTicketDto) {
    return this.support.createTicket(req.user.id, req.organizationId, dto);
  }

  @Post(':id/reply')
  reply(@Req() req: any, @Param('id') id: string, @Body() dto: ReplySupportTicketDto) {
    return this.support.replyToTicket(req.user.id, id, dto.body);
  }

  @Post(':id/resolve')
  resolve(@Req() req: any, @Param('id') id: string) {
    return this.support.resolveTicket(req.user.id, id);
  }

  @Post(':id/reopen')
  reopen(@Req() req: any, @Param('id') id: string) {
    return this.support.reopenTicket(req.user.id, id);
  }
}
