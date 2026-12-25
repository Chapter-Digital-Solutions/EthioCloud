import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  ValidateNested,
  IsIn,
  IsNumber,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';

class EnvVarDto {
  @IsString()
  @IsNotEmpty()
  key: string;

  @IsString()
  @IsNotEmpty()
  value: string;

  @IsString()
  @IsOptional()
  @IsIn(['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'])
  environment?: string;
}

export class CreateProjectDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsString()
  @IsNotEmpty()
  framework: string;

  @IsString()
  @IsOptional()
  @IsIn([
    'BACKEND',
    'FRONTEND_STATIC',
    'FULLSTACK_SSR',
    'DOCKER',
    'WORKER',
    'CRON_JOB',
  ])
  appType?: string;

  @IsString()
  @IsOptional()
  repositoryUrl?: string;

  @IsString()
  @IsOptional()
  repositoryId?: string;

  @IsString()
  @IsOptional()
  branch?: string;

  @IsString()
  @IsOptional()
  buildCommand?: string;

  @IsString()
  @IsOptional()
  installCommand?: string;

  @IsString()
  @IsOptional()
  startCommand?: string;

  @IsString()
  @IsOptional()
  outputDirectory?: string;

  @IsString()
  @IsOptional()
  rootDirectory?: string;

  @IsString()
  @IsOptional()
  runtimeVersion?: string;

  @IsNumber()
  @IsOptional()
  cpuLimit?: number;

  @IsNumber()
  @IsOptional()
  memoryLimitMb?: number;

  @IsNumber()
  @IsOptional()
  port?: number;

  @IsString()
  @IsOptional()
  healthCheckPath?: string;

  @IsString()
  @IsOptional()
  restartPolicy?: string;

  @IsString()
  @IsOptional()
  databaseId?: string;

  @IsArray()
  @IsOptional()
  @IsString({ each: true })
  tags?: string[];

  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  replicas?: number;

  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  minReplicas?: number;

  @IsInt()
  @Min(1)
  @Max(10)
  @IsOptional()
  maxReplicas?: number;

  @IsArray()
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => EnvVarDto)
  envVars?: EnvVarDto[];
}
