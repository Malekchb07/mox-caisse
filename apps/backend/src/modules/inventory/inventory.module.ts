import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { ProductsModule } from '../products/products.module';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';
import { StockCountsService } from './stock-counts.service';
import { StockDocumentsService } from './stock-documents.service';
import { WarehousesService } from './warehouses.service';

@Module({
  imports: [PrismaModule, ProductsModule],
  controllers: [InventoryController],
  providers: [InventoryService, WarehousesService, StockDocumentsService, StockCountsService],
  exports: [WarehousesService],
})
export class InventoryModule {}
