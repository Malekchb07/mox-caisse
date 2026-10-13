import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { PaymentEvent } from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreatePaymentDto } from './payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('payments')
@Controller('payments')
@UseGuards(RolesGuard)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  async findAll(): Promise<PaymentEvent[]> {
    return this.paymentsService.findAll();
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<PaymentEvent | null> {
    return this.paymentsService.findById(id);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Post()
  @ApiBody({ type: CreatePaymentDto })
  async create(@Body() payload: CreatePaymentDto): Promise<PaymentEvent> {
    return this.paymentsService.create(payload);
  }

  @Roles('manager', 'owner')
  @Patch(':id')
  async update(@Param('id') id: string, @Body() payload: Partial<CreatePaymentDto>): Promise<PaymentEvent | null> {
    return this.paymentsService.update(id, payload as Partial<PaymentEvent>);
  }

  @Roles('owner')
  @Delete(':id')
  async remove(@Param('id') id: string): Promise<boolean> {
    return this.paymentsService.remove(id);
  }
}
