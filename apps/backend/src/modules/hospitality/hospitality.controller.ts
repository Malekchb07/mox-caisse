import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import {
  DiningTableEvent,
  HospitalityOrderEvent,
  KitchenTicketEvent,
  SaleEvent,
} from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CashRegistersService } from '../fiscal/cash-registers.service';
import { RequestedRegister } from '../fiscal/register.decorator';
import {
  CloseHospitalityOrderDto,
  CreateDiningTableDto,
  UpdateHospitalityOrderDto,
  UpdateKitchenTicketDto,
} from './hospitality.dto';
import { HospitalityService } from './hospitality.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('hospitality')
@Controller('hospitality')
@UseGuards(RolesGuard)
export class HospitalityController {
  constructor(
    private readonly hospitalityService: HospitalityService,
    private readonly registers: CashRegistersService,
  ) {}

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Get('tables')
  findTables(@Req() request: AuthenticatedRequest): Promise<DiningTableEvent[]> {
    return this.hospitalityService.findTables(request.user.companyId, request.user.branchId);
  }

  @Roles('manager', 'owner')
  @Post('tables')
  @ApiBody({ type: CreateDiningTableDto })
  createTable(
    @Body() input: CreateDiningTableDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<DiningTableEvent> {
    return this.hospitalityService.createTable(
      request.user.companyId,
      request.user.branchId,
      input,
    );
  }

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Post('tables/:tableId/orders')
  openOrder(
    @Param('tableId') tableId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<HospitalityOrderEvent> {
    return this.hospitalityService.openOrder(tableId, this.scope(request));
  }

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Put('orders/:orderId/items')
  @ApiBody({ type: UpdateHospitalityOrderDto })
  updateOrderItems(
    @Param('orderId') orderId: string,
    @Body() input: UpdateHospitalityOrderDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<HospitalityOrderEvent> {
    return this.hospitalityService.updateOrderItems(orderId, this.scope(request), input.items);
  }

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Post('orders/:orderId/kitchen-tickets')
  sendKitchenTicket(
    @Param('orderId') orderId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<KitchenTicketEvent> {
    return this.hospitalityService.sendKitchenTicket(orderId, this.scope(request));
  }

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Delete('orders/:orderId')
  async cancelEmptyOrder(
    @Param('orderId') orderId: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ cancelled: true }> {
    await this.hospitalityService.cancelEmptyOrder(orderId, this.scope(request));
    return { cancelled: true };
  }

  @Roles('kitchen', 'waiter', 'manager', 'owner')
  @Get('kitchen-tickets')
  findKitchenTickets(@Req() request: AuthenticatedRequest): Promise<KitchenTicketEvent[]> {
    return this.hospitalityService.findKitchenTickets(
      request.user.companyId,
      request.user.branchId,
    );
  }

  @Roles('kitchen', 'waiter', 'manager', 'owner')
  @Patch('kitchen-tickets/:ticketId')
  updateKitchenTicketStatus(
    @Param('ticketId') ticketId: string,
    @Body() input: UpdateKitchenTicketDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<KitchenTicketEvent> {
    return this.hospitalityService.updateKitchenTicketStatus(ticketId, this.scope(request), input);
  }

  @Roles('waiter', 'cashier', 'manager', 'owner')
  @Post('orders/:orderId/close')
  async closeOrder(
    @Param('orderId') orderId: string,
    @Body() input: CloseHospitalityOrderDto,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() registerId: string | null,
  ): Promise<SaleEvent> {
    const register = await this.registers.resolve(request.user, registerId);
    return this.hospitalityService.closeOrder(orderId, this.scope(request), input, register.id);
  }

  private scope(request: AuthenticatedRequest) {
    return {
      companyId: request.user.companyId,
      branchId: request.user.branchId,
      userId: request.user.id,
    };
  }
}
