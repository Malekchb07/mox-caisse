import { Module } from '@nestjs/common';

import { MessagingModule } from '../messaging/messaging.module';
import { PrismaModule } from '../prisma/prisma.module';
import { SalesModule } from '../sales/sales.module';
import { OrdersController, ShopController } from './orders.controller';
import { OrdersService } from './orders.service';
import { StoreSetupService } from './store-setup.service';

@Module({
  imports: [PrismaModule, SalesModule, MessagingModule],
  controllers: [OrdersController, ShopController],
  providers: [OrdersService, StoreSetupService],
  exports: [OrdersService],
})
export class OrdersModule {}
