import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Body,
  UseGuards,
  Request,
} from '@nestjs/common';
import { IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DomainsService } from './domains.service';

class AddDomainDto {
  @IsString()
  @IsNotEmpty()
  domain: string;
}

class RedirectDomainDto {
  @IsString()
  @IsNotEmpty()
  targetDomain: string;

  @IsOptional()
  @IsInt()
  statusCode?: number;
}

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('domains')
export class DomainsController {
  constructor(private readonly domainsService: DomainsService) {}

  @Get()
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findAll(@Request() req: any) {
    return this.domainsService.findAllForUser(req.user.id, req.organizationId);
  }

  @Get('project/:projectId')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  findForProject(@Request() req: any, @Param('projectId') projectId: string) {
    return this.domainsService.findForProject(
      req.user.id,
      projectId,
      req.organizationId,
    );
  }

  @Post('project/:projectId')
  @RequireRole('OWNER', 'DEVELOPER')
  addDomain(
    @Request() req: any,
    @Param('projectId') projectId: string,
    @Body() dto: AddDomainDto,
  ) {
    return this.domainsService.addDomain(
      req.user.id,
      projectId,
      dto.domain,
      req.organizationId,
    );
  }

  @Post(':id/verify')
  @RequireRole('OWNER', 'DEVELOPER')
  verifyDomain(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.verifyDomain(
      req.user.id,
      id,
      req.organizationId,
    );
  }

  @Post(':id/redirect')
  @RequireRole('OWNER', 'DEVELOPER')
  setRedirect(
    @Request() req: any,
    @Param('id') id: string,
    @Body() dto: RedirectDomainDto,
  ) {
    return this.domainsService.setRedirect(
      req.user.id,
      id,
      dto.targetDomain,
      dto.statusCode,
      req.organizationId,
    );
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  removeDomain(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.removeDomain(
      req.user.id,
      id,
      req.organizationId,
    );
  }
}
