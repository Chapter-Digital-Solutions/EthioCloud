import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { PlatformService } from './platform.service';

/**
 * Public feature-flag evaluation for deployed apps.
 * Apps call GET /api/v1/public/toggles/:projectId?identifier=<user-id-or-email>
 * and get back the evaluated on/off state for every toggle in that project.
 * No login is needed because deployed apps call this at runtime.
 */
@Controller('public/toggles')
export class PublicTogglesController {
  constructor(private readonly platform: PlatformService) {}

  @Get(':projectId')
  @Header('Access-Control-Allow-Origin', '*')
  @Header('Cache-Control', 'no-store')
  evaluate(
    @Param('projectId') projectId: string,
    @Query('identifier') identifier?: string,
  ) {
    return this.platform.evaluatePublicToggles(projectId, identifier);
  }
}
