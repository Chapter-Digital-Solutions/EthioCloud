import { Module } from '@nestjs/common';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { PrismaModule } from '../common/prisma/prisma.module';
import { DeploymentsModule } from '../deployments/deployments.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [PrismaModule, DeploymentsModule, BillingModule],
  controllers: [ProjectsController],
  providers: [ProjectsService],
  exports: [ProjectsService],
})
export class ProjectsModule {}
