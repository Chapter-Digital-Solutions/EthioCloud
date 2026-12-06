import { Body, Controller, Headers, HttpCode, Ip, Post } from '@nestjs/common';
import { IsNumber, IsOptional, IsString } from 'class-validator';
import { ProjectInsightsService } from './project-insights.service';

class CollectPageViewDto {
  @IsString()
  projectId: string;

  @IsOptional()
  @IsString()
  path?: string;

  @IsOptional()
  @IsString()
  referrer?: string;

  @IsOptional()
  @IsString()
  country?: string;
}

class CollectWebVitalDto {
  @IsString()
  projectId: string;

  @IsOptional()
  @IsString()
  path?: string;

  @IsOptional()
  @IsNumber()
  lcp?: number;

  @IsOptional()
  @IsNumber()
  cls?: number;

  @IsOptional()
  @IsNumber()
  inp?: number;

  @IsOptional()
  @IsNumber()
  fcp?: number;

  @IsOptional()
  @IsNumber()
  ttfb?: number;

  @IsOptional()
  @IsString()
  device?: string;
}

@Controller('telemetry')
export class TelemetryController {
  constructor(private readonly insights: ProjectInsightsService) {}

  @Post('pageview')
  @HttpCode(202)
  async collectPageView(
    @Body() dto: CollectPageViewDto,
    @Ip() ip: string,
    @Headers('user-agent') userAgent?: string,
    @Headers('cf-ipcountry') cfCountry?: string,
  ) {
    await this.insights.recordPageView({
      projectId: dto.projectId,
      path: dto.path,
      referrer: dto.referrer,
      country: dto.country || cfCountry || 'ET',
      ip,
      userAgent,
    });
    return { accepted: true };
  }

  @Post('vitals')
  @HttpCode(202)
  async collectVitals(@Body() dto: CollectWebVitalDto) {
    await this.insights.recordWebVital(dto);
    return { accepted: true };
  }
}
