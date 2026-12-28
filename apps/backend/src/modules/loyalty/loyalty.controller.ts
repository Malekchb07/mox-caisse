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
import type { Viewer } from '../procurement/procurement.common';
import {
  AdjustPointsDto,
  AssignSubscriptionDto,
  CardDto,
  ConvertPointsDto,
  GiftVoucherDto,
  LoyaltyProgramDto,
  NoticeDto,
  SubscriptionPlanDto,
  UseSubscriptionDto,
  VoucherQueryDto,
} from './loyalty.dto';
import { LoyaltyService } from './loyalty.service';

type Request = { user: Viewer };
const READERS = ['manager', 'owner', 'accountant'] as const;
const TILL = ['cashier', 'waiter', 'seller', 'manager', 'owner'] as const;

/** La caisse consulte, échange des points et note un passage ; le reste revient au gérant. */
@ApiTags('loyalty')
@Controller('loyalty')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get('program')
  @Roles(...READERS)
  program(@Req() { user }: Request) {
    return this.loyalty.program(user.companyId);
  }

  @Put('program')
  @Roles('owner')
  saveProgram(@Req() { user }: Request, @Body() input: LoyaltyProgramDto) {
    return this.loyalty.saveProgram(user.companyId, input);
  }

  @Get('members')
  @Roles(...READERS)
  members(@Req() { user }: Request) {
    return this.loyalty.members(user.companyId);
  }

  @Get('customers/:id')
  @Roles(...TILL)
  customer(@Req() { user }: Request, @Param('id', ParseIntPipe) id: number) {
    return this.loyalty.customer(user.companyId, id);
  }

  @Get('customers/:id/detail')
  @Roles(...READERS)
  detail(@Req() { user }: Request, @Param('id', ParseIntPipe) id: number) {
    return this.loyalty.detail(user.companyId, id);
  }

  @Post('customers/:id/cards')
  @Roles(...TILL)
  async addCard(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: CardDto,
  ) {
    return { number: await this.loyalty.addCard(user.companyId, id, input.number) };
  }

  @Delete('customers/:id/cards/:number')
  @HttpCode(204)
  removeCard(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Param('number') number: string,
  ) {
    return this.loyalty.removeCard(user.companyId, id, number);
  }

  @Post('customers/:id/convert')
  @Roles(...TILL)
  convert(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: ConvertPointsDto,
  ) {
    return this.loyalty.convert(user, id, input);
  }

  @Post('customers/:id/adjust')
  @HttpCode(204)
  adjust(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: AdjustPointsDto,
  ) {
    return this.loyalty.adjust(user, id, input);
  }

  @Get('vouchers')
  @Roles(...READERS)
  vouchers(@Req() { user }: Request, @Query() query: VoucherQueryDto) {
    return this.loyalty.vouchers(user.companyId, query);
  }

  @Get('vouchers/by-code/:code')
  @Roles(...TILL)
  voucher(@Req() { user }: Request, @Param('code') code: string) {
    return this.loyalty.voucher(user.companyId, code);
  }

  @Post('vouchers')
  offer(@Req() { user }: Request, @Body() input: GiftVoucherDto) {
    return this.loyalty.offer(user, input);
  }

  @Post('vouchers/:id/cancel')
  cancelVoucher(@Req() { user }: Request, @Param('id') id: string) {
    return this.loyalty.cancelVoucher(user, id);
  }

  @Get('plans')
  @Roles(...READERS)
  plans(@Req() { user }: Request) {
    return this.loyalty.plans(user.companyId);
  }

  @Put('plans')
  savePlan(@Req() { user }: Request, @Body() input: SubscriptionPlanDto) {
    return this.loyalty.savePlan(user.companyId, input);
  }

  @Get('subscriptions')
  @Roles(...READERS)
  subscriptions(@Req() { user }: Request) {
    return this.loyalty.subscriptions(user.companyId);
  }

  @Post('subscriptions/:id/assign')
  @HttpCode(204)
  assign(
    @Req() { user }: Request,
    @Param('id') id: string,
    @Body() input: AssignSubscriptionDto,
  ) {
    return this.loyalty.assign(user.companyId, id, input.customerId);
  }

  @Post('subscriptions/:id/visits')
  @Roles(...TILL)
  visit(@Req() { user }: Request, @Param('id') id: string, @Body() input: UseSubscriptionDto) {
    return this.loyalty.visit(user, id, input.id);
  }

  @Post('subscriptions/:id/visits/cancel')
  cancelVisit(@Req() { user }: Request, @Param('id') id: string) {
    return this.loyalty.cancelVisit(user.companyId, id);
  }

  @Get('notices')
  notices(@Req() { user }: Request) {
    return this.loyalty.notices(user.companyId);
  }

  @Post('notices')
  @HttpCode(204)
  markNotified(@Req() { user }: Request, @Body() input: NoticeDto) {
    return this.loyalty.markNotified(user, input.key);
  }
}
