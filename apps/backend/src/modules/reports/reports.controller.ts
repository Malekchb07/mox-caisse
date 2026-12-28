import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ReportPeriodDto, SalesReportDto, StockReportDto } from './reports.dto';
import { SalesReportService } from './sales-report.service';
import { StockReportService } from './stock-report.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string } };

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
@UseGuards(RolesGuard)
@Roles('manager', 'owner', 'accountant')
export class ReportsController {
  constructor(
    private readonly salesReports: SalesReportService,
    private readonly stockReports: StockReportService,
  ) {}

  @Get('sales')
  sales(@Req() { user }: AuthenticatedRequest, @Query() query: SalesReportDto) {
    return this.salesReports.sales(user, query);
  }

  @Get('refunds')
  refunds(@Req() { user }: AuthenticatedRequest, @Query() query: ReportPeriodDto) {
    return this.salesReports.refunds(user, query);
  }

  @Get('vat')
  vat(@Req() { user }: AuthenticatedRequest, @Query() query: ReportPeriodDto) {
    return this.salesReports.vat(user, query);
  }

  @Get('stock')
  stock(@Req() { user }: AuthenticatedRequest, @Query() query: StockReportDto) {
    return this.stockReports.value(user.companyId, query);
  }
}
