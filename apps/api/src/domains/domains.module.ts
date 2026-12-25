import { Global, Module } from '@nestjs/common';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { ProxyService } from './proxy.service';

@Global()
@Module({
  controllers: [DomainsController],
  providers: [DomainsService, ProxyService],
  exports: [DomainsService, ProxyService],
})
export class DomainsModule {}
