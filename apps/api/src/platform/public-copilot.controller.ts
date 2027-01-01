import { Body, Controller, Post, Req } from '@nestjs/common';
import { PlatformService } from './platform.service';

/**
 * Public Semay Bot chat for visitors who are not logged in.
 * POST /api/v1/public/copilot/chat { message, history? }
 *
 * Intentionally unauthenticated — it is the "Chat with us" widget on
 * public pages. It therefore has NO access to user/workspace data:
 * answers come from the public knowledge base in
 * public-copilot-knowledge.util.ts, or from the Copilot AI chain
 * grounded only in that same public knowledge. Abuse bounds (per-IP
 * rate limit, length caps, global AI caps, no server-side history
 * storage) live in PlatformService.chatPublicCopilot.
 */
@Controller('public/copilot')
export class PublicCopilotController {
  constructor(private readonly platform: PlatformService) {}

  @Post('chat')
  chat(@Req() req: any, @Body() body: any) {
    // req.ip is the socket peer unless Express trust-proxy is configured;
    // never key rate limits on raw x-forwarded-for, which clients spoof.
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    return this.platform.chatPublicCopilot(ip, body || {});
  }
}
