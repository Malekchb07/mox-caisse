import { Body, Controller, Get, Module, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaModule } from '../prisma/prisma.module';
import type { Viewer } from '../procurement/procurement.common';
import { ReportPeriodDto } from '../reports/reports.dto';
import { AccountingService } from './accounting.service';

type Request = { user: Viewer };

export class AccountPlanDto {
  @IsObject()
  accounts!: Record<string, unknown>;
}

/** Écritures de toute l'entreprise : au propriétaire et au comptable. */
@ApiTags('accounting')
@Controller('accounting')
@UseGuards(RolesGuard)
@Roles('owner', 'accountant')
export class AccountingController {
  constructor(private readonly accounting: AccountingService) {}

  @Get('settings')
  plan(@Req() { user }: Request) {
    return this.accounting.plan(user.companyId);
  }

  @Put('settings')
  updatePlan(@Req() { user }: Request, @Body() { accounts }: AccountPlanDto) {
    return this.accounting.updatePlan(user.companyId, accounts);
  }

  @Get('entries')
  entries(@Req() { user }: Request, @Query() { from, to }: ReportPeriodDto) {
    return this.accounting.entries(user.companyId, { from, to });
  }

  @Get('exports')
  exports(@Req() { user }: Request) {
    return this.accounting.exports(user.companyId);
  }

  @Post('exports')
  export(@Req() { user }: Request, @Body() { from, to }: ReportPeriodDto) {
    return this.accounting.export(user, { from, to });
  }
}

@Module({
  imports: [PrismaModule],
  controllers: [AccountingController],
  providers: [AccountingService],
})
export class AccountingModule {}
