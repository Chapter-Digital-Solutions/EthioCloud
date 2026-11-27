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
import { IsNotEmpty, IsString } from 'class-validator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { DomainsService } from './domains.service';

class AddDomainDto {
  @IsString()
  @IsNotEmpty()
  domain: string;
}

@UseGuards(JwtAuthGuard)
@Controller('domains')
export class DomainsController {
  constructor(private readonly domainsService: DomainsService) {}

  @Get()
  findAll(@Request() req: any) {
    return this.domainsService.findAllForUser(req.user.id);
  }

  @Get('project/:projectId')
  findForProject(@Request() req: any, @Param('projectId') projectId: string) {
    return this.domainsService.findForProject(req.user.id, projectId);
  }

  @Post('project/:projectId')
  addDomain(
    @Request() req: any,
    @Param('projectId') projectId: string,
    @Body() dto: AddDomainDto,
  ) {
    return this.domainsService.addDomain(req.user.id, projectId, dto.domain);
  }

  @Post(':id/verify')
  verifyDomain(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.verifyDomain(req.user.id, id);
  }

  @Delete(':id')
  removeDomain(@Request() req: any, @Param('id') id: string) {
    return this.domainsService.removeDomain(req.user.id, id);
  }
}
