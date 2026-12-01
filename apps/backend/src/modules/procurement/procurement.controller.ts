import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreatePurchaseDto, CreateSupplierDto } from './procurement.dto';
import { ProcurementService } from './procurement.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('procurement')
@Controller()
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class ProcurementController {
  constructor(private readonly procurementService: ProcurementService) {}

  @Get('suppliers')
  findSuppliers(@Req() request: AuthenticatedRequest) {
    return this.procurementService.findSuppliers(request.user.companyId);
  }

  @Post('suppliers')
  @ApiBody({ type: CreateSupplierDto })
  createSupplier(@Req() request: AuthenticatedRequest, @Body() input: CreateSupplierDto) {
    return this.procurementService.createSupplier(request.user.companyId, input);
  }

  @Get('purchases')
  findPurchases(@Req() request: AuthenticatedRequest) {
    return this.procurementService.findPurchases(request.user.companyId, request.user.branchId);
  }

  @Post('purchases')
  @ApiBody({ type: CreatePurchaseDto })
  createPurchase(@Req() request: AuthenticatedRequest, @Body() input: CreatePurchaseDto) {
    return this.procurementService.createPurchase(this.scope(request), input);
  }

  @Post('purchases/:purchaseId/receive')
  receivePurchase(@Req() request: AuthenticatedRequest, @Param('purchaseId') purchaseId: string) {
    return this.procurementService.receivePurchase(purchaseId, this.scope(request));
  }

  private scope(request: AuthenticatedRequest) {
    return {
      companyId: request.user.companyId,
      branchId: request.user.branchId,
      userId: request.user.id,
    };
  }
}
