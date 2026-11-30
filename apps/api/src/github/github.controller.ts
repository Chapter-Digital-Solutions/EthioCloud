import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  UseGuards,
  Request,
  Query,
} from '@nestjs/common';
import { GithubService } from './github.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@Controller('github')
export class GithubController {
  constructor(private readonly githubService: GithubService) {}

  @UseGuards(JwtAuthGuard)
  @Get('repositories')
  getRepositories(@Request() req: any) {
    return this.githubService.getRepositories(req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('branches')
  getBranches(@Request() req: any, @Query('repo') repo: string) {
    return this.githubService.getBranches(req.user.id, repo || '');
  }

  @UseGuards(JwtAuthGuard)
  @Get('detect-framework')
  detectFramework(@Request() req: any, @Query('repo') repo: string) {
    return this.githubService.detectFramework(req.user.id, repo || '');
  }

  @Post('webhook')
  handleWebhook(
    @Headers('x-github-event') event: string = 'push',
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Body() payload: any,
  ) {
    return this.githubService.handleWebhook(event, payload, signature);
  }
}
