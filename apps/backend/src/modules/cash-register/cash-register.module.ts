import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { CashRegisterController } from './cash-register.controller';
import { CashRegisterService } from './cash-register.service';
import { SafeService } from './safe.service';

@Module({
  imports: [PrismaModule],
  controllers: [CashRegisterController],
  providers: [CashRegisterService, SafeService],
  exports: [CashRegisterService],
})
export class CashRegisterModule {}
