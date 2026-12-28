import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma, Product } from '@prisma/client';

import {
  PURCHASE_TRANSFORMATIONS,
  PURCHASE_TYPE_LABELS,
  purchaseAmounts,
  PurchaseLink,
  PurchaseStatus,
  PurchaseType,
  PurchaseVatReport,
  PurchaseView,
} from '@caisse/types';

import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { WarehousesService } from '../inventory/warehouses.service';
import { PrismaService } from '../prisma/prisma.service';
import { retryStartup } from '../prisma/retry-startup';
import { assertDay, assertPeriod } from '../reports/report-period';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import {
  assertPastDay,
  documentTotalMillimes,
  lockPurchasing,
  purchaseReference,
  sumMillimes,
  sumTnd,
  text,
  Tx,
  Viewer,
} from './procurement.common';
import { CreatePurchaseDto, PeriodDto, PurchaseQueryDto, UpdateOrderDto } from './procurement.dto';

const linkSelect = { id: true, type: true, number: true, status: true } satisfies Prisma.PurchaseSelect;
const validated = { purchase: { status: 'validated' as const } };
const itemInclude = {
  purchase: { select: linkSelect },
  derivedItems: {
    where: validated,
    select: { quantity: true, purchase: { select: linkSelect } },
  },
  sourceItem: {
    select: {
      quantity: true,
      purchase: { select: linkSelect },
      derivedItems: {
        where: validated,
        select: {
          quantity: true,
          purchase: { select: { type: true } },
          derivedItems: { where: validated, select: { quantity: true } },
        },
      },
    },
  },
} satisfies Prisma.PurchaseItemInclude;
const activeSettlements = { where: { cancelledAt: null }, select: { amount: true } };
const documentInclude = {
  supplier: { select: { id: true, name: true } },
  branch: { select: { name: true } },
  warehouse: { select: { id: true, name: true } },
  items: { orderBy: [{ position: 'asc' }, { productName: 'asc' }], include: itemInclude },
  settlements: activeSettlements,
  creditUses: activeSettlements,
} satisfies Prisma.PurchaseInclude;

type DocumentRecord = Prisma.PurchaseGetPayload<{ include: typeof documentInclude }>;
type ItemRecord = Prisma.PurchaseItemGetPayload<{ include: typeof itemInclude }>;
type Remaining = Partial<Record<PurchaseType, number>>;

const quantitySum = (rows: Array<{ quantity: number }>) =>
  roundQuantity(rows.reduce((total, row) => total + row.quantity, 0));
const atLeastZero = (quantity: number) => Math.max(0, roundQuantity(quantity));

/** Quantité d'une ligne encore transformable vers chaque type de pièce. */
export function remainingQuantities(item: ItemRecord): Remaining {
  const done = (type: PurchaseType) =>
    quantitySum(item.derivedItems.filter((derived) => derived.purchase.type === type));
  switch (item.purchase.type) {
    case 'order': {
      const left = atLeastZero(item.quantity - done('receipt') - done('invoice'));
      // Un transport ou un service se facture mais ne se réceptionne pas.
      return item.productId === null ? { invoice: left } : { receipt: left, invoice: left };
    }
    case 'receipt':
      return {
        invoice: atLeastZero(item.quantity - done('invoice') - done('return')),
        return: atLeastZero(item.quantity - done('return')),
      };
    case 'invoice':
      return item.movesStock ? { return: atLeastZero(item.quantity - done('return')) } : {};
    case 'return': {
      const own = atLeastZero(item.quantity - done('credit_note'));
      const source = item.sourceItem;
      if (source?.purchase.type !== 'receipt') return { credit_note: own };
      // Rendue avant d'être facturée, la marchandise n'appelle pas d'avoir.
      const returns = source.derivedItems.filter((row) => row.purchase.type === 'return');
      const invoiced = quantitySum(
        source.derivedItems.filter((row) => row.purchase.type === 'invoice'),
      );
      const credited = quantitySum(returns.flatMap((row) => row.derivedItems));
      const owed = atLeastZero(invoiced + quantitySum(returns) - source.quantity - credited);
      return { credit_note: Math.min(own, owed) };
    }
    default:
      return {};
  }
}

