import { Module } from '@nestjs/common';
import { PrismaModule } from '../common/prisma/prisma.module';
import { PlatformBackupService } from '../common/backup/platform-backup.service';
import { DeploymentsModule } from '../deployments/deployments.module';
import { AppRunnerService } from '../deployments/app-runner.service';
import { DeploymentsService } from '../deployments/deployments.service';
import { AdminController } from './admin.controller';
import {
  ADMIN_APP_RUNNER,
  ADMIN_DEPLOYMENTS,
  AdminService,
} from './admin.service';

@Module({
  imports: [PrismaModule, DeploymentsModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    PlatformBackupService,
    { provide: ADMIN_APP_RUNNER, useExisting: AppRunnerService },
    { provide: ADMIN_DEPLOYMENTS, useExisting: DeploymentsService },
  ],
})
export class AdminModule {}
