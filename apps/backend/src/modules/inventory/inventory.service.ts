import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { canSeeCosts, ProductsService, ProductViewer } from '../products/products.service';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import { AdjustStockDto, StockMovementQueryDto } from './inventory.dto';

const movementInclude = {
  user: { select: { firstName: true, lastName: true, email: true } },
  warehouse: { select: { id: true, name: true } },
} satisfies Prisma.StockMovementInclude;

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly products: ProductsService,
    private readonly stock: StockService,
  ) {}

  findAlerts(viewer: ProductViewer) {
    return this.products.findAlerts(viewer);
  }

  async findMovements(viewer: ProductViewer, query: StockMovementQueryDto) {
    const movements = await this.prisma.stockMovement.findMany({
      where: {
        companyId: viewer.companyId,
        productId: query.productId,
        warehouseId: query.warehouseId,
      },
      include: movementInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return movements.map(({ unitCost, ...movement }) =>
      canSeeCosts(viewer) ? { ...movement, unitCost } : movement,
    );
  }

  /** Entrée ou correction rapide, dans le dépôt de vente de l'utilisateur. */
  async adjustStock(viewer: ProductViewer, productId: number, input: AdjustStockDto) {
    const { expectedStock } = input;
    if (expectedStock === undefined) {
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
    const product = await this.products.findOne(viewer, productId);
    assertQuantityFitsUnit(input.quantity, product.unit, product.name);

    await this.prisma.$transaction(async (tx) =>
      this.stock.move(tx, {
        companyId: viewer.companyId,
        warehouseId: await this.stock.ensureMainWarehouse(tx, viewer.companyId, viewer.branchId),
        productId,
        delta:
          input.reason === 'entry'
            ? input.quantity
            : roundQuantity(input.quantity - (expectedStock ?? 0)),
        expectedQuantity: expectedStock,
        reason: input.reason,
        note,
        userId: viewer.id,
        startTracking: true,
      }),
    );
    return this.products.findOne(viewer, productId);
  }
}
