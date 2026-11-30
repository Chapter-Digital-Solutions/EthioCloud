import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { DeploymentsService } from './deployments.service';
import { DeploymentsController } from './deployments.controller';
import { AppRunnerService } from './app-runner.service';
import { DeploymentsProcessor } from './deployments.processor';
import { DeploymentsGateway } from './deployments.gateway';

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'builds',
    }),
  ],
  controllers: [DeploymentsController],
  providers: [
    DeploymentsService,
    AppRunnerService,
    DeploymentsProcessor,
    DeploymentsGateway,
  ],
  exports: [DeploymentsService, AppRunnerService],
})
export class DeploymentsModule {}
