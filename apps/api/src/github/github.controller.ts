import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  UseGuards,
  Request,
  Req,
  Query,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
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

  @UseGuards(JwtAuthGuard)
  @Get('detect-monorepo')
  detectMonorepo(
    @Request() req: any,
    @Query('repo') repo: string,
    @Query('branch') branch?: string,
  ) {
    return this.githubService.detectMonorepo(req.user.id, repo || '', branch);
  }

  @Post('webhook')
  handleWebhook(
    @Headers('x-github-event') event: string = 'push',
    @Headers('x-hub-signature-256') signature: string | undefined,
    @Headers('x-github-delivery') deliveryId: string | undefined,
    @Body() payload: any,
    @Req() req: RawBodyRequest<ExpressRequest>,
  ) {
    return this.githubService.handleWebhook(
      event,
      payload,
      signature,
      req?.rawBody,
      deliveryId,
    );
  }
}
