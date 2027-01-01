import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { JwtAuthGuard } from '../guards/jwt-auth.guard';
import { OrgRoleGuard, RequireRole } from '../guards/org-role.guard';
import { ApiKeysService } from './api-keys.service';

class CreateApiKeyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  scopes: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  expiresInDays?: number | null;
}

@UseGuards(JwtAuthGuard, OrgRoleGuard)
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Post()
  @RequireRole('OWNER', 'DEVELOPER')
  create(@Request() req: any, @Body() dto: CreateApiKeyDto) {
    return this.apiKeysService.createKey(
      req.organizationId,
      req.user.id,
      dto.name,
      dto.scopes,
      dto.expiresInDays,
    );
  }

  @Get()
  @RequireRole('OWNER', 'DEVELOPER')
  list(@Request() req: any) {
    return this.apiKeysService.listKeys(req.organizationId);
  }

  @Delete(':id')
  @RequireRole('OWNER', 'DEVELOPER')
  revoke(@Request() req: any, @Param('id') id: string) {
    return this.apiKeysService.revokeKey(req.organizationId, id, req.user.id);
  }
}
