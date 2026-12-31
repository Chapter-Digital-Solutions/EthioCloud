import {
  ArgumentsHost, Body, Catch, Controller, ExceptionFilter, Get, HttpException, Post, Res, UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { OpsService } from './ops.service';
import { AuthRateLimitGuard } from '../../auth/guards/rate-limit.guard';

@Controller()
export class OpsController {
  constructor(private readonly ops: OpsService) {}

  @Get('health/ready')
  async healthReady(@Res() res: Response) {
    const result = await this.ops.healthReady();
    return res.status(result.status === 'down' ? 503 : 200).json(result);
  }

  @Get('status')
  status() {
    return this.ops.statusHistory();
  }

  @Post('report-abuse')
  @UseGuards(AuthRateLimitGuard)
  reportAbuse(@Body() body: any) {
    return this.ops.reportAbuse(body);
  }
}

/** Records 5xx errors (grouped, sanitized) without changing responses. */
@Catch()
export class ErrorRecordingFilter implements ExceptionFilter {
  constructor(private readonly ops: OpsService) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<any>();
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) {
      void this.ops.recordError(exception, String(req?.originalUrl || req?.url || '').split('?')[0], status);
    }
    const body = exception instanceof HttpException
      ? exception.getResponse()
      : { statusCode: 500, message: 'Internal server error' };
    res.status(status).json(
      typeof body === 'string' ? { statusCode: status, message: body } : body,
    );
  }
}
