import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './common/prisma/prisma.module';
import { EncryptionModule } from './common/crypto/encryption.module';
import { UsersModule } from './users/users.module';
import { AuthModule } from './auth/auth.module';
import { EmailModule } from './common/email/email.module';
import { ProjectsModule } from './projects/projects.module';
import { GithubModule } from './github/github.module';
import { DatabasesModule } from './databases/databases.module';
import { DeploymentsModule } from './deployments/deployments.module';
import { StorageModule } from './storage/storage.module';
import { DomainsModule } from './domains/domains.module';
import { BillingModule } from './billing/billing.module';
import { OrganizationsModule } from './organizations/organizations.module';
import { AdminModule } from './admin/admin.module';
import { ActivityModule } from './activity/activity.module';
import { PlatformModule } from './platform/platform.module';
import {
  extractRequestMeta,
  runWithRequestMeta,
} from './common/util/request-meta.util';
import { MaintenanceInterceptor } from './common/interceptors/maintenance.interceptor';
import { OpsService } from './common/ops/ops.service';
import { ErrorRecordingFilter, OpsController } from './common/ops/ops.controller';

function resolveBullConnection() {
  const rawUrl = process.env.REDIS_URL?.trim();
  const rawHost = process.env.REDIS_HOST?.trim();
  const urlCandidate =
    rawUrl ||
    (rawHost && /^rediss?:\/\//i.test(rawHost) ? rawHost : undefined);

  if (urlCandidate) {
    try {
      const parsed = new URL(urlCandidate);
      const isTls = parsed.protocol === 'rediss:';
      return {
        host: parsed.hostname || 'localhost',
        port: Number(
          parsed.port || process.env.REDIS_PORT || (isTls ? 6379 : 6379),
        ),
        ...(parsed.username
          ? { username: decodeURIComponent(parsed.username) }
          : {}),
        ...(parsed.password
          ? { password: decodeURIComponent(parsed.password) }
          : process.env.REDIS_PASSWORD
            ? { password: process.env.REDIS_PASSWORD }
            : {}),
        ...(isTls ? { tls: {} } : {}),
      };
    } catch {
      // Fall back to explicit host/port parsing below
    }
  }

  return {
    host: (rawHost || 'localhost').replace(/^rediss?:\/\//i, '').split(':')[0],
    port: Number(process.env.REDIS_PORT || 6381),
    ...(process.env.REDIS_PASSWORD
      ? { password: process.env.REDIS_PASSWORD }
      : {}),
  };
}

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env', '/etc/secrets/.env'],
    }),
    BullModule.forRoot({
      connection: resolveBullConnection(),
    }),
    PrismaModule,
    EncryptionModule,
    UsersModule,
    AuthModule,
    EmailModule,
    ProjectsModule,
    GithubModule,
    DatabasesModule,
    DeploymentsModule,
    StorageModule,
    DomainsModule,
    BillingModule,
    OrganizationsModule,
    AdminModule,
    ActivityModule,
    PlatformModule,
  ],
  controllers: [AppController, OpsController],
  providers: [
    AppService,
    OpsService,
    { provide: APP_FILTER, useClass: ErrorRecordingFilter },
    {
      provide: APP_INTERCEPTOR,
      useClass: MaintenanceInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply((req: any, _res: any, next: () => void) => {
        runWithRequestMeta(extractRequestMeta(req), next);
      })
      .forRoutes('*');
  }
}
