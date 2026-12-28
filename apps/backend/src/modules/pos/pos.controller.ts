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
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaymentModesService } from './payment-modes.service';
import { PosConfigService } from './pos-config.service';
import {
  CreatePaymentModeDto,
  PromotionDto,
  QuickKeysDto,
  ScaleFormatsDto,
  UpdatePaymentModeDto,
} from './pos.dto';
import { PromotionsService } from './promotions.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('pos')
@ApiBearerAuth()
@Controller('pos')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class PosController {
  constructor(
    private readonly config: PosConfigService,
    private readonly paymentModes: PaymentModesService,
    private readonly promotions: PromotionsService,
  ) {}

  /** Réglages lus par chaque caisse à la connexion. */
  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get('config')
  getConfig(@Req() request: AuthenticatedRequest) {
    return this.config.get(request.user);
  }

  @Get('payment-modes')
  listPaymentModes(@Req() request: AuthenticatedRequest) {
    return this.paymentModes.list(request.user.companyId);
  }

  @Post('payment-modes')
  createPaymentMode(@Req() request: AuthenticatedRequest, @Body() input: CreatePaymentModeDto) {
    return this.paymentModes.create(request.user.companyId, input);
  }

  @Patch('payment-modes/:id')
  updatePaymentMode(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: UpdatePaymentModeDto,
  ) {
    return this.paymentModes.update(request.user.companyId, id, input);
  }

  @Put('quick-keys')
  saveQuickKeys(@Req() request: AuthenticatedRequest, @Body() input: QuickKeysDto) {
    return this.config.saveQuickKeys(request.user, input.keys);
  }

  @Put('scale-formats')
  saveScaleFormats(@Req() request: AuthenticatedRequest, @Body() input: ScaleFormatsDto) {
    return this.config.saveScaleFormats(request.user.companyId, input.formats);
  }

  @Get('promotions')
  listPromotions(@Req() request: AuthenticatedRequest) {
    return this.promotions.list(request.user.companyId);
  }

  @Post('promotions')
  createPromotion(@Req() request: AuthenticatedRequest, @Body() input: PromotionDto) {
    return this.promotions.create(request.user.companyId, input);
  }

  @Put('promotions/:id')
  updatePromotion(
    @Req() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() input: PromotionDto,
  ) {
    return this.promotions.update(request.user.companyId, id, input);
  }

  @Delete('promotions/:id')
  async removePromotion(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.promotions.remove(request.user.companyId, id);
    return { deleted: true };
  }
}
