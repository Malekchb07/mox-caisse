import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockMovementReason } from '@prisma/client';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { ProductPromotion } from '@caisse/types';

import { PromotionsService } from '../pos/promotions.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertQuantityFitsUnit } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import { FamiliesService } from './families.service';
import { getProductImageDirectory } from './product-images.storage';
import { decodeCsv, parseProductsCsv, toProductsCsv } from './products.csv';
import { CreateProductDto, UpdateProductDto } from './products.dto';

const productSelect = {
  id: true,
  name: true,
  price: true,
  barcode: true,
  category: true,
  familyId: true,
  unit: true,
  purchasePrice: true,
  averageCost: true,
  stock: true,
  lowStockThreshold: true,
  taxRate: true,
  imageUrl: true,
} satisfies Prisma.ProductSelect;

type ProductRecord = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

/** Utilisateur qui consulte : ses dépôt et droits déterminent ce qui est renvoyé. */
export type ProductViewer = { companyId: string; branchId: string; id: string; roles: string[] };

type ProductView = Omit<ProductRecord, 'purchasePrice' | 'averageCost'> & {
  /** Quantité tous dépôts confondus ; `stock` est celle du magasin de l'utilisateur. */
  totalStock: number | null;
  /** Promotions en cours ou à venir ; la caisse applique la meilleure à l'heure de la vente. */
  promotions?: ProductPromotion[];
  purchasePrice?: number | null;
  averageCost?: number | null;
};

const MAX_IMPORT_ROWS = 5000;

export function canSeeCosts(viewer: { roles: string[] }): boolean {
  return viewer.roles.includes('manager') || viewer.roles.includes('owner');
}

