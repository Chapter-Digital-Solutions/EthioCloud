import { IsString, IsOptional, IsIn, IsNumber } from 'class-validator';

export class UpdateProjectDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  framework?: string;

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
}
