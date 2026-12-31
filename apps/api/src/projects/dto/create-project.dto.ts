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
  MaxLength,
  Matches,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

class EnvVarDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(/^[A-Za-z_][A-Za-z0-9_]*$/, {
    message: 'Environment variable key must be a valid identifier',
  })
  key: string;

  @IsString()
  @MaxLength(65536)
  value: string;

  @IsString()
  @IsOptional()
  @IsIn(['ALL', 'DEVELOPMENT', 'PREVIEW', 'PRODUCTION'])
  environment?: string;
}

export class CreateProjectDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(63)
  @Matches(/^[a-z0-9][a-z0-9-]{1,62}$/, {
    message:
      'Project name must be lowercase letters, numbers and hyphens (used as subdomain)',
  })
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(150)
  displayName?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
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
  @MaxLength(500)
  repositoryUrl?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  repositoryId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/, {
    message: 'Branch name contains invalid characters',
  })
  branch?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  buildCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  installCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  startCommand?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  outputDirectory?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  rootDirectory?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  runtimeVersion?: string;

  @IsNumber()
  @IsOptional()
  @Min(0.1)
  @Max(16)
  cpuLimit?: number;

  @IsNumber()
  @IsOptional()
  @Min(128)
  @Max(32768)
  memoryLimitMb?: number;

  @IsInt()
  @IsOptional()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  healthCheckPath?: string;

  @IsString()
  @IsOptional()
  @IsIn(['unless-stopped', 'on-failure', 'always', 'no'])
  restartPolicy?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  databaseId?: string;

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(20)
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
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => EnvVarDto)
  envVars?: EnvVarDto[];
}
