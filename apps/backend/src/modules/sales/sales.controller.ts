import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { SaleEvent } from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreateSaleDto } from './sales.dto';
import { SalesService } from './sales.service';

@ApiTags('sales')
@Controller('sales')
@UseGuards(RolesGuard)
export class SalesController {
  constructor(private readonly salesService: SalesService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  async findAll(): Promise<SaleEvent[]> {
    return this.salesService.findAll();
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<SaleEvent | null> {
    return this.salesService.findById(id);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Post()
  @ApiBody({ type: CreateSaleDto })
  async create(@Body() payload: CreateSaleDto): Promise<SaleEvent> {
    return this.salesService.create(payload);
  }

  @Roles('manager', 'owner')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() payload: Partial<CreateSaleDto>): Promise<SaleEvent | null> {
    return this.salesService.update(id, payload as Partial<SaleEvent>);
  }

  @Roles('owner')
  @Delete(':id')
  async remove(@Param('id') id: string): Promise<boolean> {
    return this.salesService.remove(id);
  }
}
