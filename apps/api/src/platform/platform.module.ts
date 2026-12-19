import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { QualityCheckService } from './quality-check.service';
import { SecurityScanService } from './security-scan.service';
import { EncryptionModule } from '../common/crypto/encryption.module';

@Module({
  imports: [EncryptionModule],
  controllers: [PlatformController],
  providers: [PlatformService, QualityCheckService, SecurityScanService],
})
export class PlatformModule {}
