import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { SupportTicketsController } from './support-tickets.controller';
import { SupportTicketsService } from './support-tickets.service';

@Module({
  controllers: [SupportTicketsController],
  providers: [UsersService, SupportTicketsService],
  exports: [UsersService, SupportTicketsService],
})
export class UsersModule {}
