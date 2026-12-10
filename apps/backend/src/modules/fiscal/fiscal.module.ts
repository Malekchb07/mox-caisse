import { Global, Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { CashRegistersService } from './cash-registers.service';
import { FiscalTransmissionService } from './fiscal-transmission.service';
import { FiscalController } from './fiscal.controller';
import { FiscalService } from './fiscal.service';

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [FiscalController],
  providers: [FiscalService, FiscalTransmissionService, CashRegistersService],
  exports: [FiscalService, CashRegistersService],
})
export class FiscalModule {}
