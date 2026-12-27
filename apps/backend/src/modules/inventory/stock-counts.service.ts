import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { ProductViewer } from '../products/products.service';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import { OpenStockCountDto, SaveStockCountLinesDto } from './inventory.dto';
import { userDisplayName } from './user-name';
import { WarehousesService } from './warehouses.service';

const countInclude = {
  warehouse: { select: { id: true, name: true, branch: { select: { name: true } } } },
  lines: { orderBy: { productName: 'asc' as const } },
} satisfies Prisma.StockCountInclude;

type CountRecord = Prisma.StockCountGetPayload<{ include: typeof countInclude }>;

@Injectable()
export class StockCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly warehouses: WarehousesService,
  ) {}

  async findAll(viewer: ProductViewer) {
    const counts = await this.prisma.stockCount.findMany({
      where: {
        companyId: viewer.companyId,
        ...(viewer.roles.includes('owner') ? {} : { warehouse: { branchId: viewer.branchId } }),
      },
      include: countInclude,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return counts.map((count) => this.toView(count));
  }

  async open(viewer: ProductViewer, input: OpenStockCountDto) {
    return this.prisma.$transaction(async (tx) => {
      const warehouse = await this.warehouses.requireManaged(tx, viewer, input.warehouseId);
      await tx.$queryRaw`SELECT "id" FROM "Warehouse" WHERE "id" = ${warehouse.id} FOR UPDATE`;
      if (await tx.stockCount.findFirst({ where: { warehouseId: warehouse.id, status: 'open' } })) {
        throw new ConflictException('Un inventaire est déjà en cours dans ce dépôt.');
      }
      const count = await tx.stockCount.create({
        data: {
          companyId: viewer.companyId,
          warehouseId: warehouse.id,
          note: input.note?.trim() || null,
          createdById: viewer.id,
          createdByName: await userDisplayName(tx, viewer.id),
        },
        include: countInclude,
      });
      return this.toView(count);
    });
  }

  /** Enregistre des quantités comptées ; recompter un article remplace sa ligne. */
  async saveLines(viewer: ProductViewer, id: string, input: SaveStockCountLinesDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const count = await this.lockOpen(tx, viewer, id);
        const lines = [...input.lines].sort((left, right) => left.productId - right.productId);
        for (const line of lines) {
          const product = await this.stock.lockProduct(tx, viewer.companyId, line.productId);
          if (!product) throw new NotFoundException('Un des articles est introuvable.');
          assertQuantityFitsUnit(line.countedQuantity, product.unit, product.name);
          const data = {
            productName: product.name,
            unit: product.unit,
            expectedQuantity: await this.stock.quantityIn(tx, count.warehouseId, product.id),
            countedQuantity: line.countedQuantity,
            unitCost: product.averageCost,
            countedAt: new Date(),
          };
          await tx.stockCountLine.upsert({
            where: { countId_productId: { countId: id, productId: product.id } },
            create: { countId: id, productId: product.id, ...data },
            update: data,
          });
        }
        return this.load(tx, id);
      },
      { timeout: 60_000 },
    );
  }

  async removeLine(viewer: ProductViewer, id: string, productId: number) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, viewer, id);
      await tx.stockCountLine.deleteMany({ where: { countId: id, productId } });
      return this.load(tx, id);
    });
  }

  /**
   * Applique les écarts constatés au moment du comptage. Les articles non comptés
   * gardent leur stock.
   */
  async validate(viewer: ProductViewer, id: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const count = await this.lockOpen(tx, viewer, id);
        const lines = await tx.stockCountLine.findMany({
          where: { countId: id },
          orderBy: { productId: 'asc' },
        });
        if (lines.length === 0) throw new BadRequestException('Aucun article n’a été compté.');
        for (const line of lines) {
          const delta = roundQuantity(line.countedQuantity - line.expectedQuantity);
          const product = await this.stock.lockProduct(tx, viewer.companyId, line.productId);
          if (!product || (delta === 0 && product.stock !== null)) continue;
          await this.stock.move(tx, {
            companyId: viewer.companyId,
            warehouseId: count.warehouseId,
            productId: line.productId,
            delta,
            reason: 'inventory',
            countId: id,
            userId: viewer.id,
            startTracking: true,
            note: `Inventaire : compté ${line.countedQuantity}, théorique ${line.expectedQuantity}`,
          });
        }
        await tx.stockCount.update({
          where: { id },
          data: { status: 'validated', validatedById: viewer.id, validatedAt: new Date() },
        });
        return this.load(tx, id);
      },
      { timeout: 120_000 },
    );
  }

  async cancel(viewer: ProductViewer, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, viewer, id);
      await tx.stockCount.update({ where: { id }, data: { status: 'cancelled' } });
      return this.load(tx, id);
    });
  }

  private async lockOpen(tx: Prisma.TransactionClient, viewer: ProductViewer, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "StockCount" WHERE "id" = ${id} FOR UPDATE`;
    const count = await tx.stockCount.findFirst({ where: { id, companyId: viewer.companyId } });
    if (!count) throw new NotFoundException('Inventaire introuvable.');
    await this.warehouses.requireManaged(tx, viewer, count.warehouseId);
    if (count.status !== 'open') throw new ConflictException('Cet inventaire est déjà terminé.');
    return count;
  }

  private async load(tx: Prisma.TransactionClient, id: string) {
    return this.toView(await tx.stockCount.findUniqueOrThrow({ where: { id }, include: countInclude }));
  }

  private toView(count: CountRecord) {
    const lines = count.lines.map(({ countId: _countId, ...line }) => ({
      ...line,
      difference: roundQuantity(line.countedQuantity - line.expectedQuantity),
    }));
    return {
      id: count.id,
      status: count.status,
      note: count.note,
      createdAt: count.createdAt,
      createdByName: count.createdByName,
      validatedAt: count.validatedAt,
      warehouse: {
        id: count.warehouse.id,
        name: count.warehouse.name,
        branchName: count.warehouse.branch.name,
      },
      lines,
      differenceValue:
        Math.round(
          lines.reduce((sum, line) => sum + line.difference * (line.unitCost ?? 0), 0) * 1000,
        ) / 1000,
    };
  }
}
