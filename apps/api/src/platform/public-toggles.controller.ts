import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PlatformService } from './platform.service';

/**
 * Public feature-flag evaluation for deployed apps.
 * Apps call GET /api/v1/public/toggles/:projectId?identifier=<stable-user-id>
 * (or send the identifier in the x-toggle-identifier header from a server)
 * and get back the evaluated on/off state for every toggle in that project.
 *
 * This endpoint is intentionally unauthenticated — browser apps cannot hold
 * a secret — so flag keys/values are public to anyone who knows the
 * projectId, and anyone can probe how a given identifier evaluates. Never
 * encode secrets or unreleased product names in toggle keys. The response
 * therefore carries no project name and does not echo the identifier.
 *
 * Kill-switch speed: responses are cacheable privately for 5 seconds and
 * carry an ETag, so a flip is visible within ~5s plus the app's own poll
 * interval; revalidation with If-None-Match returns 304 when unchanged.
 */
@Controller('public/toggles')
export class PublicTogglesController {
  constructor(private readonly platform: PlatformService) {}

  @Get(':projectId')
  async evaluate(
    @Req() req: any,
    @Res() res: any,
    @Param('projectId') projectId: string,
    @Query('identifier') identifier?: string,
  ) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/.test(projectId || '')) {
      throw new BadRequestException('Invalid projectId.');
    }
    const headerId = req.headers?.['x-toggle-identifier'];
    const who =
      (Array.isArray(headerId) ? headerId[0] : headerId) || identifier;
    const result: any = await this.platform.evaluatePublicToggles(
      projectId,
      who,
      req.ip || req.socket?.remoteAddress,
    );
    const toggles = result?.toggles ?? {};
    const body = {
      projectId: result?.projectId ?? projectId,
      toggles,
      evaluatedAt: new Date().toISOString(),
    };
    // ETag varies by identifier because rollout/targeting are per-identifier.
    const etag = `"${crypto
      .createHash('sha256')
      .update(
        `${body.projectId}:${String(who || '').trim().toLowerCase()}:${JSON.stringify(toggles)}`,
      )
      .digest('hex')
      .slice(0, 32)}"`;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'private, max-age=5');
    res.setHeader('ETag', etag);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (req.headers?.['if-none-match'] === etag) {
      return res.status(304).send();
    }
    return res.status(200).json(body);
  }
}
