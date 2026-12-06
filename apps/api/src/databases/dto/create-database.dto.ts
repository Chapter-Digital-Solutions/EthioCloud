import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateDatabaseDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsIn(['POSTGRES', 'REDIS', 'MYSQL', 'MONGODB'])
  type: 'POSTGRES' | 'REDIS' | 'MYSQL' | 'MONGODB';

  @IsString()
  @IsOptional()
  engineVersion?: string;

  @IsString()
  @IsOptional()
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
