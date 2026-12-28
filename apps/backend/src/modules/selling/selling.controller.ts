import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CashRegistersService } from '../fiscal/cash-registers.service';
import { RequestedRegister } from '../fiscal/register.decorator';
import type { Viewer } from '../procurement/procurement.common';
import { AllocationDto, ClearPaymentDto, PeriodDto } from '../procurement/procurement.dto';
import { CustomerAccountsService } from './customer-accounts.service';
import { CustomerPaymentsService } from './customer-payments.service';
import { SalesDocumentsService } from './sales-documents.service';
import {
  CreateCustomerPaymentDto,
  CreateSalesDocumentDto,
  CustomerPriceDto,
  CustomerQueryDto,
  DayQueryDto,
  InvoiceTicketDto,
  SalesContentDto,
  SalesDocumentQueryDto,
  SaveCustomerAccountDto,
} from './selling.dto';

type Request = { user: Viewer };
const READERS = ['manager', 'owner', 'accountant'] as const;

/** Le gérant et le propriétaire saisissent ; le comptable consulte. */
@ApiTags('selling')
@Controller()
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class SellingController {
  constructor(
    private readonly accounts: CustomerAccountsService,
    private readonly documents: SalesDocumentsService,
    private readonly payments: CustomerPaymentsService,
    private readonly registers: CashRegistersService,
  ) {}

  @Get('customer-accounts')
  @Roles(...READERS)
  findAccounts(@Req() { user }: Request) {
    return this.accounts.findAll(user.companyId);
  }

  @Get('customer-accounts/schedule')
  @Roles(...READERS)
  schedule(@Req() { user }: Request) {
    return this.accounts.schedule(user.companyId);
  }

  @Post('customer-accounts')
  createAccount(@Req() { user }: Request, @Body() input: SaveCustomerAccountDto) {
    return this.accounts.create(user.companyId, input);
  }

  @Put('customer-accounts/:id')
  updateAccount(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: SaveCustomerAccountDto,
  ) {
    return this.accounts.update(user.companyId, id, input);
  }

  @Get('customer-accounts/:id/statement')
  @Roles(...READERS)
  statement(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Query() period: PeriodDto,
  ) {
    return this.accounts.statement(user.companyId, id, period);
  }

  @Get('customer-accounts/:id/prices')
  @Roles(...READERS)
  prices(@Req() { user }: Request, @Param('id', ParseIntPipe) id: number) {
    return this.accounts.prices(user.companyId, id);
  }

  /** Prix hors taxes de tout le catalogue pour ce client, conventions comprises. */
  @Get('customer-accounts/:id/catalog')
  @Roles(...READERS)
  catalog(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Query() { day }: DayQueryDto,
  ) {
    return this.accounts.agreedPrices(user.companyId, id, day);
  }

  @Post('customer-accounts/:id/prices')
  addPrice(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: CustomerPriceDto,
  ) {
    return this.accounts.addPrice(user.companyId, id, input);
  }

  @Delete('customer-accounts/:id/prices/:priceId')
  @HttpCode(204)
  removePrice(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Param('priceId') priceId: string,
  ) {
    return this.accounts.removePrice(user.companyId, id, priceId);
  }

  @Get('sales-documents')
  @Roles(...READERS)
  findDocuments(@Req() { user }: Request, @Query() query: SalesDocumentQueryDto) {
    return this.documents.findAll(user, query);
  }

  @Get('sales-documents/vat')
  @Roles(...READERS)
  vat(@Req() { user }: Request, @Query() period: PeriodDto) {
    return this.documents.vat(user, period);
  }

  @Get('sales-documents/:id')
  @Roles(...READERS)
  findDocument(@Req() { user }: Request, @Param('id') id: string) {
    return this.documents.findOne(user, id);
  }

  @Get('sales-documents/:id/settlements')
  @Roles(...READERS)
  settlements(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.settlementsOf(user.companyId, id);
  }

  @Post('sales-documents')
  createDocument(@Req() { user }: Request, @Body() input: CreateSalesDocumentDto) {
    return this.documents.create(user, input);
  }

  @Post('sales-documents/from-ticket')
  invoiceTicket(@Req() { user }: Request, @Body() input: InvoiceTicketDto) {
    return this.documents.invoiceTicket(user, input);
  }

  @Put('sales-documents/:id')
  updateDraft(@Req() { user }: Request, @Param('id') id: string, @Body() input: SalesContentDto) {
    return this.documents.updateDraft(user, id, input);
  }

  @Post('sales-documents/:id/confirm')
  confirm(@Req() { user }: Request, @Param('id') id: string) {
    return this.documents.confirm(user, id);
  }

  @Post('sales-documents/:id/cancel')
  cancelDocument(@Req() { user }: Request, @Param('id') id: string) {
    return this.documents.cancel(user, id);
  }

  /** Impute un avoir sur ce que doit le client. */
  @Post('sales-documents/:id/settlements')
  async allocateCredit(
    @Req() { user }: Request,
    @Param('id') id: string,
    @Body() input: AllocationDto,
  ) {
    await this.payments.allocateCredit(user, id, input);
    return this.documents.findOne(user, id);
  }

  @Get('customer-payments')
  @Roles(...READERS)
  findPayments(@Req() { user }: Request, @Query() { customerId }: CustomerQueryDto) {
    return this.payments.findAll(user.companyId, customerId);
  }

  @Post('customer-payments')
  async createPayment(
    @Req() { user }: Request,
    @RequestedRegister() requested: string | null,
    @Body() input: CreateCustomerPaymentDto,
  ) {
    const register =
      input.method === 'drawer' ? (await this.registers.resolve(user, requested)).id : null;
    return this.payments.create(user, register, input);
  }

  @Post('customer-payments/:id/cancel')
  cancelPayment(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.cancel(user, id);
  }

  @Post('customer-payments/:id/cleared')
  setCleared(@Req() { user }: Request, @Param('id') id: string, @Body() { day }: ClearPaymentDto) {
    return this.payments.setCleared(user, id, day);
  }

  @Post('customer-payments/:id/settlements')
  allocatePayment(@Req() { user }: Request, @Param('id') id: string, @Body() input: AllocationDto) {
    return this.payments.allocatePayment(user, id, input);
  }

  @Post('customer-settlements/:id/cancel')
  @HttpCode(204)
  cancelSettlement(@Req() { user }: Request, @Param('id') id: string) {
    return this.payments.cancelSettlement(user, id);
  }
}
