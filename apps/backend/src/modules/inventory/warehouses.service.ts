import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Warehouse } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { ProductViewer } from '../products/products.service';
import { StockService } from '../stock/stock.service';
import { SaveWarehouseDto } from './inventory.dto';

@Injectable()
export class WarehousesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  async findAll(viewer: ProductViewer) {
    // Un établissement créé hors de l'application obtient ici son dépôt de vente.
    await this.prisma.$transaction((tx) =>
      this.stock.ensureMainWarehouse(tx, viewer.companyId, viewer.branchId),
    );
    const warehouses = await this.prisma.warehouse.findMany({
      where: { companyId: viewer.companyId },
      include: { branch: { select: { name: true } } },
      orderBy: [{ branch: { name: 'asc' } }, { createdAt: 'asc' }],
    });
    return warehouses.map((warehouse) => ({
      id: warehouse.id,
      name: warehouse.name,
      branchId: warehouse.branchId,
      branchName: warehouse.branch.name,
      isActive: warehouse.isActive,
      isMain: warehouse.id === warehouse.branchId,
      canManage: this.canManage(viewer, warehouse),
    }));
  }

  async create(viewer: ProductViewer, input: SaveWarehouseDto) {
    if (!input.name?.trim()) throw new BadRequestException('Le nom du dépôt est obligatoire.');
    const branch = await this.prisma.branch.findFirst({
      where: { id: input.branchId ?? viewer.branchId, companyId: viewer.companyId },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');
    const name = input.name.trim();
    return this.guardName(() =>
      this.prisma.warehouse.create({
        data: { companyId: viewer.companyId, branchId: branch.id, name },
      }),
    );
  }

  async update(viewer: ProductViewer, id: string, input: SaveWarehouseDto) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id, companyId: viewer.companyId },
    });
    if (!warehouse) throw new NotFoundException('Dépôt introuvable.');
    if (input.isActive === false) {
      if (warehouse.id === warehouse.branchId) {
        throw new BadRequestException('Le dépôt de vente d’un établissement reste toujours actif.');
      }
      const held = await this.prisma.stockLevel.count({
        where: { warehouseId: id, quantity: { not: 0 } },
      });
      if (held > 0) {
        throw new ConflictException('Ce dépôt contient encore du stock : transférez-le d’abord.');
      }
    }
    return this.guardName(() =>
      this.prisma.warehouse.update({
        where: { id },
        data: { name: input.name?.trim(), isActive: input.isActive },
      }),
    );
  }

  /** Quantités et valeur au coût moyen d'un dépôt. */
  async levels(viewer: ProductViewer, warehouseId: string) {
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: warehouseId, companyId: viewer.companyId },
    });
    if (!warehouse) throw new NotFoundException('Dépôt introuvable.');
    const levels = await this.prisma.stockLevel.findMany({
      where: { warehouseId },
      include: {
        product: { select: { name: true, barcode: true, unit: true, category: true, averageCost: true } },
      },
      orderBy: { product: { name: 'asc' } },
    });
    const items = levels.map(({ product, productId, quantity }) => ({
      productId,
      ...product,
      quantity,
      value:
        product.averageCost === null ? null : Math.round(product.averageCost * quantity * 1000) / 1000,
    }));
    return {
      warehouseId,
      items,
      totalValue:
        Math.round(items.reduce((sum, item) => sum + (item.value ?? 0), 0) * 1000) / 1000,
      /** Articles en stock sans coût connu : leur valeur manque au total. */
      withoutCost: items.filter((item) => item.value === null && item.quantity !== 0).length,
    };
  }

  /** Un gérant agit sur les dépôts de son établissement ; le propriétaire, sur tous. */
  canManage(viewer: ProductViewer, warehouse: Pick<Warehouse, 'branchId'>): boolean {
    return viewer.roles.includes('owner') || warehouse.branchId === viewer.branchId;
  }

  async requireManaged(
    tx: Prisma.TransactionClient,
    viewer: ProductViewer,
    warehouseId: string,
  ): Promise<Warehouse> {
    if (warehouseId === viewer.branchId) {
      await this.stock.ensureMainWarehouse(tx, viewer.companyId, viewer.branchId);
    }
    const warehouse = await this.stock.requireWarehouse(tx, viewer.companyId, warehouseId);
    if (!this.canManage(viewer, warehouse)) {
      throw new ForbiddenException('Ce dépôt appartient à un autre établissement.');
    }
    return warehouse;
  }

  private async guardName<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Un dépôt de cet établissement porte déjà ce nom.');
      }
      throw error;
    }
  }
}
