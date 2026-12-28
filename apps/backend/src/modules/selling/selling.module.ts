import { Module } from '@nestjs/common';

import { CashRegisterModule } from '../cash-register/cash-register.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PrismaModule } from '../prisma/prisma.module';
import { CustomerAccountsService } from './customer-accounts.service';
import { CustomerPaymentsService } from './customer-payments.service';
import { SalesDocumentsService } from './sales-documents.service';
import { SellingController } from './selling.controller';

@Module({
  imports: [PrismaModule, InventoryModule, CashRegisterModule],
  controllers: [SellingController],
  providers: [CustomerAccountsService, SalesDocumentsService, CustomerPaymentsService],
})
export class SellingModule {}
