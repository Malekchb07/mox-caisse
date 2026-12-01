import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreateCustomerDto, UpdateCustomerDto } from './customers.dto';
import { CustomersService } from './customers.service';

type AuthenticatedRequest = { user: { companyId: string } };

@ApiTags('customers')
@ApiBearerAuth()
@Controller('customers')
@UseGuards(RolesGuard)
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.customersService.findAll(request.user.companyId);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() payload: CreateCustomerDto) {
    return this.customersService.create(request.user.companyId, payload);
  }

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Patch(':id')
  update(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() payload: UpdateCustomerDto,
  ) {
    return this.customersService.update(request.user.companyId, id, payload);
  }

  @Roles('manager', 'owner')
  @Delete(':id')
  async remove(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ deleted: true }> {
    await this.customersService.remove(request.user.companyId, id);
    return { deleted: true };
  }
}
