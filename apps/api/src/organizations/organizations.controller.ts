import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { IsEmail, IsIn, IsNotEmpty, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  OrgFromParam,
  OrgRoleGuard,
  RequireRole,
  SkipOrgContext,
} from '../auth/guards/org-role.guard';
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

  private resolveScopedOrgId(req: any, paramId: string): string {
    if (req.organizationId && req.organizationId !== paramId) {
      throw new ForbiddenException('Organization context mismatch.');
    }
    return req.organizationId || paramId;
  }

  @Get()
  @SkipOrgContext()
  list(@Request() req: any) {
    return this.orgsService.listForUser(req.user.id);
  }

  @Post()
  @SkipOrgContext()
  create(@Request() req: any, @Body() dto: CreateOrgDto) {
    return this.orgsService.createOrganization(req.user.id, dto.name);
  }

  @Post('invitations/accept')
  @SkipOrgContext()
  acceptInvite(@Request() req: any, @Body() dto: AcceptInviteDto) {
    return this.orgsService.acceptInvitation(req.user.id, dto.token);
  }

  @Get(':id/members')
  @OrgFromParam('id')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getMembers(@Request() req: any, @Param('id') id: string) {
    return this.orgsService.getMembers(
      this.resolveScopedOrgId(req, id),
      req.orgRole,
    );
  }

  @Post(':id/invitations')
  @OrgFromParam('id')
  @RequireRole('OWNER')
  invite(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.orgsService.inviteMember(
      this.resolveScopedOrgId(req, id),
      dto.email,
      dto.role,
    );
  }

  @Delete(':id/invitations/:inviteId')
  @OrgFromParam('id')
  @RequireRole('OWNER')
  revokeInvite(
    @Request() req: any,
    @Param('id') id: string,
    @Param('inviteId') inviteId: string,
  ) {
    return this.orgsService.revokeInvitation(
      this.resolveScopedOrgId(req, id),
      inviteId,
    );
  }

  @Patch(':id/members/:memberId/role')
  @OrgFromParam('id')
  @RequireRole('OWNER')
  updateRole(
    @Request() req: any,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.orgsService.updateMemberRole(
      this.resolveScopedOrgId(req, id),
      memberId,
      dto.role,
    );
  }

  @Delete(':id/members/:memberId')
  @OrgFromParam('id')
  @RequireRole('OWNER')
  removeMember(
    @Request() req: any,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
  ) {
    return this.orgsService.removeMember(
      this.resolveScopedOrgId(req, id),
      memberId,
    );
  }
}
