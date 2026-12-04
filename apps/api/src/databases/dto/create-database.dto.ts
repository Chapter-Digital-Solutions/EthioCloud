import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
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
  @IsOptional()
  cpuLimit?: number;

  @IsNumber()
  @IsOptional()
  memoryLimitMb?: number;

  @IsBoolean()
  @IsOptional()
  publicAccess?: boolean;

  @IsString()
  @IsOptional()
  ipWhitelist?: string;
}
