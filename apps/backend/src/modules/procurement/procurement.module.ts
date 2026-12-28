import { Module } from '@nestjs/common';

import { CashRegisterModule } from '../cash-register/cash-register.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PrismaModule } from '../prisma/prisma.module';
import { ExpensesService } from './expenses.service';
import { ProcurementController } from './procurement.controller';
import { PurchasesService } from './purchases.service';
import { SupplierPaymentsService } from './supplier-payments.service';
import { SuppliersService } from './suppliers.service';
import { WithholdingService } from './withholding.service';

@Module({
  imports: [PrismaModule, InventoryModule, CashRegisterModule],
  controllers: [ProcurementController],
  providers: [
    SuppliersService,
    PurchasesService,
    SupplierPaymentsService,
    WithholdingService,
    ExpensesService,
  ],
})
export class ProcurementModule {}
