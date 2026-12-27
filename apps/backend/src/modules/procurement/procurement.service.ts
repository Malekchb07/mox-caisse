import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { assertQuantityFitsUnit } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import { CreatePurchaseDto, CreateSupplierDto } from './procurement.dto';

type Scope = { companyId: string; branchId: string; userId: string };
const purchaseInclude = {
  supplier: { select: { id: true, name: true } },
  items: { orderBy: { productName: 'asc' as const } },
};

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
  ) {}

  findSuppliers(companyId: string) {
    return this.prisma.supplier.findMany({
      where: { companyId },
      orderBy: { name: 'asc' },
    });
  }

  async createSupplier(companyId: string, input: CreateSupplierDto) {
    const name = input.name.trim();
    const existing = await this.prisma.supplier.findFirst({
      where: { companyId, name },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException('Un fournisseur porte déjà ce nom dans l’entreprise.');
    return this.prisma.supplier.create({
      data: {
        companyId,
        name,
        phone: input.phone?.trim() || null,
        email: input.email?.trim() || null,
        address: input.address?.trim() || null,
      },
    });
  }

  findPurchases(companyId: string, branchId: string) {
    return this.prisma.purchase.findMany({
      where: { companyId, branchId },
      include: purchaseInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async createPurchase(scope: Scope, input: CreatePurchaseDto) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, companyId: scope.companyId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');
    const supplier = await this.prisma.supplier.findFirst({
      where: { id: input.supplierId, companyId: scope.companyId },
      select: { id: true },
    });
    if (!supplier) throw new NotFoundException('Fournisseur introuvable dans cette entreprise.');
    const products = await this.prisma.product.findMany({
      where: {
        companyId: scope.companyId,
        id: { in: input.items.map((item) => item.productId) },
      },
      select: { id: true, name: true, unit: true },
    });
    if (products.length !== input.items.length) {
      throw new NotFoundException(
        'Un ou plusieurs produits sont introuvables dans cette entreprise.',
      );
    }
    const productsById = new Map(products.map((product) => [product.id, product]));
    for (const item of input.items) {
      const product = productsById.get(item.productId)!;
      assertQuantityFitsUnit(item.quantity, product.unit, product.name);
    }
    const items = input.items.map((item) => ({
      productId: item.productId,
      productName: productsById.get(item.productId)!.name,
      quantity: item.quantity,
      unitCost: item.unitCost,
      lineTotal: this.roundTnd(item.quantity * item.unitCost),
    }));

    return this.prisma.purchase.create({
      data: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        supplierId: supplier.id,
        createdById: scope.userId,
        totalAmount: this.roundTnd(items.reduce((sum, item) => sum + item.lineTotal, 0)),
        items: { create: items },
      },
      include: purchaseInclude,
    });
  }

  async receivePurchase(purchaseId: string, scope: Scope) {
    return this.prisma.$transaction(async (tx) => {
      const purchase = await tx.purchase.findFirst({
        where: {
          id: purchaseId,
          companyId: scope.companyId,
          branchId: scope.branchId,
        },
        select: { id: true },
      });
      if (!purchase) throw new NotFoundException('Achat introuvable dans cet établissement.');
      await tx.$queryRaw`SELECT "id" FROM "Purchase" WHERE "id" = ${purchaseId} FOR UPDATE`;
      const current = await tx.purchase.findUniqueOrThrow({
        where: { id: purchaseId },
        include: { items: true },
      });
      if (current.status !== 'draft') {
        if (current.status === 'received')
          throw new ConflictException('Cet achat est déjà réceptionné.');
        throw new ConflictException('Cet achat ne peut pas être réceptionné.');
      }

      const warehouseId = await this.stock.ensureMainWarehouse(tx, scope.companyId, scope.branchId);
      for (const item of [...current.items].sort((left, right) => left.productId - right.productId)) {
        await this.stock.move(tx, {
          companyId: scope.companyId,
          warehouseId,
          productId: item.productId,
          productName: item.productName,
          purchaseId,
          userId: scope.userId,
          delta: item.quantity,
          reason: 'purchase',
          incomingUnitCost: item.unitCost,
          startTracking: true,
          note: `Réception achat ${purchaseId}`,
        });
      }

      const received = await tx.purchase.update({
        where: { id: purchaseId },
        data: {
          status: 'received',
          receivedById: scope.userId,
          receivedAt: new Date(),
        },
        include: purchaseInclude,
      });
      return received;
    });
  }

  private roundTnd(amount: number) {
    return Math.round((amount + Number.EPSILON) * 1000) / 1000;
  }
}
