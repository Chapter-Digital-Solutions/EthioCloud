import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PublicTogglesController } from './public-toggles.controller';
import { PlatformService } from './platform.service';
import { QualityCheckService } from './quality-check.service';
import { EdgeCacheService } from './edge-cache.service';
import { SecurityScanService } from './security-scan.service';
import { EncryptionModule } from '../common/crypto/encryption.module';

@Module({
  imports: [EncryptionModule],
  controllers: [PlatformController, PublicTogglesController],
  providers: [
    PlatformService,
    QualityCheckService,
    EdgeCacheService,
    SecurityScanService,
  ],
})
export class PlatformModule {}
