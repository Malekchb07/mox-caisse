import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { OutboxProcessor } from './outbox.processor';
import { OutboxTransportService } from './outbox-transport.service';
import { SynchronizationController } from './synchronization.controller';
import { SynchronizationService } from './synchronization.service';

@Module({
  imports: [PrismaModule],
  controllers: [SynchronizationController],
  providers: [SynchronizationService, OutboxProcessor, OutboxTransportService],
})
export class SynchronizationModule {}
