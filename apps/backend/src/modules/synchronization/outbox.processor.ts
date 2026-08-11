import { Injectable, Logger } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { OutboxTransportService } from './outbox-transport.service';

@Injectable()
export class OutboxProcessor {
  private readonly logger = new Logger(OutboxProcessor.name);
  private readonly maxAttempts = 5;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transport: OutboxTransportService,
  ) {}

  async processPending(): Promise<{ processed: number; failed: number }> {
    const pending = await this.prisma.syncOutbox.findMany({
      where: {
        status: 'pending',
      },
      orderBy: {
        createdAt: 'asc',
      },
    });

    let processed = 0;
    let failed = 0;

    for (const item of pending) {
      const nextAttempts = item.attempts + 1;
      const delayMs = this.computeBackoffDelay(nextAttempts);

      try {
        await this.wait(delayMs);
        const isDispatched = await this.transport.dispatch(item.payload, item.entityType, item.eventType, item.entityId);

        if (!isDispatched) {
          if (nextAttempts >= this.maxAttempts) {
            this.logger.warn(`Outbox event ${item.id} exhausted retries; marking as failed`);
            await this.prisma.syncOutbox.update({
              where: { id: item.id },
              data: {
                status: 'failed',
                attempts: nextAttempts,
              },
            });
            failed += 1;
            continue;
          }

          await this.prisma.syncOutbox.update({
            where: { id: item.id },
            data: {
              status: 'pending',
              attempts: nextAttempts,
            },
          });
          continue;
        }

        this.logger.log(`Processed outbox event ${item.id} (${item.eventType})`);
        processed += 1;
        await this.prisma.syncOutbox.update({
          where: { id: item.id },
          data: {
            status: 'sent',
            attempts: nextAttempts,
          },
        });
      } catch (error) {
        failed += 1;
        if (nextAttempts >= this.maxAttempts) {
          await this.prisma.syncOutbox.update({
            where: { id: item.id },
            data: {
              status: 'failed',
              attempts: nextAttempts,
            },
          });
          continue;
        }

        await this.prisma.syncOutbox.update({
          where: { id: item.id },
          data: {
            status: 'pending',
            attempts: nextAttempts,
          },
        });
      }
    }

    return { processed, failed };
  }

  private computeBackoffDelay(attempts: number): number {
    return Math.min(1000 * 2 ** (attempts - 1), 10000);
  }

  private wait(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
