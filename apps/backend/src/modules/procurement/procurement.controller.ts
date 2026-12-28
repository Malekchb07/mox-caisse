import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { SupplierPaymentMethod } from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CashRegistersService } from '../fiscal/cash-registers.service';
import { RequestedRegister } from '../fiscal/register.decorator';
import { ExpensesService } from './expenses.service';
import type { Viewer } from './procurement.common';
import {
  AllocationDto,
  ClearPaymentDto,
  CreateExpenseDto,
  CreatePaymentDto,
  CreatePurchaseDto,
  PaymentQueryDto,
  PeriodDto,
  PreviewPaymentDto,
  PurchaseQueryDto,
  SaveSupplierDto,
  TejDepositDto,
  TejPeriodDto,
  UpdateOrderDto,
  WithholdingSettingsDto,
} from './procurement.dto';
import { PurchasesService } from './purchases.service';
import { SupplierPaymentsService } from './supplier-payments.service';
import { SuppliersService } from './suppliers.service';
import { WithholdingService } from './withholding.service';

type Request = { user: Viewer };
const READERS = ['manager', 'owner', 'accountant'] as const;

/** Le gérant et le propriétaire saisissent ; le comptable consulte et prépare TEJ. */
@ApiTags('procurement')
@Controller()
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class ProcurementController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly purchases: PurchasesService,
    private readonly payments: SupplierPaymentsService,
    private readonly expenses: ExpensesService,
    private readonly withholding: WithholdingService,
    private readonly registers: CashRegistersService,
  ) {}

  @Get('suppliers')
  @Roles(...READERS)
  findSuppliers(@Req() { user }: Request) {
    return this.suppliers.findAll(user.companyId);
  }

  @Get('suppliers/schedule')
  @Roles(...READERS)
  schedule(@Req() { user }: Request) {
    return this.suppliers.schedule(user.companyId);
  }

  @Post('suppliers')
  createSupplier(@Req() { user }: Request, @Body() input: SaveSupplierDto) {
    return this.suppliers.create(user.companyId, input);
  }

  @Put('suppliers/:id')
  updateSupplier(@Req() { user }: Request, @Param('id') id: string, @Body() input: SaveSupplierDto) {
    return this.suppliers.update(user.companyId, id, input);
  }

  @Get('suppliers/:id/statement')
  @Roles(...READERS)
  statement(@Req() { user }: Request, @Param('id') id: string, @Query() period: PeriodDto) {
    return this.suppliers.statement(user.companyId, id, period);
  }

  @Get('purchases')
  @Roles(...READERS)
  findPurchases(@Req() { user }: Request, @Query() query: PurchaseQueryDto) {
    return this.purchases.findAll(user, query);
  }

  @Get('purchases/vat')
  @Roles(...READERS)
  vat(@Req() { user }: Request, @Query() period: PeriodDto) {
    return this.purchases.vat(user, period);
  }

  @Get('purchases/:id')
  @Roles(...READERS)
  findPurchase(@Req() { user }: Request, @Param('id') id: string) {
    return this.purchases.findOne(user, id);
  }

  @Get('purchases/:id/settlements')
  @Roles(...READERS)
  findSettlements(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.creditSettlements(user.companyId, id);
  }

  @Post('purchases')
  createPurchase(@Req() { user }: Request, @Body() input: CreatePurchaseDto) {
    return this.purchases.create(user, input);
  }

  @Put('purchases/:id')
  updateOrder(@Req() { user }: Request, @Param('id') id: string, @Body() input: UpdateOrderDto) {
    return this.purchases.updateOrder(user, id, input);
  }

  @Post('purchases/:id/confirm')
  confirmOrder(@Req() { user }: Request, @Param('id') id: string) {
    return this.purchases.confirmOrder(user, id);
  }

  @Post('purchases/:id/cancel')
  cancelPurchase(@Req() { user }: Request, @Param('id') id: string) {
    return this.purchases.cancel(user, id);
  }

  /** Impute un avoir sur une facture. */
  @Post('purchases/:id/settlements')
  async allocateCredit(@Req() { user }: Request, @Param('id') id: string, @Body() input: AllocationDto) {
    await this.payments.allocateCredit(user, id, input);
    return this.purchases.findOne(user, id);
  }

  @Get('supplier-payments')
  @Roles(...READERS)
  findPayments(@Req() { user }: Request, @Query() query: PaymentQueryDto) {
    return this.payments.findAll(user.companyId, query.supplierId);
  }

  @Post('supplier-payments/preview')
  @HttpCode(200)
  previewPayment(@Req() { user }: Request, @Body() input: PreviewPaymentDto) {
    return this.payments.preview(user, input);
  }

  @Post('supplier-payments')
  async createPayment(
    @Req() { user }: Request,
    @RequestedRegister() register: string | null,
    @Body() input: CreatePaymentDto,
  ) {
    return this.payments.create(user, await this.drawer(user, input.method, register), input);
  }

  @Post('supplier-payments/:id/cancel')
  cancelPayment(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.cancel(user, id);
  }

  @Post('supplier-payments/:id/cleared')
  setCleared(@Req() { user }: Request, @Param('id') id: string, @Body() input: ClearPaymentDto) {
    return this.payments.setCleared(user, id, input.day);
  }

  @Post('supplier-payments/:id/settlements')
  allocatePayment(@Req() { user }: Request, @Param('id') id: string, @Body() input: AllocationDto) {
    return this.payments.allocatePayment(user, id, input);
  }

  @Post('supplier-settlements/:id/cancel')
  @HttpCode(204)
  cancelSettlement(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.cancelSettlement(user, id);
  }

  @Get('expenses')
  @Roles(...READERS)
  findExpenses(@Req() { user }: Request, @Query() period: PeriodDto) {
    return this.expenses.findAll(user.companyId, period);
  }

  @Post('expenses')
  async createExpense(
    @Req() { user }: Request,
    @RequestedRegister() register: string | null,
    @Body() input: CreateExpenseDto,
  ) {
    return this.expenses.create(user, await this.drawer(user, input.method, register), input);
  }

  @Post('expenses/:id/cancel')
  cancelExpense(@Req() { user }: Request, @Param('id') id: string) {
    return this.expenses.cancel(user, id);
  }

  @Get('withholding/settings')
  @Roles(...READERS)
  withholdingSettings(@Req() { user }: Request) {
    return this.withholding.settings(user.companyId);
  }

  @Put('withholding/settings')
  @Roles('owner')
  saveWithholdingSettings(@Req() { user }: Request, @Body() input: WithholdingSettingsDto) {
    return this.withholding.saveSettings(user, input);
  }

  @Get('withholding/certificates')
  @Roles(...READERS)
  certificates(@Req() { user }: Request, @Query() period: PeriodDto) {
    return this.withholding.certificates(user.companyId, period);
  }

  @Get('withholding/tej')
  @Roles('owner', 'accountant')
  tejPreview(@Req() { user }: Request, @Query() period: TejPeriodDto) {
    return this.withholding.tejPreview(user.companyId, period);
  }

  @Post('withholding/tej/deposits')
  @Roles('owner', 'accountant')
  recordDeposit(@Req() { user }: Request, @Body() input: TejDepositDto) {
    return this.withholding.recordDeposit(user, input);
  }

  @Get('withholding/tej/deposits/:id')
  @Roles('owner', 'accountant')
  depositFile(@Req() { user }: Request, @Param('id') id: string) {
    return this.withholding.depositFile(user.companyId, id);
  }

  /** Caisse du poste, seulement quand les espèces sortent de son tiroir. */
  private async drawer(user: Viewer, method: SupplierPaymentMethod, requested: string | null) {
    return method === 'drawer' ? (await this.registers.resolve(user, requested)).id : null;
  }
}
