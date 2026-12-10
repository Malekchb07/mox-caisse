import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class OutboxTransportService {
  private readonly logger = new Logger(OutboxTransportService.name);
  private readonly syncEndpoint = process.env.OUTBOX_SYNC_ENDPOINT ?? 'http://localhost:3000/synchronization/queue';

  async dispatch(payload: unknown, entityType: string, eventType: string, entityId: string): Promise<boolean> {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid outbox payload');
    }

    if (!['sale', 'payment'].includes(entityType)) {
      throw new Error(`Unsupported entity type ${entityType}`);
    }

    if (!['sale.created', 'sale.refunded', 'payment.created', 'sale', 'payment'].includes(eventType)) {
      throw new Error(`Unsupported event type ${eventType}`);
    }

    this.logger.debug(`Dispatching ${entityType}/${eventType} to ${this.syncEndpoint}`);

    const response = await fetch(this.syncEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [
          {
            id: entityId,
            type: entityType,
            payload: JSON.stringify(payload),
          },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`Outbox dispatch failed: ${response.status} ${response.statusText}`);
    }

    return true;
  }
}
