import { Global, Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { PaymentModesService } from './payment-modes.service';
import { PosConfigService } from './pos-config.service';
import { PosController } from './pos.controller';
import { PromotionsService } from './promotions.service';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [PosController],
  providers: [PaymentModesService, PosConfigService, PromotionsService],
  exports: [PaymentModesService, PromotionsService],
})
export class PosModule {}
