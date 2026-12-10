import { Module } from '@nestjs/common';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';
import { QualityCheckService } from './quality-check.service';
import { EncryptionModule } from '../common/crypto/encryption.module';

@Module({
  imports: [EncryptionModule],
  controllers: [PlatformController],
  providers: [PlatformService, QualityCheckService],
})
export class PlatformModule {}
