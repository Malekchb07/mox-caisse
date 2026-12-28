import {
  Body,
  Controller,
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
import {
  ContactDto,
  DescriptionDto,
  DriverDto,
  OrderQueryDto,
  PayDto,
  PrepareDto,
  PublishDto,
  ReasonDto,
  ShopOrderDto,
  StaffOrderDto,
  StartRunDto,
  StoreSettingsDto,
  VehicleDto,
  ZoneDto,
} from './orders.dto';
import { OrdersService } from './orders.service';
import { StoreSetupService } from './store-setup.service';

type Request = { user: Viewer };
const TEAM = ['cashier', 'waiter', 'seller', 'manager', 'owner'] as const;
const READERS = [...TEAM, 'accountant'] as const;

/** L'équipe suit et encaisse les commandes ; le gérant règle la boutique et annule. */
@ApiTags('orders')
@Controller('orders')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class OrdersController {
  constructor(
    private readonly orders: OrdersService,
    private readonly store: StoreSetupService,
    private readonly registers: CashRegistersService,
  ) {}

  @Get()
  @Roles(...READERS)
  list(@Req() { user }: Request, @Query() query: OrderQueryDto) {
    return this.orders.list(user, query);
  }

  @Post()
  @Roles(...TEAM)
  create(@Req() { user }: Request, @Body() input: StaffOrderDto) {
    return this.orders.create(user, input);
  }

  @Get('summary')
  @Roles(...READERS)
  summary(@Req() { user }: Request) {
    return this.orders.summary(user);
  }

  @Get('setup')
  @Roles(...READERS)
  setup(@Req() { user }: Request) {
    return this.store.setup(user.companyId);
  }

  @Put('settings')
  saveSettings(@Req() { user }: Request, @Body() input: StoreSettingsDto) {
    return this.store.saveSettings(user.companyId, input);
  }

  @Put('zones')
  @HttpCode(204)
  async saveZone(@Req() { user }: Request, @Body() input: ZoneDto): Promise<void> {
    await this.store.saveZone(user.companyId, input);
  }

  @Put('drivers')
  @HttpCode(204)
  saveDriver(@Req() { user }: Request, @Body() input: DriverDto) {
    return this.store.saveDriver(user.companyId, input);
  }

  @Put('vehicles')
  @HttpCode(204)
  async saveVehicle(@Req() { user }: Request, @Body() input: VehicleDto): Promise<void> {
    await this.store.saveVehicle(user.companyId, input);
  }

  @Get('catalog')
  catalog(@Req() { user }: Request) {
    return this.store.catalog(user.companyId);
  }

  @Put('catalog')
  @HttpCode(204)
  publish(@Req() { user }: Request, @Body() input: PublishDto) {
    return this.store.publish(user.companyId, input);
  }

  @Put('catalog/:id')
  @HttpCode(204)
  describe(
    @Req() { user }: Request,
    @Param('id', ParseIntPipe) id: number,
    @Body() input: DescriptionDto,
  ) {
    return this.store.describe(user.companyId, id, input);
  }

  @Get('runs')
  @Roles(...READERS)
  runs(@Req() { user }: Request) {
    return this.orders.runs(user);
  }

  @Post('runs')
  @Roles(...TEAM)
  startRun(@Req() { user }: Request, @Body() input: StartRunDto) {
    return this.orders.startRun(user, input);
  }

  @Get(':id')
  @Roles(...READERS)
  find(@Req() { user }: Request, @Param('id') id: string) {
    return this.orders.find(user, id);
  }

  @Put(':id/contact')
  @Roles(...TEAM)
  contact(@Req() { user }: Request, @Param('id') id: string, @Body() input: ContactDto) {
    return this.orders.updateContact(user, id, input);
  }

  @Post(':id/accept')
  @Roles(...TEAM)
  accept(@Req() { user }: Request, @Param('id') id: string) {
    return this.orders.accept(user, id);
  }

  @Post(':id/prepare')
  @Roles(...TEAM)
  prepare(@Req() { user }: Request, @Param('id') id: string, @Body() input: PrepareDto) {
    return this.orders.prepare(user, id, input);
  }

  @Post(':id/reopen')
  @Roles(...TEAM)
  reopen(@Req() { user }: Request, @Param('id') id: string) {
    return this.orders.reopen(user, id);
  }

  @Post(':id/pay')
  @Roles(...TEAM)
  async pay(
    @Req() { user }: Request,
    @Param('id') id: string,
    @Body() input: PayDto,
    @RequestedRegister() registerId: string | null,
  ) {
    const register = await this.registers.resolve(user, registerId);
    return this.orders.pay(user, id, input, register.id);
  }

  @Post(':id/deliver')
  @Roles(...TEAM)
  deliver(@Req() { user }: Request, @Param('id') id: string) {
    return this.orders.deliver(user, id);
  }

  @Post(':id/undelivered')
  @Roles(...TEAM)
  undelivered(@Req() { user }: Request, @Param('id') id: string, @Body() input: ReasonDto) {
    return this.orders.undelivered(user, id, input.reason);
  }

  @Post(':id/cancel')
  cancel(@Req() { user }: Request, @Param('id') id: string, @Body() input: ReasonDto) {
    return this.orders.cancel(user, id, input.reason);
  }
}

/** Boutique publique : aucune connexion, rien d'interne n'en sort. */
@ApiTags('shop')
@Controller('shop/:slug')
export class ShopController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  shop(@Param('slug') slug: string) {
    return this.orders.shop(slug);
  }

  @Post('orders')
  order(@Param('slug') slug: string, @Body() input: ShopOrderDto) {
    return this.orders.placeOnline(slug, input);
  }

  @Get('orders/:token')
  track(@Param('slug') slug: string, @Param('token') token: string) {
    return this.orders.track(slug, token);
  }

  @Post('orders/:token/cancel')
  cancel(@Param('slug') slug: string, @Param('token') token: string) {
    return this.orders.cancelOnline(slug, token);
  }
}
