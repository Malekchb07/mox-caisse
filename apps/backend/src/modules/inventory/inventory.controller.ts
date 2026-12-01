import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AdjustStockDto, StockMovementQueryDto } from './inventory.dto';
import { InventoryService } from './inventory.service';

type AuthenticatedRequest = { user: { companyId: string; id: string } };

@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory')
@UseGuards(RolesGuard)
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get('alerts')
  findAlerts(@Req() request: AuthenticatedRequest) {
    return this.inventoryService.findAlerts(request.user.companyId);
  }

  @Roles('seller', 'manager', 'owner')
  @Get('movements')
  findMovements(@Req() request: AuthenticatedRequest, @Query() query: StockMovementQueryDto) {
    return this.inventoryService.findMovements(request.user.companyId, query.productId);
  }

  @Roles('manager', 'owner')
  @Post('products/:productId/adjustments')
  adjustStock(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseIntPipe) productId: number,
    @Body() input: AdjustStockDto,
  ) {
    return this.inventoryService.adjustStock(
      request.user.companyId,
      request.user.id,
      productId,
      input,
    );
  }
}
