import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsIn, IsNotEmpty, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { OrganizationsService } from './organizations.service';

class CreateOrgDto {
  @IsString()
  @IsNotEmpty()
  name: string;
}

class InviteMemberDto {
  @IsEmail()
  email: string;

  @IsString()
  @IsIn(['DEVELOPER', 'VIEWER'])
  role: 'DEVELOPER' | 'VIEWER';
}

class AcceptInviteDto {
  @IsString()
  @IsNotEmpty()
  token: string;
}

class UpdateRoleDto {
  @IsString()
  @IsIn(['OWNER', 'DEVELOPER', 'VIEWER'])
  role: 'OWNER' | 'DEVELOPER' | 'VIEWER';
}

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgsService: OrganizationsService) {}

  @Get()
  list(@Request() req: any) {
    return this.orgsService.listForUser(req.user.id);
  }

  @Post()
  create(@Request() req: any, @Body() dto: CreateOrgDto) {
    return this.orgsService.createOrganization(req.user.id, dto.name);
  }

  @Post('invitations/accept')
  acceptInvite(@Request() req: any, @Body() dto: AcceptInviteDto) {
    return this.orgsService.acceptInvitation(req.user.id, dto.token);
  }

  @Get(':id/members')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMembers(@Param('id') id: string) {
    return this.orgsService.getMembers(id);
  }

  @Post(':id/invitations')
  @RequireRole('OWNER')
  invite(@Param('id') id: string, @Body() dto: InviteMemberDto) {
    return this.orgsService.inviteMember(id, dto.email, dto.role);
  }

  @Delete(':id/invitations/:inviteId')
  @RequireRole('OWNER')
  revokeInvite(@Param('id') id: string, @Param('inviteId') inviteId: string) {
    return this.orgsService.revokeInvitation(id, inviteId);
  }

  @Patch(':id/members/:memberId/role')
  @RequireRole('OWNER')
  updateRole(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.orgsService.updateMemberRole(id, memberId, dto.role);
  }

  @Delete(':id/members/:memberId')
  @RequireRole('OWNER')
  removeMember(@Param('id') id: string, @Param('memberId') memberId: string) {
    return this.orgsService.removeMember(id, memberId);
  }
}
