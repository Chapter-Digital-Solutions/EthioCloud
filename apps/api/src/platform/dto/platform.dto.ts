import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class RunQualityCheckDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @IsString()
  @IsIn(['TYPECHECK', 'LINT', 'UNIT_TESTS'])
  checkType: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  branch?: string;
}

export class SampleTraceDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  path?: string;

  @IsString()
  @IsOptional()
  @IsIn(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'])
  method?: string;
}

export class CreateToggleDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  key: string;

  @IsString()
  @IsOptional()
  @MaxLength(300)
  description?: string;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  rolloutPercent?: number;

  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(254, { each: true })
  @IsOptional()
  targetEmails?: string[];
}

export class UpdateToggleDto {
  @IsString()
  @IsOptional()
  @MaxLength(300)
  description?: string;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsInt()
  @Min(0)
  @Max(100)
  @IsOptional()
  rolloutPercent?: number;

  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(254, { each: true })
  @IsOptional()
  targetEmails?: string[];
}

export class DiagnoseDeploymentDto {
  @IsString()
  @IsNotEmpty()
  deploymentId: string;
}

export class CopilotChatDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  message: string;

  @IsString()
  @IsOptional()
  @IsIn(['diagnose'])
  action?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  deploymentId?: string;
}

export class RunSecurityScanDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;
}

export class TestModelRouterDto {
  @IsString()
  @IsOptional()
  @MaxLength(4000)
  prompt?: string;

  @IsString()
  @IsOptional()
  @MaxLength(80)
  provider?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  model?: string;

  @IsBoolean()
  @IsOptional()
  simulateFallback?: boolean;

  @IsBoolean()
  @IsOptional()
  forceFailPrimary?: boolean;
}

export class CreatePodDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @IsOptional()
  @Matches(/^[a-z0-9][a-z0-9._:/-]{0,100}$/i, {
    message: 'Invalid container runtime image name.',
  })
  runtime?: string;

  @IsInt()
  @Min(10)
  @Max(1440)
  @IsOptional()
  ttlMinutes?: number;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  volumeId?: string;

  @IsString()
  @IsOptional()
  @Matches(/^\/[a-zA-Z0-9._/-]{1,180}$/, {
    message: 'mountPath must be an absolute container path like /data.',
  })
  mountPath?: string;
}

export class CreateVolumeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  sizeGb?: number;

  @IsString()
  @IsOptional()
  @Matches(/^\/[a-zA-Z0-9._/-]{1,180}$/, {
    message: 'mountPath must be an absolute container path like /data.',
  })
  mountPath?: string;
}

export class CreateWorkerDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  command: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  volumeId?: string;

  @IsString()
  @IsOptional()
  @Matches(/^\/[a-zA-Z0-9._/-]{1,180}$/, {
    message: 'mountPath must be an absolute container path like /data.',
  })
  mountPath?: string;
}

export class AttachVolumeDto {
  @IsString()
  @IsIn(['pod', 'worker', 'project'])
  targetKind: 'pod' | 'worker' | 'project';

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  targetId: string;

  @IsString()
  @IsOptional()
  @Matches(/^\/[a-zA-Z0-9._/-]{1,180}$/, {
    message: 'mountPath must be an absolute container path like /data.',
  })
  mountPath?: string;
}

export class ExecPodDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  command: string;
}

export class ExtendPodDto {
  @IsInt()
  @Min(1)
  @Max(1440)
  minutes: number;
}

export class CreatePipelineDto {
  @IsString()
  @IsOptional()
  @IsIn(['db_backup', 'app_deploy', 'report_export', 'webhook_dispatch'])
  jobType?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  databaseId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  appId?: string;

  @IsString()
  @IsOptional()
  @MaxLength(200)
  imageTag?: string;

  @IsString()
  @IsOptional()
  @MaxLength(60)
  source?: string;

  @IsString()
  @IsOptional()
  @IsIn(['csv', 'json', 'pdf'])
  format?: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  dateFrom?: string;

  @IsString()
  @IsOptional()
  @MaxLength(40)
  dateTo?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  targetUrl?: string;

  @IsString()
  @IsOptional()
  @MaxLength(50000)
  payloadJson?: string;

  @IsBoolean()
  @IsOptional()
  notifyByEmail?: boolean;

  @IsEmail()
  @IsOptional()
  recipientEmail?: string;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  webhookUrl?: string;

  /** 5-field cron in Africa/Addis_Ababa time, e.g. "0 2 * * *". */
  @IsString()
  @IsOptional()
  @MaxLength(120)
  scheduleCron?: string;
}

export class UpdatePipelineScheduleDto {
  /** Cron expression to set, or null/empty to clear the schedule. */
  @IsString()
  @IsOptional()
  @MaxLength(120)
  scheduleCron?: string | null;
}

export class UpsertPrivateLinkDto {
  @IsString()
  @IsNotEmpty()
  projectId: string;

  /** Omit to leave unchanged; send "" or null to clear the webhook. */
  @IsString()
  @IsOptional()
  @MaxLength(500)
  webhookUrl?: string | null;
}

export class AddMediaDomainDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  hostname: string;

  @IsInt()
  @Min(64)
  @Max(8192)
  @IsOptional()
  maxWidth?: number;
}

export class OptimizeMediaDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  imageUrl: string;

  @IsString()
  @IsOptional()
  @MaxLength(10)
  format?: string;
}

export class CreateSupportTicketDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  description: string;

  @IsString()
  @IsOptional()
  @MaxLength(100)
  deploymentId?: string;

  @IsString()
  @IsOptional()
  @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT'])
  priority?: string;
}
