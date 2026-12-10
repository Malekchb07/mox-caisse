import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { SaleEvent, SalePageEvent } from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreateSaleDto, RefundSaleDto, SaleQueryDto, UpdateSaleDto } from './sales.dto';
import { SalesService } from './sales.service';
import { CashRegistersService } from '../fiscal/cash-registers.service';
import { RequestedRegister } from '../fiscal/register.decorator';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('sales')
@Controller('sales')
@UseGuards(RolesGuard)
export class SalesController {
  constructor(
    private readonly salesService: SalesService,
    private readonly registers: CashRegistersService,
  ) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  async findAll(
    @Req() request: AuthenticatedRequest,
    @Query() query: SaleQueryDto,
  ): Promise<SalePageEvent> {
    return this.salesService.findAll(request.user.companyId, request.user.branchId, query);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get(':id')
  async findOne(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
  ): Promise<SaleEvent | null> {
    return this.salesService.findById(id, request.user.companyId, request.user.branchId);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Post()
  @ApiBody({ type: CreateSaleDto })
  async create(
    @Body() payload: CreateSaleDto,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() headerRegister: string | null,
  ): Promise<SaleEvent> {
    const register = await this.registers.resolve(request.user, payload.registerId ?? headerRegister);
    return this.salesService.create(
      { ...payload, registerId: register.id },
      {
        companyId: request.user.companyId,
        branchId: request.user.branchId,
      },
      request.user.id,
    );
  }

  @Roles('manager', 'owner')
  @Post('offline/confirm')
  @ApiBody({ type: CreateSaleDto })
  async confirmOfflineSale(
    @Body() payload: CreateSaleDto,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() headerRegister: string | null,
  ): Promise<SaleEvent> {
    const register = await this.registers.resolve(request.user, payload.registerId ?? headerRegister);
    return this.salesService.create(
      { ...payload, registerId: register.id },
      {
        companyId: request.user.companyId,
        branchId: request.user.branchId,
      },
      request.user.id,
      request.user.id,
    );
  }

  @Roles('manager', 'owner')
  @Patch(':id')
  async update(
    @Param('id') id: string,
    @Body() payload: UpdateSaleDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<SaleEvent | null> {
    return this.salesService.update(
      id,
      request.user.companyId,
      request.user.branchId,
      payload.status,
      request.user.id,
    );
  }

  @Roles('manager', 'owner')
  @Post(':id/refunds')
  async refund(
    @Param('id') id: string,
    @Body() input: RefundSaleDto,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() registerId: string | null,
  ): Promise<SaleEvent> {
    // Le remboursement est journalisé sur la caisse qui le fait, et l'argent sort de son tiroir.
    const register = await this.registers.resolve(request.user, registerId);
    return this.salesService.refund(
      id,
      request.user.companyId,
      request.user.branchId,
      request.user.id,
      input.reason,
      register.id,
    );
  }

  @Roles('owner')
  @Delete(':id')
  async remove(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() registerId: string | null,
  ): Promise<boolean> {
    const register = await this.registers.resolve(request.user, registerId);
    return this.salesService.remove(
      id,
      request.user.companyId,
      request.user.branchId,
      request.user.id,
      register.id,
    );
  }
}
