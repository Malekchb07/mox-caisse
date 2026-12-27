import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { FamiliesController } from './families.controller';
import { FamiliesService } from './families.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  imports: [PrismaModule],
  controllers: [ProductsController, FamiliesController],
  providers: [ProductsService, FamiliesService],
  exports: [ProductsService],
})
export class ProductsModule {}
