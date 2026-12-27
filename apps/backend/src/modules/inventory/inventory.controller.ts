import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { ProductViewer } from '../products/products.service';
import {
  AdjustStockDto,
  CreateStockDocumentDto,
  OpenStockCountDto,
  SaveStockCountLinesDto,
  SaveWarehouseDto,
  StockMovementQueryDto,
  WarehouseQueryDto,
} from './inventory.dto';
import { InventoryService } from './inventory.service';
import { StockCountsService } from './stock-counts.service';
import { StockDocumentsService } from './stock-documents.service';
import { WarehousesService } from './warehouses.service';

type AuthenticatedRequest = { user: ProductViewer };

@ApiTags('inventory')
@ApiBearerAuth()
@Controller('inventory')
@UseGuards(RolesGuard)
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    private readonly warehouses: WarehousesService,
    private readonly documents: StockDocumentsService,
    private readonly counts: StockCountsService,
  ) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get('alerts')
  findAlerts(@Req() request: AuthenticatedRequest) {
    return this.inventoryService.findAlerts(request.user);
  }

  @Roles('seller', 'manager', 'owner')
  @Get('movements')
  findMovements(@Req() request: AuthenticatedRequest, @Query() query: StockMovementQueryDto) {
    return this.inventoryService.findMovements(request.user, query);
  }

  @Roles('manager', 'owner')
  @Post('products/:productId/adjustments')
  adjustStock(
    @Req() request: AuthenticatedRequest,
    @Param('productId', ParseIntPipe) productId: number,
    @Body() input: AdjustStockDto,
  ) {
    return this.inventoryService.adjustStock(request.user, productId, input);
  }

  // Dépôts

  @Roles('manager', 'owner')
  @Get('warehouses')
  findWarehouses(@Req() request: AuthenticatedRequest) {
    return this.warehouses.findAll(request.user);
  }

  @Roles('owner')
  @Post('warehouses')
  createWarehouse(@Req() request: AuthenticatedRequest, @Body() input: SaveWarehouseDto) {
    return this.warehouses.create(request.user, input);
  }

  @Roles('owner')
  @Patch('warehouses/:id')
  updateWarehouse(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: SaveWarehouseDto,
  ) {
    return this.warehouses.update(request.user, id, input);
  }

  @Roles('manager', 'owner')
  @Get('levels')
  findLevels(@Req() request: AuthenticatedRequest, @Query() query: WarehouseQueryDto) {
    return this.warehouses.levels(request.user, query.warehouseId);
  }

  // Bons d'entrée, de sortie et de transfert

  @Roles('manager', 'owner')
  @Get('documents')
  findDocuments(@Req() request: AuthenticatedRequest) {
    return this.documents.findAll(request.user);
  }

  @Roles('manager', 'owner')
  @Post('documents')
  createDocument(@Req() request: AuthenticatedRequest, @Body() input: CreateStockDocumentDto) {
    return this.documents.create(request.user, input);
  }

  // Inventaires

  @Roles('manager', 'owner')
  @Get('counts')
  findCounts(@Req() request: AuthenticatedRequest) {
    return this.counts.findAll(request.user);
  }

  @Roles('manager', 'owner')
  @Post('counts')
  openCount(@Req() request: AuthenticatedRequest, @Body() input: OpenStockCountDto) {
    return this.counts.open(request.user, input);
  }

  @Roles('manager', 'owner')
  @Put('counts/:id/lines')
  saveCountLines(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: SaveStockCountLinesDto,
  ) {
    return this.counts.saveLines(request.user, id, input);
  }

  @Roles('manager', 'owner')
  @Delete('counts/:id/lines/:productId')
  removeCountLine(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Param('productId', ParseIntPipe) productId: number,
  ) {
    return this.counts.removeLine(request.user, id, productId);
  }

  @Roles('manager', 'owner')
  @Post('counts/:id/validate')
  validateCount(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.counts.validate(request.user, id);
  }

  @Roles('manager', 'owner')
  @Post('counts/:id/cancel')
  cancelCount(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.counts.cancel(request.user, id);
  }
}
