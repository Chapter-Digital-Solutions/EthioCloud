import { Global, Module } from '@nestjs/common';
import { DomainsController } from './domains.controller';
import { DomainsService } from './domains.service';
import { ProxyService } from './proxy.service';
import { BillingModule } from '../billing/billing.module';
import { PrismaModule } from '../common/prisma/prisma.module';

@Global()
@Module({
  imports: [PrismaModule, BillingModule],
  controllers: [DomainsController],
  providers: [DomainsService, ProxyService],
  exports: [DomainsService, ProxyService],
})
export class DomainsModule {}
