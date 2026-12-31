import { Body, Controller, Headers, Post } from '@nestjs/common';
import { McpService } from './mcp.service';

@Controller('mcp')
export class McpController {
  constructor(private readonly mcp: McpService) {}

  @Post()
  handle(@Headers('authorization') auth: string | undefined, @Body() body: any) {
    return this.mcp.handle(auth, body);
  }
}
