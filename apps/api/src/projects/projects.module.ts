import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { ProjectInsightsController } from './project-insights.controller';
import { ProjectInsightsService } from './project-insights.service';
import { TelemetryController } from './telemetry.controller';
import { PrismaModule } from '../common/prisma/prisma.module';
import { DeploymentsModule } from '../deployments/deployments.module';
import { BillingModule } from '../billing/billing.module';
import { DatabasesModule } from '../databases/databases.module';

@Module({
  imports: [PrismaModule, DeploymentsModule, BillingModule, DatabasesModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
