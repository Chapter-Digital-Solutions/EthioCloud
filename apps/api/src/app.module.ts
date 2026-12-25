import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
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

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT || 6381),
      },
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
  controllers: [AppController],
  providers: [
    AppService,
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