@Injectable()
export class PurchasesService implements OnModuleInit {
  private readonly logger = new Logger(PurchasesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly warehouses: WarehousesService,
  ) {}

  /** Reprend les achats d'avant les pièces numérotées ; sans effet quand tout est à jour. */
  onModuleInit(): Promise<void> {
    return retryStartup(() => this.catchUp());
  }

  private async catchUp(): Promise<void> {
    await this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('caisse_purchase_backfill'))::text AS locked`;
        await tx.$executeRaw`
          UPDATE "PurchaseItem" i SET "movesStock" = TRUE
          FROM "Purchase" p WHERE p."id" = i."purchaseId" AND p."status" = 'received'`;
        const receipts = await tx.$executeRaw`
          UPDATE "Purchase" p SET "type" = 'receipt', "status" = 'validated', "number" = NULL,
            "warehouseId" = (SELECT w."id" FROM "Warehouse" w WHERE w."id" = p."branchId")
          WHERE "status" = 'received'`;
        await tx.$executeRaw`
          UPDATE "PurchaseItem" i SET "unit" = a."unit"
          FROM "Product" a, "Purchase" p
          WHERE a."id" = i."productId" AND p."id" = i."purchaseId"
            AND i."unit" IS NULL AND p."number" IS NULL`;
        await tx.$executeRaw`
          UPDATE "Purchase" p SET
            "documentDay" = COALESCE(p."documentDay", to_char(COALESCE(p."receivedAt", p."createdAt") + INTERVAL '1 hour', 'YYYY-MM-DD')),
            "createdByName" = COALESCE(p."createdByName", (
              SELECT COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u."firstName", u."lastName")), ''), u."email")
              FROM "User" u WHERE u."id" = p."createdById"))
          WHERE p."documentDay" IS NULL OR p."createdByName" IS NULL`;
        const numbered = await tx.$executeRaw`
          UPDATE "Purchase" p SET "number" = n."number"
          FROM (
            SELECT "id", ROW_NUMBER() OVER (PARTITION BY "companyId", "type" ORDER BY "createdAt", "id")
              + COALESCE((SELECT MAX(o."number") FROM "Purchase" o
                  WHERE o."companyId" = q."companyId" AND o."type" = q."type"), 0) AS "number"
            FROM "Purchase" q WHERE "number" IS NULL
          ) n WHERE n."id" = p."id"`;
        if (numbered > 0) {
          this.logger.log(`${numbered} achat(s) repris, dont ${receipts} bon(s) de réception.`);
        }
      },
      { timeout: 120_000 },
    );
  }

  async findAll(viewer: Viewer, query: PurchaseQueryDto): Promise<PurchaseView[]> {
    const documents = await this.prisma.purchase.findMany({
      where: { ...this.visible(viewer), ...query },
      include: documentInclude,
      orderBy: [{ documentDay: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return documents.map((document) => this.toView(document));
  }

  async findOne(viewer: Viewer, id: string): Promise<PurchaseView> {
    return this.toView(await this.require(this.prisma, viewer, id));
  }

  async create(viewer: Viewer, input: CreatePurchaseDto): Promise<PurchaseView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockPurchasing(tx, viewer.companyId);
        const existing = await tx.purchase.findUnique({
          where: { id: input.id },
          include: documentInclude,
        });
        if (existing) {
          if (existing.companyId !== viewer.companyId || !this.matches(existing, input)) {
            throw new ConflictException('Cet identifiant de pièce est déjà utilisé.');
          }
          return this.toView(existing);
        }
        if (input.draft && input.type !== 'order') {
          throw new BadRequestException('Seul un bon de commande peut rester en brouillon.');
        }
        const supplier = await tx.supplier.findFirst({
          where: { id: input.supplierId, companyId: viewer.companyId },
        });
        if (!supplier) throw new NotFoundException('Fournisseur introuvable dans cette entreprise.');
        if (!supplier.isActive) throw new BadRequestException('Ce fournisseur est désactivé.');

        const { header, lines } = await this.prepare(tx, viewer, input.type, supplier.id, input);
        const last = await tx.purchase.aggregate({
          where: { companyId: viewer.companyId, type: input.type },
          _max: { number: true },
        });
        const financial = input.type === 'invoice';
        const document = await tx.purchase.create({
          data: {
            id: input.id,
            companyId: viewer.companyId,
            branchId: viewer.branchId,
            supplierId: supplier.id,
            type: input.type,
            status: input.draft ? 'draft' : 'validated',
            number: (last._max.number ?? 0) + 1,
            ...header,
            dueDay: financial
              ? (input.dueDay ?? this.addDays(input.documentDay, supplier.paymentTermDays ?? 0))
              : header.dueDay,
            createdById: viewer.id,
            createdByName: await userDisplayName(tx, viewer.id),
            ...(input.type === 'receipt'
              ? { receivedById: viewer.id, receivedAt: new Date() }
              : {}),
            items: { create: lines },
          },
        });
        await this.moveStock(tx, viewer, document, lines, 1);
        return this.toView(await this.require(tx, viewer, document.id));
      },
      { timeout: 60_000 },
    );
  }

  /** Remplace le contenu d'un bon de commande encore en brouillon. */
  async updateOrder(viewer: Viewer, id: string, input: UpdateOrderDto): Promise<PurchaseView> {
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const order = await this.require(tx, viewer, id);
      this.assertDraft(order);
      const { header, lines } = await this.prepare(tx, viewer, 'order', order.supplierId, input);
      await tx.purchaseItem.deleteMany({ where: { purchaseId: id } });
      await tx.purchase.update({ where: { id }, data: { ...header, items: { create: lines } } });
      return this.toView(await this.require(tx, viewer, id));
    });
  }

  async confirmOrder(viewer: Viewer, id: string): Promise<PurchaseView> {
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      this.assertDraft(await this.require(tx, viewer, id));
      await tx.purchase.update({ where: { id }, data: { status: 'validated' } });
      return this.toView(await this.require(tx, viewer, id));
    });
  }

  /**
   * Une pièce validée ne se modifie pas : on l'annule, elle garde son numéro, et le stock
   * revient à ce qu'il était. Impossible tant qu'une autre pièce ou un règlement en dépend.
   */
  async cancel(viewer: Viewer, id: string): Promise<PurchaseView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockPurchasing(tx, viewer.companyId);
        const document = await this.require(tx, viewer, id);
        if (document.status === 'cancelled') return this.toView(document);
        const derived = document.items.flatMap((item) => item.derivedItems);
        if (derived.length > 0) {
          throw new ConflictException(
            `Annulez d’abord ${purchaseReference(derived[0]!.purchase)}, tiré de cette pièce.`,
          );
        }
        if (document.settlements.length + document.creditUses.length > 0) {
          throw new ConflictException('Un règlement ou un avoir est imputé sur cette pièce.');
        }
        await this.moveStock(tx, viewer, document, document.items, -1);
        await tx.purchase.update({
          where: { id },
          data: {
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledByName: await userDisplayName(tx, viewer.id),
          },
        });
        return this.toView(await this.require(tx, viewer, id));
      },
      { timeout: 60_000 },
    );
  }

  /** TVA des factures, avoirs et dépenses d'une période, par taux. */
  async vat(viewer: Viewer, period: PeriodDto): Promise<PurchaseVatReport> {
    assertPeriod(period);
    const days = { gte: period.from, lte: period.to };
    const [items, expenses] = await Promise.all([
      this.prisma.purchaseItem.findMany({
        where: {
          purchase: {
            companyId: viewer.companyId,
            status: 'validated',
            type: { in: ['invoice', 'credit_note'] },
            documentDay: days,
          },
        },
        select: {
          vatRate: true,
          lineTotal: true,
          fodecAmount: true,
          vatAmount: true,
          purchase: { select: { type: true } },
        },
      }),
      this.prisma.expense.findMany({
        where: { companyId: viewer.companyId, cancelledAt: null, day: days },
        select: { vatRate: true, vatAmount: true, amount: true },
      }),
    ]);
    const rows = new Map<number, number[]>();
    const add = (rate: number, column: number, base: number, vat: number) => {
      const row = rows.get(rate) ?? [0, 0, 0, 0, 0, 0];
      row[column]! += base;
      row[column + 1]! += vat;
      rows.set(rate, row);
    };
    for (const item of items) {
      add(
        item.vatRate ?? 0,
        item.purchase.type === 'invoice' ? 0 : 2,
        sumMillimes([item.lineTotal, item.fodecAmount]),
        toMillimes(item.vatAmount),
      );
    }
    for (const expense of expenses) {
      const vat = toMillimes(expense.vatAmount);
      add(expense.vatRate, 4, toMillimes(expense.amount) - vat, vat);
    }
    const view = [...rows]
      .sort(([left], [right]) => left - right)
      .map(([rate, amounts]) => {
        const [invoicesBase, invoicesVat, creditsBase, creditsVat, expensesBase, expensesVat] =
          amounts.map(fromMillimes) as [number, number, number, number, number, number];
        return {
          rate,
          invoicesBase,
          invoicesVat,
          creditsBase,
          creditsVat,
          expensesBase,
          expensesVat,
          netBase: sumTnd([invoicesBase, -creditsBase, expensesBase]),
          netVat: sumTnd([invoicesVat, -creditsVat, expensesVat]),
        };
      });
    return { ...period, rows: view, totalVat: sumTnd(view.map((row) => row.netVat)) };
  }

  /** Vérifie les lignes, retrouve leurs origines et calcule les montants. */
  private async prepare(
    tx: Tx,
    viewer: Viewer,
    type: PurchaseType,
    supplierId: string,
    input: UpdateOrderDto,
  ) {
    assertPastDay(input.documentDay);
    if (input.dueDay) {
      assertDay(input.dueDay);
      if (input.dueDay < input.documentDay) {
        throw new BadRequestException('L’échéance précède la date de la pièce.');
      }
    }
    const billing = type === 'invoice' || type === 'credit_note';
    if (!billing && (input.stampDuty || input.rounding)) {
      throw new BadRequestException('Timbre et arrondi ne concernent que les factures et avoirs.');
    }
    const supplierReference = text(input.supplierReference);
    if (billing) {
      if (!supplierReference) {
        throw new BadRequestException('Indiquez le numéro porté par la pièce du fournisseur.');
      }
      const twin = await tx.purchase.findFirst({
        where: {
          companyId: viewer.companyId,
          supplierId,
          type,
          status: 'validated',
          supplierReference: { equals: supplierReference, mode: 'insensitive' },
        },
      });
      if (twin) {
        throw new ConflictException(
          `La pièce ${supplierReference} de ce fournisseur est déjà saisie : ${purchaseReference(twin)}.`,
        );
      }
    }

    const sourceIds = [...new Set(input.lines.flatMap((line) => line.sourceItemId ?? []))];
    const sources = new Map(
      (
        await tx.purchaseItem.findMany({
          where: {
            id: { in: sourceIds },
            purchase: { ...this.visible(viewer), supplierId, status: 'validated' },
          },
          include: itemInclude,
        })
      ).map((item) => [item.id, item]),
    );
    this.assertSources(type, input, sources);

    const productIds = input.lines.flatMap(
      (line) => sources.get(line.sourceItemId ?? '')?.productId ?? line.productId ?? [],
    );
    const products = new Map<number, Product>(
      (
        await tx.product.findMany({
          where: { companyId: viewer.companyId, id: { in: productIds } },
        })
      ).map((product) => [product.id, product]),
    );
    const totals = purchaseAmounts(input.lines, {
      stampMillimes: toMillimes(input.stampDuty ?? 0),
      roundingMillimes: toMillimes(input.rounding ?? 0),
    });
    if (billing && totals.totalMillimes <= 0) {
      throw new BadRequestException('Le total de la pièce doit être positif.');
    }

    const lines = input.lines.map((line, position) => {
      const source = sources.get(line.sourceItemId ?? '');
      const productId = source ? source.productId : (line.productId ?? null);
      const product = productId === null ? null : products.get(productId);
      if (product === undefined) {
        throw new NotFoundException('Un des articles est introuvable dans cette entreprise.');
      }
      if (product) assertQuantityFitsUnit(line.quantity, product.unit, product.name);
      const name = product?.name ?? source?.productName ?? text(line.label);
      if (!name) throw new BadRequestException('Chaque ligne porte un article ou une désignation.');
      if (!product && (type === 'receipt' || type === 'return')) {
        throw new BadRequestException(`« ${name} » n’est pas un article : il n’entre pas en stock.`);
      }
      const amounts = totals.lines[position]!;
      return {
        productId,
        productName: name,
        unit: product?.unit ?? null,
        position,
        quantity: line.quantity,
        unitCost: line.unitCost,
        discountRate: line.discountRate ?? 0,
        fodec: line.fodec ?? false,
        vatRate: line.vatRate,
        lineTotal: fromMillimes(amounts.htMillimes),
        fodecAmount: fromMillimes(amounts.fodecMillimes),
        vatAmount: fromMillimes(amounts.vatMillimes),
        sourceItemId: source?.id ?? null,
        // Une facture sans réception fait entrer la marchandise elle-même.
        movesStock:
          product !== null &&
          (type === 'receipt' ||
            type === 'return' ||
            (type === 'invoice' && source?.purchase.type !== 'receipt')),
      };
    });
    const moves = lines.some((line) => line.movesStock);
    const warehouse =
      moves || input.warehouseId
        ? await this.warehouses.requireManaged(tx, viewer, input.warehouseId ?? viewer.branchId)
        : null;
    return {
      header: {
        documentDay: input.documentDay,
        dueDay: input.dueDay ?? null,
        supplierReference,
        note: text(input.note),
        warehouseId: warehouse?.id ?? null,
        totalAmount: fromMillimes(totals.htMillimes),
        totalFodec: fromMillimes(totals.fodecMillimes),
        totalVat: fromMillimes(totals.vatMillimes),
        stampDuty: input.stampDuty ?? 0,
        rounding: input.rounding ?? 0,
      },
      lines,
    };
  }

  private assertSources(
    type: PurchaseType,
    input: UpdateOrderDto,
    sources: Map<string, ItemRecord>,
  ): void {
    const wanted = new Map<string, number>();
    for (const { sourceItemId, quantity } of input.lines) {
      if (sourceItemId) {
        wanted.set(sourceItemId, roundQuantity((wanted.get(sourceItemId) ?? 0) + quantity));
      }
    }
    for (const [id, quantity] of wanted) {
      const source = sources.get(id);
      if (!source) {
        throw new ConflictException(
          'Une ligne d’origine n’est plus disponible pour ce fournisseur. Rechargez la pièce.',
        );
      }
      if (!PURCHASE_TRANSFORMATIONS[source.purchase.type].includes(type)) {
        throw new BadRequestException(
          `${PURCHASE_TYPE_LABELS[source.purchase.type]} : transformation impossible vers « ${PURCHASE_TYPE_LABELS[type]} ».`,
        );
      }
      const left = remainingQuantities(source)[type] ?? 0;
      // Un fournisseur peut livrer plus que commandé, pas facturer deux fois.
      const overDelivery = type === 'receipt' && left > 0;
      if (quantity > left && !overDelivery) {
        throw new ConflictException(
          `« ${source.productName} » : il reste ${left} sur ${purchaseReference(source.purchase)}.`,
        );
      }
    }
  }

  /** Mouvements de stock d'une pièce ; `direction` vaut -1 quand on l'annule. */
  private async moveStock(
    tx: Tx,
    viewer: Viewer,
    document: { id: string; type: PurchaseType; number: number | null; branchId: string; warehouseId: string | null },
    items: Array<{
      productId: number | null;
      productName: string;
      quantity: number;
      unitCost: number;
      discountRate: number;
      fodec: boolean;
      movesStock: boolean;
    }>,
    direction: 1 | -1,
  ): Promise<void> {
    const moving = items
      .filter((item) => item.movesStock && item.productId !== null)
      .sort((left, right) => left.productId! - right.productId!);
    const incoming = document.type !== 'return';
    for (const item of moving) {
      const cost =
        Math.round(
          item.unitCost * (1 - item.discountRate / 100) * (item.fodec ? 1.01 : 1) * 1000,
        ) / 1000;
      await this.stock.move(tx, {
        companyId: viewer.companyId,
        warehouseId: document.warehouseId ?? document.branchId,
        productId: item.productId!,
        productName: item.productName,
        purchaseId: document.id,
        userId: viewer.id,
        delta: (incoming ? 1 : -1) * direction * item.quantity,
        reason: 'purchase',
        ...(incoming && direction === 1 ? { incomingUnitCost: cost, startTracking: true } : {}),
        ...(incoming && direction === -1 ? { reversedUnitCost: cost } : {}),
        note: `${direction === -1 ? 'Annulation ' : ''}${purchaseReference(document)}`,
      });
    }
  }

  /** Un gérant voit les pièces de son établissement ; le propriétaire et le comptable, toutes. */
  private visible(viewer: Viewer) {
    const all = viewer.roles.some((role) => role === 'owner' || role === 'accountant');
    return { companyId: viewer.companyId, ...(all ? {} : { branchId: viewer.branchId }) };
  }

  private async require(client: Tx | PrismaService, viewer: Viewer, id: string) {
    const document = await client.purchase.findFirst({
      where: { id, ...this.visible(viewer) },
      include: documentInclude,
    });
    if (!document) throw new NotFoundException('Pièce d’achat introuvable.');
    return document;
  }

  private assertDraft(document: DocumentRecord): void {
    if (document.type !== 'order' || document.status !== 'draft') {
      throw new ConflictException('Seul un bon de commande en brouillon peut être modifié.');
    }
  }

  private matches(existing: DocumentRecord, input: CreatePurchaseDto): boolean {
    return (
      existing.type === input.type &&
      existing.supplierId === input.supplierId &&
      existing.items.length === input.lines.length &&
      existing.items.every((item, index) => {
        const line = input.lines[index]!;
        return item.quantity === line.quantity && item.unitCost === line.unitCost;
      })
    );
  }

  private addDays(day: string, days: number): string {
    return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  }

  private toView(document: DocumentRecord): PurchaseView {
    const total = documentTotalMillimes(document);
    const settled = sumMillimes(
      [...document.settlements, ...document.creditUses].map((row) => row.amount),
    );
    const owed = document.type === 'invoice' || document.type === 'credit_note';
    const status = document.status as PurchaseStatus;
    const links = (records: Array<Omit<PurchaseLink, 'reference'> & { number: number | null }>) =>
      [...new Map(records.map((record) => [record.id, record])).values()]
        .map(({ number, ...record }) => ({
          ...record,
          reference: purchaseReference({ type: record.type, number }),
        }))
        .sort((left, right) => left.reference.localeCompare(right.reference));
    const items = document.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unit: item.unit,
      quantity: item.quantity,
      unitCost: item.unitCost,
      discountRate: item.discountRate,
      fodec: item.fodec,
      vatRate: item.vatRate,
      lineTotal: item.lineTotal,
      vatAmount: item.vatAmount,
      remaining: status === 'validated' ? remainingQuantities(item) : {},
    }));
    return {
      id: document.id,
      type: document.type,
      status,
      reference: purchaseReference(document),
      supplier: document.supplier,
      branchName: document.branch.name,
      warehouse: document.warehouse,
      documentDay: document.documentDay ?? document.createdAt.toISOString().slice(0, 10),
      dueDay: document.dueDay,
      supplierReference: document.supplierReference,
      note: document.note,
      totalHt: document.totalAmount,
      totalFodec: document.totalFodec,
      totalVat: document.totalVat,
      stampDuty: document.stampDuty,
      rounding: document.rounding,
      totalTtc: fromMillimes(total),
      settled: fromMillimes(settled),
      open: owed && status === 'validated' ? fromMillimes(total - settled) : 0,
      createdByName: document.createdByName,
      createdAt: document.createdAt.toISOString(),
      cancelledAt: document.cancelledAt?.toISOString() ?? null,
      cancelledByName: document.cancelledByName,
      items,
      sources: links(
        document.items.flatMap((item) => item.sourceItem?.purchase ?? []) as never,
      ),
      derived: links(
        document.items.flatMap((item) => item.derivedItems.map((row) => row.purchase)) as never,
      ),
      next: PURCHASE_TRANSFORMATIONS[document.type].filter((type) =>
        items.some((item) => (item.remaining[type] ?? 0) > 0),
      ),
    };
  }
}
