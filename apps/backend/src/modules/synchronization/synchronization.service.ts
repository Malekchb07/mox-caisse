import { Injectable } from '@nestjs/common';

import { SyncQueueItem } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { OutboxProcessor } from './outbox.processor';

@Injectable()
export class SynchronizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly outboxProcessor: OutboxProcessor,
  ) {}

  health(): { status: string } {
    return { status: 'ok' };
  }

  async enqueue(items: SyncQueueItem[]): Promise<{ accepted: number }> {
    for (const item of items) {
      await this.prisma.syncOutbox.create({
        data: {
          entityType: item.type,
          entityId: item.id,
          eventType: item.type,
          payload: JSON.parse(item.payload),
        },
      });
    }

    return {
      accepted: items.length,
    };
  }

  async processPendingOutbox(): Promise<{ processed: number; failed: number }> {
    return this.outboxProcessor.processPending();
  }
}
