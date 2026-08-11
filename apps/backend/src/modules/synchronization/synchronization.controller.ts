import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsString } from 'class-validator';

import { SynchronizationService } from './synchronization.service';

export class SyncQueueItemDto {
  @IsString()
  @IsNotEmpty()
  id = '';

  @IsString()
  @IsNotEmpty()
  type: 'sale' | 'payment' = 'sale';

  @IsString()
  @IsNotEmpty()
  payload = '';
}

export class SyncQueuePayloadDto {
  @IsArray()
  items: SyncQueueItemDto[] = [];
}

@ApiTags('synchronization')
@Controller('synchronization')
export class SynchronizationController {
  constructor(private readonly synchronizationService: SynchronizationService) {}

  @Get('health')
  health(): { status: string } {
    return this.synchronizationService.health();
  }

  @Post('queue')
  @ApiBody({ type: SyncQueuePayloadDto })
  async enqueue(@Body() payload: SyncQueuePayloadDto): Promise<{ accepted: number }> {
    return this.synchronizationService.enqueue(payload.items);
  }

  @Post('outbox/process')
  async processPendingOutbox(): Promise<{ processed: number; failed: number }> {
    return this.synchronizationService.processPendingOutbox();
  }
}
