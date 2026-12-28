import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { ReportsController } from './reports.controller';
import { SalesReportService } from './sales-report.service';
import { StockReportService } from './stock-report.service';

@Module({
  imports: [PrismaModule],
  controllers: [ReportsController],
  providers: [SalesReportService, StockReportService],
  exports: [SalesReportService],
})
export class ReportsModule {}
