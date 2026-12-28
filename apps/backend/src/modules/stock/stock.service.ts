import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, ProductUnit, StockMovement, StockMovementReason } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { retryStartup } from '../prisma/retry-startup';
import { roundQuantity } from './quantity';

type Tx = Prisma.TransactionClient;

export type StockMove = {
  companyId: string;
  warehouseId: string;
  productId: number;
  /** Quantité signée : négative pour une sortie. */
  delta: number;
  reason: StockMovementReason;
  userId: string;
  productName?: string;
  saleId?: string;
  refundId?: string;
  purchaseId?: string;
  documentId?: string;
  countId?: string;
  note?: string | null;
  /** Coût d'achat hors taxes d'une entrée : met à jour le coût moyen pondéré. */
  incomingUnitCost?: number;
  /** Coût d'une entrée annulée : la retire du coût moyen pondéré. */
  reversedUnitCost?: number;
  /** Commence le suivi d'un article qui n'était pas suivi en stock. */
  startTracking?: boolean;
  /** Quantité attendue dans le dépôt ; refuse le mouvement si elle a changé. */
  expectedQuantity?: number | null;
};

type LockedProduct = {
  id: number;
  name: string;
  unit: ProductUnit;
  stock: number | null;
  averageCost: number | null;
};

const MAIN_WAREHOUSE_NAME = 'Magasin';

/**
 * Point de passage unique des mouvements de stock : le niveau du dépôt, le total
 * de l'article, le coût moyen et la ligne d'historique changent ensemble, dans la
 * transaction de l'opération qui les provoque.
 */
