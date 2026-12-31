import { Module } from '@nestjs/common';
import { PlatformController, PublicMediaController } from './platform.controller';
import { PublicTogglesController } from './public-toggles.controller';
import { PlatformService } from './platform.service';
import { QualityCheckService } from './quality-check.service';
import { EdgeCacheService } from './edge-cache.service';
import { SecurityScanService } from './security-scan.service';
import { EncryptionModule } from '../common/crypto/encryption.module';
import { DatabasesModule } from '../databases/databases.module';
import { DeploymentsModule } from '../deployments/deployments.module';
import { DeploymentsService } from '../deployments/deployments.service';

@Module({
  imports: [EncryptionModule, DatabasesModule, DeploymentsModule],
  controllers: [PlatformController, PublicTogglesController, PublicMediaController],
  providers: [
    PlatformService,
    QualityCheckService,
    EdgeCacheService,
    SecurityScanService,
    {
      provide: 'DEPLOYMENTS_SERVICE',
      useExisting: DeploymentsService,
    },
  ],
  // Shared single instance: ProjectsModule imports this for the
  // per-project edge-cache purge endpoint.
  exports: [EdgeCacheService],
})
export class PlatformModule {}
