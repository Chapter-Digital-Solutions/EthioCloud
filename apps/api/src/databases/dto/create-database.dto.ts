import {
  IsString,
  IsNotEmpty,
  IsIn,
  IsOptional,
  IsNumber,
} from 'class-validator';

export class CreateDatabaseDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsIn(['POSTGRES', 'REDIS', 'MYSQL', 'MONGODB'])
  type: 'POSTGRES' | 'REDIS' | 'MYSQL' | 'MONGODB';

  @IsNumber()
  @IsOptional()
  cpuLimit?: number;

  @IsNumber()
  @IsOptional()
  memoryLimitMb?: number;

  @IsString()
  @IsOptional()
  ipWhitelist?: string;
}