@Injectable()
export class StockService implements OnModuleInit {
  private readonly logger = new Logger(StockService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Reprend les bases antérieures aux dépôts ; sans effet quand tout est à jour. */
  onModuleInit(): Promise<void> {
    return retryStartup(() => this.catchUp());
  }

  private async catchUp(): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('caisse_stock_backfill'))::text AS locked`;
        await tx.$executeRaw`
          INSERT INTO "Warehouse" ("id", "companyId", "branchId", "name", "updatedAt")
          SELECT "id", "companyId", "id", ${MAIN_WAREHOUSE_NAME}, NOW() FROM "Branch"
          ON CONFLICT DO NOTHING`;
        const levels = await tx.$executeRaw`
          INSERT INTO "StockLevel" ("warehouseId", "productId", "quantity", "updatedAt")
          SELECT b."id", p."id", p."stock", NOW()
          FROM "Product" p
          JOIN LATERAL (
            SELECT "id" FROM "Branch" WHERE "companyId" = p."companyId"
            ORDER BY "createdAt", "id" LIMIT 1
          ) b ON TRUE
          WHERE p."stock" IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM "StockLevel" l WHERE l."productId" = p."id")`;
        await tx.$executeRaw`
          UPDATE "Product" p SET "averageCost" = last."unitCost", "purchasePrice" = last."unitCost"
          FROM (
            SELECT DISTINCT ON (i."productId") i."productId", i."unitCost"
            FROM "PurchaseItem" i JOIN "Purchase" a ON a."id" = i."purchaseId"
            WHERE a."receivedAt" IS NOT NULL AND i."productId" IS NOT NULL
            ORDER BY i."productId", a."receivedAt" DESC
          ) last
          WHERE last."productId" = p."id" AND p."averageCost" IS NULL AND p."purchasePrice" IS NULL`;
        await tx.$executeRaw`
          INSERT INTO "ProductFamily" ("id", "companyId", "name", "updatedAt")
          SELECT gen_random_uuid()::text, "companyId", TRIM("category"), NOW()
          FROM "Product" WHERE "familyId" IS NULL AND TRIM("category") <> ''
          GROUP BY "companyId", TRIM("category")
          ON CONFLICT DO NOTHING`;
        await tx.$executeRaw`
          UPDATE "Product" p SET "familyId" = f."id", "category" = f."name"
          FROM "ProductFamily" f
          WHERE p."familyId" IS NULL AND f."companyId" = p."companyId" AND f."name" = TRIM(p."category")`;
        if (levels > 0) {
          this.logger.log(
            `Stock de ${levels} article(s) rattaché au dépôt du premier établissement de chaque entreprise.`,
          );
        }
      },
      { timeout: 120_000 },
    );
  }

  /** Dépôt de vente d'un établissement (même identifiant), créé au besoin. */
  async ensureMainWarehouse(tx: Tx, companyId: string, branchId: string): Promise<string> {
    await tx.$executeRaw`
      INSERT INTO "Warehouse" ("id", "companyId", "branchId", "name", "updatedAt")
      SELECT "id", "companyId", "id", ${MAIN_WAREHOUSE_NAME}, NOW() FROM "Branch"
      WHERE "id" = ${branchId} AND "companyId" = ${companyId}
      ON CONFLICT DO NOTHING`;
    return branchId;
  }

  /**
   * NO KEY UPDATE et non UPDATE : les lignes de vente ou d'achat déjà écrites dans la
   * transaction tiennent un verrou de clé étrangère sur l'article. Avec UPDATE, deux
   * ventes simultanées du même article s'interbloquent.
   */
  async lockProduct(tx: Tx, companyId: string, productId: number): Promise<LockedProduct | null> {
    const rows = await tx.$queryRaw<LockedProduct[]>`
      SELECT "id", "name", "unit"::text AS "unit", "stock", "averageCost" FROM "Product"
      WHERE "id" = ${productId} AND "companyId" = ${companyId} FOR NO KEY UPDATE`;
    const product = rows[0];
    if (!product) return null;
    if (product.stock !== null) await this.adoptLegacyStock(tx, companyId, product);
    return product;
  }

  /** Quantité présente dans un dépôt (0 si l'article n'y est jamais entré). */
  async quantityIn(tx: Tx, warehouseId: string, productId: number): Promise<number> {
    const level = await tx.stockLevel.findUnique({
      where: { warehouseId_productId: { warehouseId, productId } },
      select: { quantity: true },
    });
    return level?.quantity ?? 0;
  }

  /** Applique un mouvement. Renvoie null si l'article n'est pas suivi en stock. */
  async move(tx: Tx, input: StockMove): Promise<StockMovement | null> {
    const product = await this.lockProduct(tx, input.companyId, input.productId);
    if (!product) throw new NotFoundException('Produit introuvable.');
    if (product.stock === null && !input.startTracking) return null;

    const current = await this.quantityIn(tx, input.warehouseId, input.productId);
    if (
      input.expectedQuantity !== undefined &&
      input.expectedQuantity !== (product.stock === null ? null : current)
    ) {
      throw new ConflictException(
        'Le stock a changé depuis son affichage. Rechargez le produit avant de le corriger.',
      );
    }
    const delta = roundQuantity(input.delta);
    const next = roundQuantity(current + delta);
    if (delta < 0 && next < 0) {
      throw new ConflictException(`Stock insuffisant pour ${product.name}.`);
    }

    await tx.stockLevel.upsert({
      where: {
        warehouseId_productId: { warehouseId: input.warehouseId, productId: input.productId },
      },
      create: { warehouseId: input.warehouseId, productId: input.productId, quantity: next },
      update: { quantity: next },
    });
    const cost = input.incomingUnitCost;
    await tx.product.update({
      where: { id: product.id },
      data: {
        stock: roundQuantity((product.stock ?? 0) + delta),
        ...(cost !== undefined && delta > 0
          ? {
              // Une unité gratuite baisse le coût moyen sans effacer le dernier prix payé.
              ...(cost > 0 ? { purchasePrice: cost } : {}),
              averageCost: this.weightedCost(product, delta, cost),
            }
          : {}),
        ...(input.reversedUnitCost !== undefined && delta < 0
          ? { averageCost: this.costWithout(product, -delta, input.reversedUnitCost) }
          : {}),
      },
    });
    return tx.stockMovement.create({
      data: {
        companyId: input.companyId,
        warehouseId: input.warehouseId,
        productId: product.id,
        productName: input.productName ?? product.name,
        saleId: input.saleId,
        refundId: input.refundId,
        purchaseId: input.purchaseId,
        documentId: input.documentId,
        countId: input.countId,
        userId: input.userId,
        quantityDelta: delta,
        reason: input.reason,
        note: input.note ?? null,
        unitCost: cost ?? product.averageCost,
      },
    });
  }

  /**
   * Sort du dépôt de l'établissement les quantités vendues, toujours dans le même
   * ordre d'articles pour que deux ventes simultanées ne se bloquent pas.
   */
  async moveSale(
    tx: Tx,
    scope: { companyId: string; branchId: string; userId: string },
    saleId: string,
    direction: 'sale' | 'return',
    lines: Array<{ productId: number | null; quantity: number; productName?: string }>,
    refundId?: string,
    /** Dépôt où la marchandise attend déjà ; sinon, celui de l'établissement. */
    preparedIn?: string | null,
  ): Promise<void> {
    const totals = new Map<number, { quantity: number; productName?: string }>();
    for (const line of lines) {
      if (line.productId === null) continue;
      const total = totals.get(line.productId);
      totals.set(line.productId, {
        quantity: roundQuantity((total?.quantity ?? 0) + line.quantity),
        productName: line.productName,
      });
    }
    if (totals.size === 0) return;
    const warehouseId =
      preparedIn ?? (await this.ensureMainWarehouse(tx, scope.companyId, scope.branchId));
    for (const [productId, total] of [...totals].sort(([left], [right]) => left - right)) {
      await this.move(tx, {
        companyId: scope.companyId,
        warehouseId,
        productId,
        productName: total.productName,
        delta: direction === 'sale' ? -total.quantity : total.quantity,
        reason: direction,
        saleId,
        refundId,
        userId: scope.userId,
      });
    }
  }

  async requireWarehouse(
    client: Tx | PrismaService,
    companyId: string,
    warehouseId: string,
  ) {
    const warehouse = await client.warehouse.findFirst({ where: { id: warehouseId, companyId } });
    if (!warehouse) throw new NotFoundException('Dépôt introuvable dans cette entreprise.');
    if (!warehouse.isActive) throw new BadRequestException('Ce dépôt est désactivé.');
    return warehouse;
  }

  /** Article dont le stock n'est encore dans aucun dépôt : il revient au premier. */
  private async adoptLegacyStock(tx: Tx, companyId: string, product: LockedProduct): Promise<void> {
    if (await tx.stockLevel.findFirst({ where: { productId: product.id } })) return;
    const branch = await tx.branch.findFirst({
      where: { companyId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!branch) return;
    await this.ensureMainWarehouse(tx, companyId, branch.id);
    await tx.stockLevel.create({
      data: { warehouseId: branch.id, productId: product.id, quantity: product.stock ?? 0 },
    });
  }

  /** Coût moyen avant une entrée annulée ; inchangé si le stock restant ne permet pas de le retrouver. */
  private costWithout(product: LockedProduct, removed: number, cost: number): number | null {
    if (product.averageCost === null) return null;
    const left = (product.stock ?? 0) - removed;
    const value = (product.stock ?? 0) * product.averageCost - removed * cost;
    if (left <= 0 || value < 0) return product.averageCost;
    return Math.round((value / left) * 100_000) / 100_000;
  }

  private weightedCost(product: LockedProduct, received: number, cost: number): number {
    const held = Math.max(0, product.stock ?? 0);
    const value = held * (product.averageCost ?? cost) + received * cost;
    // Cinq décimales : l'arrondi au millime dériverait au fil des réceptions.
    return Math.round((value / (held + received)) * 100_000) / 100_000;
  }
}
