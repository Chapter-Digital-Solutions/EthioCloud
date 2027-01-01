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
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../auth/guards/org-role.guard';
import { DomainsService } from './domains.service';

class AddDomainDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(253)
  domain: string;
}

class RedirectDomainDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  targetDomain: string;

  @IsOptional()
  @IsInt()
  @IsIn([301, 302])
  statusCode?: number;
}

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('domains')
export class DomainsController {
  constructor(private readonly domainsService: DomainsService) {}

  @Get('tls-status')
  @RequireRole('OWNER', 'DEVELOPER', 'VIEWER')
  getTlsStatus() {
    return this.domainsService.getTlsStatus();
  }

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

  @Post(':id/sync')
  @RequireRole('OWNER', 'DEVELOPER')
  syncDomainRoute(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.syncDomainRoute(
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

  @Delete(':id/redirect')
  @RequireRole('OWNER', 'DEVELOPER')
  clearRedirect(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.clearRedirect(
      req.user.id,
      id,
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
