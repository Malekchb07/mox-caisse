import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockMovementReason } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { AdjustStockDto } from './inventory.dto';

const productSelect = {
  id: true,
  name: true,
  price: true,
  barcode: true,
  category: true,
  stock: true,
  lowStockThreshold: true,
  imageUrl: true,
} satisfies Prisma.ProductSelect;

const movementInclude = {
  user: {
    select: {
      firstName: true,
      lastName: true,
      email: true,
    },
  },
} satisfies Prisma.StockMovementInclude;

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService) {}

  async findAlerts(companyId: string) {
    const products = await this.prisma.product.findMany({
      where: { companyId, stock: { not: null } },
      select: productSelect,
      orderBy: { stock: 'asc' },
    });
    return products.filter(
      (product) => product.stock !== null && product.stock <= product.lowStockThreshold,
    );
  }

  findMovements(companyId: string, productId?: number) {
    return this.prisma.stockMovement.findMany({
      where: { companyId, ...(productId === undefined ? {} : { productId }) },
      include: movementInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async adjustStock(companyId: string, userId: string, productId: number, input: AdjustStockDto) {
    if (input.expectedStock === undefined) {
      throw new BadRequestException(
        'Le stock affiché est requis pour éviter un écrasement concurrent.',
      );
    }
    if (input.reason === 'entry' && input.quantity <= 0) {
      throw new BadRequestException('Une entrée de stock doit être supérieure à zéro.');
    }
    const note = input.note?.trim() || null;
    if (input.reason === 'correction' && !note) {
      throw new BadRequestException('Une justification est obligatoire pour une correction.');
    }

    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: productId, companyId },
        select: productSelect,
      });
      if (!product) throw new NotFoundException('Produit introuvable.');
      if (product.stock !== input.expectedStock) {
        throw new ConflictException(
          'Le stock a changé depuis son affichage. Rechargez le produit avant de le corriger.',
        );
      }

      const currentStock = product.stock ?? 0;
      const nextStock = input.reason === 'entry' ? currentStock + input.quantity : input.quantity;
      const quantityDelta = nextStock - currentStock;
      const updated = await tx.product.updateMany({
        where: { id: productId, companyId, stock: product.stock },
        data: { stock: nextStock },
      });
      if (updated.count !== 1) {
        throw new ConflictException(
          'Le stock a changé pendant la correction. Rechargez le produit puis réessayez.',
        );
      }

      await tx.stockMovement.create({
        data: {
          companyId,
          productId,
          productName: product.name,
          quantityDelta,
          reason:
            input.reason === 'entry' ? StockMovementReason.entry : StockMovementReason.correction,
          note,
          userId,
        },
      });

      const saved = await tx.product.findUnique({
        where: { id: productId },
        select: productSelect,
      });
      if (!saved) throw new NotFoundException('Produit introuvable après la mise à jour.');
      return saved;
    });
  }
}
