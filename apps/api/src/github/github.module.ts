import { Module } from '@nestjs/common';
import { GithubController } from './github.controller';
import { GithubService } from './github.service';
import { PrismaModule } from '../common/prisma/prisma.module';
import { DeploymentsModule } from '../deployments/deployments.module';

@Module({
  imports: [PrismaModule, DeploymentsModule],
  controllers: [GithubController],
  providers: [GithubService],
  exports: [GithubService],
})
export class GithubModule {}
