import { Module } from '@nestjs/common';
import { DeploymentsService } from './deployments.service';
import { DeploymentsController } from './deployments.controller';
import { AppRunnerService } from './app-runner.service';

@Module({
  controllers: [DeploymentsController],
  providers: [DeploymentsService, AppRunnerService],
  exports: [DeploymentsService, AppRunnerService],
})
export class DeploymentsModule {}
