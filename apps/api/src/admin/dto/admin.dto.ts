import {
  IsBoolean,
  IsEmail,
  Matches,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateUserStatusDto {
  @IsString()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status: 'ACTIVE' | 'SUSPENDED';
}

export class VerifyPlatformBackupDto {
  @IsString()
  @IsNotEmpty()
  key: string;
}

export class RestorePlatformBackupDto {
  @IsString()
  @IsNotEmpty()
  key: string;

  @IsString()
  @IsIn(['RESTORE'])
  confirm: 'RESTORE';
}

export class AdminUpdateProjectDto {
  @IsString()
  @IsOptional()
  @IsIn(['ACTIVE', 'STOPPED'])
  status?: 'ACTIVE' | 'STOPPED';

  @IsBoolean()
  @IsOptional()
  archived?: boolean;
}

export class AdminUpsertPlanDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  @Matches(/^[a-z0-9][a-z0-9_-]*$/, {
    message:
      'Plan id must be lowercase letters, numbers, hyphens or underscores',
  })
  id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @IsInt()
  @Min(0)
  priceEtb: number;

  @IsInt()
  @Min(-1)
  maxProjects: number;

  @IsInt()
  @Min(128)
  maxMemoryMb: number;

  @IsNumber()
  @Min(0.1)
  maxCpu: number;

  @IsInt()
  @Min(100)
  maxStorageMb: number;

  @IsInt()
  @Min(-1)
  maxDatabases: number;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;
}

export class AdminUpdatePlanDto {
  @IsString()
  @IsOptional()
  @MaxLength(100)
  name?: string;

  @IsInt()
  @Min(0)
  @IsOptional()
  priceEtb?: number;

  @IsInt()
  @Min(-1)
  @IsOptional()
  maxProjects?: number;

  @IsInt()
  @Min(128)
  @IsOptional()
  maxMemoryMb?: number;

  @IsNumber()
  @Min(0.1)
  @IsOptional()
  maxCpu?: number;

  @IsInt()
  @Min(100)
  @IsOptional()
  maxStorageMb?: number;

  @IsInt()
  @Min(-1)
  @IsOptional()
  maxDatabases?: number;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  description?: string;
}

export class AdminUpdateSubscriptionDto {
  @IsString()
  @IsOptional()
  @MaxLength(50)
  planId?: string;

  @IsString()
  @IsOptional()
  @IsIn(['ACTIVE', 'PAST_DUE', 'CANCELLED'])
  status?: 'ACTIVE' | 'PAST_DUE' | 'CANCELLED';
}

export class AdminUpdateSupportTicketDto {
  @IsString()
  @IsIn(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'])
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  resolutionNote?: string;
}

export class CreateAnnouncementDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message: string;

  @IsString()
  @IsOptional()
  @IsIn(['INFO', 'WARNING', 'CRITICAL', 'MAINTENANCE'])
  severity?: 'INFO' | 'WARNING' | 'CRITICAL' | 'MAINTENANCE';

  @IsBoolean()
  @IsOptional()
  active?: boolean;

  @IsDateString()
  @IsOptional()
  startsAt?: string;

  @IsDateString()
  @IsOptional()
  endsAt?: string;
}

export class UpdateAnnouncementDto {
  @IsString()
  @IsOptional()
  @MaxLength(200)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  message?: string;

  @IsString()
  @IsOptional()
  @IsIn(['INFO', 'WARNING', 'CRITICAL', 'MAINTENANCE'])
  severity?: 'INFO' | 'WARNING' | 'CRITICAL' | 'MAINTENANCE';

  @IsBoolean()
  @IsOptional()
  active?: boolean;

  @IsDateString()
  @IsOptional()
  startsAt?: string | null;

  @IsDateString()
  @IsOptional()
  endsAt?: string | null;
}

export class UpdateSystemConfigDto {
  @IsBoolean()
  @IsOptional()
  maintenanceMode?: boolean;

  @IsBoolean()
  @IsOptional()
  signupsEnabled?: boolean;

  @IsBoolean()
  @IsOptional()
  requireEmailVerification?: boolean;

  @IsNumber()
  @Min(0.1)
  @Max(16)
  @IsOptional()
  defaultCpuLimit?: number;

  @IsInt()
  @Min(128)
  @Max(32768)
  @IsOptional()
  defaultMemoryLimitMb?: number;

  @IsEmail()
  @IsOptional()
  @MaxLength(150)
  supportEmail?: string;
}
