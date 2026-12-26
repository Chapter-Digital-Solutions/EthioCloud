import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { PrismaService } from '../prisma/prisma.service';

const ALLOWED_WRITE_PREFIXES = [
  '/api/v1/auth',
  '/api/v1/admin',
  '/api/v1/billing/webhooks',
  '/api/v1/github/webhook',
];

@Injectable()
export class MaintenanceInterceptor implements NestInterceptor {
  constructor(@Optional() private readonly prisma?: PrismaService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<any>> {
    const req = context.switchToHttp().getRequest();
    const method = String(req?.method || 'GET').toUpperCase();

    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return next.handle();
    }

    if (req?.user?.role === 'SUPER_ADMIN') {
      return next.handle();
    }

    const rawPath = String(req?.originalUrl || req?.url || '')
      .split('?')[0]
      .toLowerCase();
    if (ALLOWED_WRITE_PREFIXES.some((prefix) => rawPath.startsWith(prefix))) {
      return next.handle();
    }

    const setting = await this.prisma?.systemSetting
      ?.findUnique?.({ where: { key: 'maintenanceMode' } })
      ?.catch(() => null);

    if (setting?.value === true) {
      throw new ServiceUnavailableException(
        'Platform is currently in maintenance mode. Write operations are temporarily paused.',
      );
    }

    return next.handle();
  }
}
