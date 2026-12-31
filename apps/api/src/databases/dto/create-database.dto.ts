import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateDatabaseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(63)
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{1,62}$/, {
    message:
      'name must be 2-63 characters: letters, numbers, hyphens or underscores',
  })
  name: string;

  @IsString()
  @IsIn(['POSTGRES', 'REDIS', 'MYSQL', 'MONGODB'])
  type: 'POSTGRES' | 'REDIS' | 'MYSQL' | 'MONGODB';

  @IsString()
  @IsOptional()
  @MaxLength(16)
  engineVersion?: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  region?: string;

  @IsNumber()
  @Min(0.1)
  @Max(16)
  @IsOptional()
  cpuLimit?: number;

  @IsNumber()
  @Min(128)
  @Max(65536)
  @IsOptional()
  memoryLimitMb?: number;

  @IsBoolean()
  @IsOptional()
  publicAccess?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(4096)
  ipWhitelist?: string;
}

export class UpdateDatabaseResourcesDto {
  @IsNumber()
  @Min(0.1)
  @Max(16)
  @IsOptional()
  cpuLimit?: number;

  @IsNumber()
  @Min(128)
  @Max(65536)
  @IsOptional()
  memoryLimitMb?: number;
}
