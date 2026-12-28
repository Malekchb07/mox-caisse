import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { PaymentEvent } from '@caisse/types';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaymentsService } from './payments.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string } };

@ApiTags('payments')
@Controller('payments')
@UseGuards(RolesGuard)
@Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest): Promise<PaymentEvent[]> {
    return this.paymentsService.findAll(request.user);
  }

  @Get(':id')
  findOne(@Req() request: AuthenticatedRequest, @Param('id') id: string): Promise<PaymentEvent> {
    return this.paymentsService.findById(request.user, id);
  }
}
