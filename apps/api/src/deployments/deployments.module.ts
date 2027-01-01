import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { JwtModule } from '@nestjs/jwt';
import { DeploymentsService } from './deployments.service';
import { DeploymentsController } from './deployments.controller';
import { AppRunnerService } from './app-runner.service';
import { ArchiveService } from './archive.service';
import { DeploymentsProcessor } from './deployments.processor';
import { DeploymentsGateway } from './deployments.gateway';
import { resolveJwtSecret } from '../common/config/secrets';
import { DatabasesModule } from '../databases/databases.module';
import { DeploymentProtectionService } from './deployment-protection.service';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'builds',
    }),
    JwtModule.registerAsync({
      useFactory: () => ({
        secret: resolveJwtSecret(),
      }),
    }),
    DatabasesModule,
  ],
  controllers: [DeploymentsController],
  providers: [
    DeploymentsService,
    AppRunnerService,
    ArchiveService,
    DeploymentsProcessor,
    DeploymentsGateway,
    DeploymentProtectionService,
  ],
  exports: [
    DeploymentsService,
    AppRunnerService,
    ArchiveService,
    DeploymentProtectionService,
  ],
})
export class DeploymentsModule {}
