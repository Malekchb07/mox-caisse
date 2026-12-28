import { Module } from '@nestjs/common';

import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AccountingModule } from './modules/accounting/accounting.module';
import { ActivityModule } from './modules/activity/activity.module';
import { AuthModule } from './modules/auth/auth.module';
import { BackupModule } from './modules/backup/backup.module';
import { BranchesModule } from './modules/branches/branches.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { ConnectionsModule } from './modules/connections/connections.module';
import { CustomersModule } from './modules/customers/customers.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { FiscalModule } from './modules/fiscal/fiscal.module';
import { HospitalityModule } from './modules/hospitality/hospitality.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { ProductsModule } from './modules/products/products.module';
import { ProcurementModule } from './modules/procurement/procurement.module';
import { LoyaltyModule } from './modules/loyalty/loyalty.module';
import { OrdersModule } from './modules/orders/orders.module';
import { SellingModule } from './modules/selling/selling.module';
import { CashRegisterModule } from './modules/cash-register/cash-register.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { PosModule } from './modules/pos/pos.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RolesModule } from './modules/roles/roles.module';
import { SalesModule } from './modules/sales/sales.module';
import { StockModule } from './modules/stock/stock.module';
import { SynchronizationModule } from './modules/synchronization/synchronization.module';
import { UsersModule } from './modules/users/users.module';

@Module({
  imports: [
    PrismaModule,
    ActivityModule,
    FiscalModule,
    StockModule,
    PosModule,
    AuthModule,
    UsersModule,
    RolesModule,
    PermissionsModule,
    ProductsModule,
    CompaniesModule,
    CustomersModule,
    InventoryModule,
    HospitalityModule,
    CashRegisterModule,
    ProcurementModule,
    SellingModule,
    LoyaltyModule,
    OrdersModule,
    BranchesModule,
    SalesModule,
    PaymentsModule,
    SynchronizationModule,
    ReportsModule,
    MessagingModule,
    AccountingModule,
    BackupModule,
    ConnectionsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