@Injectable()
export class ProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly families: FamiliesService,
    private readonly promotions: PromotionsService,
  ) {}

  async findAll(viewer: ProductViewer): Promise<ProductView[]> {
    const products = await this.prisma.product.findMany({
      where: { companyId: viewer.companyId },
      select: productSelect,
      orderBy: { name: 'asc' },
    });
    return this.toViews(viewer, products);
  }

  async findAlerts(viewer: ProductViewer): Promise<ProductView[]> {
    const products = await this.findAll(viewer);
    return products
      .filter((product) => product.stock !== null && product.stock <= product.lowStockThreshold)
      .sort((left, right) => left.stock! - right.stock!);
  }

  async findOne(viewer: ProductViewer, id: number): Promise<ProductView> {
    return this.toView(viewer, await this.findById(viewer.companyId, id));
  }

  async create(viewer: ProductViewer, payload: CreateProductDto): Promise<ProductView> {
    return this.guardBarcode(async () => {
      const id = await this.prisma.$transaction((tx) => this.createInTx(tx, viewer, payload));
      return this.findOne(viewer, id);
    });
  }

  async update(viewer: ProductViewer, id: number, payload: UpdateProductDto): Promise<ProductView> {
    this.assertCostAccess(viewer, payload.purchasePrice);
    return this.guardBarcode(async () => {
      await this.prisma.$transaction((tx) => this.updateInTx(tx, viewer.companyId, id, payload));
      return this.findOne(viewer, id);
    });
  }

  async exportCsv(viewer: ProductViewer): Promise<string> {
    return toProductsCsv(
      (await this.findAll(viewer)).map((product) => ({
        ...product,
        purchasePrice: product.purchasePrice ?? null,
      })),
    );
  }

  /**
   * Import Excel (CSV) : crée ou met à jour selon le code-barres, tout ou rien.
   * Le stock n'est repris que pour un nouvel article ; ensuite, il se corrige par
   * un inventaire afin de garder une trace.
   */
  async importCsv(viewer: ProductViewer, file: Buffer, dryRun: boolean) {
    const { products, errors } = parseProductsCsv(decodeCsv(file));
    if (products.length > MAX_IMPORT_ROWS) {
      throw new BadRequestException(`${MAX_IMPORT_ROWS} articles maximum par fichier.`);
    }
    const existing = new Map(
      (
        await this.prisma.product.findMany({
          where: { companyId: viewer.companyId, barcode: { in: products.map((row) => row.barcode) } },
          select: { id: true, barcode: true },
        })
      ).map((product) => [product.barcode, product.id]),
    );
    const result = {
      created: products.filter((row) => !existing.has(row.barcode)).length,
      updated: products.filter((row) => existing.has(row.barcode)).length,
      ignoredStock: products.filter((row) => existing.has(row.barcode) && row.stock !== null).length,
      errors: errors.slice(0, 100),
      errorCount: errors.length,
      applied: false,
    };
    if (dryRun || errors.length > 0) return result;

    await this.guardBarcode(() =>
      this.prisma.$transaction(
        async (tx) => {
          for (const { line: _line, stock, purchasePrice, ...row } of products) {
            const id = existing.get(row.barcode);
            // Une cellule de coût vide ne doit pas effacer le coût déjà connu.
            const data = purchasePrice === null ? row : { ...row, purchasePrice };
            if (id === undefined) await this.createInTx(tx, viewer, { ...data, stock });
            else await this.updateInTx(tx, viewer.companyId, id, data);
          }
        },
        { timeout: 120_000 },
      ),
    );
    return { ...result, applied: true };
  }

  async remove(companyId: string, id: number): Promise<void> {
    const product = await this.findById(companyId, id);
    await this.prisma.product.delete({ where: { id: product.id } });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
  }

  async setImage(viewer: ProductViewer, id: number, file: Express.Multer.File): Promise<ProductView> {
    const { companyId } = viewer;
    let product: ProductRecord;
    try {
      product = await this.findById(companyId, id);
    } catch (error) {
      await unlink(file.path);
      throw error;
    }
    const imageUrl = `/uploads/products/${basename(file.filename)}`;
    const updated = await this.prisma.product.update({
      where: { id: product.id },
      data: { imageUrl },
      select: productSelect,
    });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
    return this.toView(viewer, updated);
  }

  async removeImage(viewer: ProductViewer, id: number): Promise<ProductView> {
    const product = await this.findById(viewer.companyId, id);
    const updated = await this.prisma.product.update({
      where: { id: product.id },
      data: { imageUrl: null },
      select: productSelect,
    });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
    return this.toView(viewer, updated);
  }

  private async createInTx(
    tx: Prisma.TransactionClient,
    viewer: ProductViewer,
    payload: CreateProductDto,
  ): Promise<number> {
    this.assertCostAccess(viewer, payload.purchasePrice);
    const { stock, category, familyId, purchasePrice, ...data } = payload;
    const family = await this.families.resolve(tx, viewer.companyId, { category, familyId });
    const product = await tx.product.create({
      data: {
        ...data,
        ...family,
        purchasePrice,
        averageCost: purchasePrice,
        companyId: viewer.companyId,
      },
      select: { id: true, name: true, unit: true },
    });
    if (stock !== undefined && stock !== null) {
      assertQuantityFitsUnit(stock, product.unit, product.name);
      await this.stock.move(tx, {
        companyId: viewer.companyId,
        warehouseId: await this.stock.ensureMainWarehouse(tx, viewer.companyId, viewer.branchId),
        productId: product.id,
        delta: stock,
        reason: StockMovementReason.entry,
        note: 'Stock initial à la création du produit',
        userId: viewer.id,
        startTracking: true,
      });
    }
    return product.id;
  }

  private async updateInTx(
    tx: Prisma.TransactionClient,
    companyId: string,
    id: number,
    payload: UpdateProductDto,
  ): Promise<void> {
    const product = await this.stock.lockProduct(tx, companyId, id);
    if (!product) throw new NotFoundException('Produit introuvable.');
    const { category, familyId, purchasePrice, ...data } = payload;
    if (data.unit === 'piece' && product.unit !== 'piece') {
      const levels = await tx.stockLevel.findMany({ where: { productId: id } });
      for (const level of levels) assertQuantityFitsUnit(level.quantity, 'piece', product.name);
    }
    await tx.product.update({
      where: { id },
      data: {
        ...data,
        ...(await this.families.resolve(tx, companyId, { category, familyId })),
        ...(purchasePrice === undefined ? {} : { purchasePrice }),
        // Le coût moyen vient des entrées ; une saisie ne sert qu'à l'initialiser.
        ...(purchasePrice != null && product.averageCost === null
          ? { averageCost: purchasePrice }
          : {}),
      },
    });
  }

  private assertCostAccess(viewer: ProductViewer, purchasePrice?: number | null): void {
    if (purchasePrice !== undefined && !canSeeCosts(viewer)) {
      throw new ForbiddenException('Le prix d’achat est réservé aux responsables.');
    }
  }

  private async toView(viewer: ProductViewer, product: ProductRecord): Promise<ProductView> {
    return (await this.toViews(viewer, [product]))[0]!;
  }

  private async toViews(viewer: ProductViewer, products: ProductRecord[]): Promise<ProductView[]> {
    const levels = await this.prisma.stockLevel.findMany({
      where: {
        product: { companyId: viewer.companyId },
        ...(products.length === 1 ? { productId: products[0]!.id } : {}),
      },
      select: { productId: true, warehouseId: true, quantity: true },
    });
    const promotions = await this.promotions.forProducts(
      this.prisma,
      viewer.companyId,
      products,
      new Date(),
    );
    const located = new Set(levels.map((level) => level.productId));
    const inShop = new Map(
      levels
        .filter((level) => level.warehouseId === viewer.branchId)
        .map((level) => [level.productId, level.quantity]),
    );
    return products.map(({ purchasePrice, averageCost, ...product }) => ({
      ...product,
      stock:
        product.stock === null || !located.has(product.id)
          ? product.stock
          : (inShop.get(product.id) ?? 0),
      totalStock: product.stock,
      ...(promotions.has(product.id) ? { promotions: promotions.get(product.id) } : {}),
      ...(canSeeCosts(viewer) ? { purchasePrice, averageCost } : {}),
    }));
  }

  private async findById(companyId: string, id: number): Promise<ProductRecord> {
    const product = await this.prisma.product.findFirst({
      where: { id, companyId },
      select: productSelect,
    });
    if (!product) throw new NotFoundException('Produit introuvable.');
    return product;
  }

  private async removeImageFile(imageUrl: string): Promise<void> {
    const filename = basename(imageUrl);
    await unlink(join(getProductImageDirectory(), filename)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      },
    );
  }

  private async guardBarcode<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (this.isDuplicateBarcode(error)) {
        throw new ConflictException(
          'Ce code-barres est déjà utilisé par un produit de cet établissement.',
        );
      }
      throw error;
    }
  }

  private isDuplicateBarcode(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
