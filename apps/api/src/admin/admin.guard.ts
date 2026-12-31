import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    if (req.user?.apiKeyId) {
      throw new ForbiddenException(
        'API keys cannot access platform administration.',
      );
    }
    if (!req.user || req.user.role !== 'SUPER_ADMIN') {
      throw new ForbiddenException('Platform super admin privileges required.');
    }
    return true;
  }
}
