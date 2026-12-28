import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProductUnit } from '@prisma/client';

import { randomUUID } from 'node:crypto';

import { PaymentPart, SaleEvent, SalePageEvent } from '@caisse/types';

import { FiscalService, FiscalTicketSummary } from '../fiscal/fiscal.service';
import {
  computeFiscalTotals,
  computeReturnTotals,
  FiscalTotals,
  lineTotalMillimes,
  TUNISIAN_VAT_RATES,
  toMillimes,
} from '../fiscal/fiscal.math';
import {
  assertCreditRefund,
  issueStoreCredit,
  recordLoyaltyReturn,
  recordLoyaltySale,
} from '../loyalty/loyalty.sales';
import { PaymentInput, PaymentModesService, toPaymentPart } from '../pos/payment-modes.service';
import { PromotionsService } from '../pos/promotions.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { lockSelling } from '../selling/selling.common';
import { assertRefundable, creditInvoicedTicket, recordOnAccount } from '../selling/ticket-documents';
import { StockService } from '../stock/stock.service';
import { isFullyReturned, netLineTotals, returnedQuantities, saleInclude, SaleRecord, toSaleEvent } from './sale-event';

/** Tolérance d'horloge pour une vente datée par l'appareil. */
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
/** Une vente hors ligne plus ancienne doit être saisie à nouveau par un responsable. */
const MAX_OFFLINE_AGE_MS = 30 * 24 * 3600 * 1000;
const LATE_SALE_THRESHOLD_MS = 10 * 60 * 1000;
const DEFAULT_TAX_RATE = 19;

type SaleLine = {
  productId: number | null;
  productName: string;
  unitPrice: number;
  quantity: number;
  unit: ProductUnit;
  unitCost: number | null;
  lineTotal: number;
  taxRate: number;
  stockTrackedAtSale: boolean;
  listPrice?: number | null;
  promotionId?: string | null;
  promotionName?: string | null;
};

/** Commande encaissée : ses lignes gardent les prix promis, et changent d'état avec la vente. */
export type OrderSource = {
  load: (tx: Prisma.TransactionClient) => Promise<{ lines: SaleLine[]; warehouseId: string | null }>;
  settle: (tx: Prisma.TransactionClient, parts: PaymentPart[], amount: number) => Promise<void>;
};

export type CreateSaleInput = PaymentInput & {
  order?: OrderSource;
  id: string;
  companyId: string;
  branchId: string;
  /** Caisse qui encaisse (déjà validée pour l'établissement). */
  registerId: string;
  customerName: string;
  customerId?: number;
  discount: number;
  createdAt: string;
  items: Array<{
    productId: number;
    quantity: number;
    expectedProductName?: string;
    expectedUnitPrice?: number;
    expectedTaxRate?: number;
  }>;
};

export type SaleQuery = {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  paymentMethod?: SaleEvent['paymentMethod'];
  status?: 'pending' | 'completed' | 'cancelled';
};

export type RefundInput = {
  id?: string;
  reason: string;
  lines?: Array<{ itemId: string; quantity: number; restock?: boolean }>;
  paymentCode?: string;
};

@Injectable()
export class SalesRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
    private readonly stock: StockService,
    private readonly paymentModes: PaymentModesService,
    private readonly promotions: PromotionsService,
  ) {}

  /** Refuse les dates d'opération incohérentes fournies par l'appareil. */
  private resolveOperationDate(createdAt: string, now: Date): Date {
    const operationAt = new Date(createdAt);
    if (Number.isNaN(operationAt.getTime())) {
      throw new BadRequestException('Date de vente invalide.');
    }
    if (operationAt.getTime() - now.getTime() > MAX_FUTURE_SKEW_MS) {
      throw new BadRequestException(
        'La date de la vente est dans le futur : vérifiez l’horloge de l’appareil.',
      );
    }
    if (now.getTime() - operationAt.getTime() > MAX_OFFLINE_AGE_MS) {
      throw new BadRequestException(
        'Vente hors ligne trop ancienne (plus de 30 jours) : elle doit être validée par un responsable.',
      );
    }
    return operationAt;
  }

  async create(
    input: CreateSaleInput,
    actorUserId: string,
    priceOverrideApprovedById?: string,
  ): Promise<SaleEvent> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.sale.findUnique({
        where: { id: input.id },
        include: saleInclude,
      });

      if (existing) {
        if (
          existing.companyId !== input.companyId ||
          existing.branchId !== input.branchId ||
          (!input.order && !this.matchesExistingSale(existing, input))
        ) {
          throw new ConflictException('Cet identifiant de vente est déjà utilisé.');
        }
        return toSaleEvent(existing, await this.fiscalTicketsInTx(tx, existing.id));
      }

      const now = new Date();
      const operationAt = this.resolveOperationDate(input.createdAt, now);

      const cashSessionId = await this.lockOpenSession(tx, input, input.registerId);

      const order = await input.order?.load(tx);
      const customer = input.customerId
        ? await tx.client.findFirst({
            where: { id: input.customerId, companyId: input.companyId },
            select: { id: true, name: true },
          })
        : null;
      if (input.customerId && !customer) {
        throw new NotFoundException('Client introuvable dans cette entreprise.');
      }

      const lines =
        order?.lines ??
        (await this.catalogLines(tx, input, operationAt, priceOverrideApprovedById));
      if (lines.some((line) => !(TUNISIAN_VAT_RATES as readonly number[]).includes(line.taxRate))) {
        throw new BadRequestException('Taux de TVA invalide sur un article.');
      }
      const subtotal = this.roundTnd(lines.reduce((sum, item) => sum + item.lineTotal, 0));
      if (input.discount > subtotal) {
        throw new BadRequestException('La remise ne peut pas dépasser le sous-total.');
      }

      const amount = this.roundTnd(subtotal - input.discount);
      const payment = await this.paymentModes.resolve(tx, input.companyId, input, amount);
      const { lines: netLines } = this.saleTotals(lines, input.discount);

      const created = await tx.sale.create({
        data: {
          id: input.id,
          companyId: input.companyId,
          branchId: input.branchId,
          customerName: input.customerName,
          customerId: customer?.id,
          priceOverrideApprovedById,
          subtotal,
          discount: input.discount,
          amount,
          currency: 'TND',
          paymentMethod: payment.method,
          amountReceived: payment.amountReceived,
          change: payment.change,
          status: 'completed',
          createdAt: operationAt,
          recordedAt: now,
          items: {
            create: lines.map((line, index) => ({
              ...line,
              netTotal: netLines[index]!.netTtcMillimes / 1000,
            })),
          },
        },
        include: saleInclude,
      });
      await this.stock.moveSale(
        tx,
        { companyId: input.companyId, branchId: input.branchId, userId: actorUserId },
        created.id,
        'sale',
        order ? created.items.filter((item) => item.stockTrackedAtSale) : created.items,
        undefined,
        order?.warehouseId,
      );
      const fiscalTicket = await this.fiscal.recordSale(
        tx,
        { ...created, payments: payment.parts },
        actorUserId,
        input.registerId,
      );
      const late = now.getTime() - operationAt.getTime() > LATE_SALE_THRESHOLD_MS;
      if (late) {
        await this.fiscal.audit(
          tx,
          { companyId: input.companyId, branchId: input.branchId, userId: actorUserId },
          'late_offline_sale',
          'info',
          {
            saleId: created.id,
            ticketNumber: fiscalTicket.ticketNumber,
            operationAt: operationAt.toISOString(),
            recordedAt: now.toISOString(),
          },
        );
      }
      if (priceOverrideApprovedById) {
        await this.fiscal.audit(
          tx,
          { companyId: input.companyId, branchId: input.branchId, userId: priceOverrideApprovedById },
          'offline_price_override',
          'warning',
          { saleId: created.id, ticketNumber: fiscalTicket.ticketNumber },
        );
      }
      await recordOnAccount(
        tx,
        'account_sale',
        {
          ...input,
          saleId: created.id,
          customerId: created.customerId,
          ticketNumber: fiscalTicket.ticketNumber,
          at: operationAt,
          userId: actorUserId,
        },
        payment.parts,
      );
      const voucherAnomaly = await recordLoyaltySale(tx, created, payment.parts, {
        userId: actorUserId,
        late,
      });
      if (voucherAnomaly) {
        await this.fiscal.audit(
          tx,
          { companyId: input.companyId, branchId: input.branchId, userId: actorUserId },
          'late_voucher_conflict',
          'warning',
          { saleId: created.id, ticketNumber: fiscalTicket.ticketNumber, reason: voucherAnomaly },
        );
      }
      const payments = await this.paymentModes.record(tx, created, payment.parts, cashSessionId);
      await input.order?.settle(tx, payment.parts, amount);
      const event = toSaleEvent({ ...created, payments }, [fiscalTicket]);
      await tx.syncOutbox.create({
        data: {
          entityType: 'sale',
          entityId: event.id,
          eventType: 'sale.created',
          payload: JSON.parse(JSON.stringify(event)),
        },
      });
      return event;
    });
  }

  /** Lignes au prix du catalogue ; un écart avec la caisse demande l'accord d'un responsable. */
  private async catalogLines(
    tx: Prisma.TransactionClient,
    input: CreateSaleInput,
    operationAt: Date,
    priceOverrideApprovedById?: string,
  ): Promise<SaleLine[]> {
    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const products = await tx.product.findMany({
      where: { companyId: input.companyId, id: { in: productIds } },
    });
    const productsById = new Map(products.map((product) => [product.id, product]));
    // Le prix est celui du jour de la vente : une vente hors ligne garde sa promotion.
    const prices = await this.promotions.pricesAt(tx, input.companyId, products, operationAt);

    const catalogConflicts = input.items.flatMap((item) => {
      const product = productsById.get(item.productId);
      if (!product) {
        return [
          {
            productId: item.productId,
            expectedProductName: item.expectedProductName,
            expectedUnitPrice: item.expectedUnitPrice,
            reason: 'product_deleted',
          },
        ];
      }
      if (
        item.expectedUnitPrice !== undefined &&
        (item.expectedUnitPrice !== prices.get(product.id)!.price ||
          (item.expectedProductName !== undefined && item.expectedProductName !== product.name) ||
          (item.expectedTaxRate !== undefined && item.expectedTaxRate !== product.taxRate))
      ) {
        return [
          {
            productId: item.productId,
            expectedProductName: item.expectedProductName,
            expectedUnitPrice: item.expectedUnitPrice,
            currentProductName: product.name,
            currentUnitPrice: prices.get(product.id)!.price,
            reason: 'catalog_changed',
          },
        ];
      }
      return [];
    });

    if (catalogConflicts.length > 0 && !priceOverrideApprovedById) {
      throw new ConflictException({
        code: 'SALE_CATALOG_CONFLICT',
        message: 'Le catalogue a changé depuis cette vente hors ligne.',
        conflicts: catalogConflicts,
      });
    }
    if (
      priceOverrideApprovedById &&
      input.items.some(
        (item) => item.expectedProductName === undefined || item.expectedUnitPrice === undefined,
      )
    ) {
      throw new BadRequestException(
        'Les instantanés du ticket sont requis pour cette validation.',
      );
    }

    return input.items.map((item) => {
      const product = productsById.get(item.productId);
      if (!product && !priceOverrideApprovedById) {
        throw new NotFoundException('Produit introuvable.');
      }
      if (product) assertQuantityFitsUnit(item.quantity, product.unit, product.name);
      const current = product && prices.get(product.id)!;
      const unitPrice =
        priceOverrideApprovedById && item.expectedUnitPrice !== undefined
          ? item.expectedUnitPrice
          : current!.price;
      const promotion = current?.price === unitPrice ? current.promotion : null;

      return {
        productId: product?.id ?? null,
        productName:
          priceOverrideApprovedById && item.expectedProductName
            ? item.expectedProductName
            : product!.name,
        unitPrice,
        quantity: item.quantity,
        unit: product?.unit ?? 'piece',
        unitCost: product?.averageCost ?? null,
        lineTotal: lineTotalMillimes(toMillimes(unitPrice), item.quantity) / 1000,
        taxRate:
          priceOverrideApprovedById && item.expectedTaxRate !== undefined
            ? item.expectedTaxRate
            : (product?.taxRate ?? DEFAULT_TAX_RATE),
        stockTrackedAtSale: product !== undefined && product.stock !== null,
        ...(promotion
          ? { listPrice: product!.price, promotionId: promotion.id, promotionName: promotion.name }
          : {}),
      };
    });
  }

  async findAll(companyId: string, branchId: string, query: SaleQuery): Promise<SalePageEvent> {
    const where: Prisma.SaleWhereInput = {
      companyId,
      branchId,
      ...(query.paymentMethod ? {
            ...(query.paymentMethod === 'mixed'
              ? { paymentMethod: 'mixed' as const }
              : { payments: { some: { method: query.paymentMethod } } }),
          }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const [rows, total, completed, pendingCount, returned] = await Promise.all([
      this.prisma.sale.findMany({
        where,
        include: saleInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.sale.count({ where }),
      this.prisma.sale.aggregate({
        where: { AND: [where, { status: 'completed' }] },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.prisma.sale.count({ where: { AND: [where, { status: 'pending' }] } }),
      // Retours partiels des ventes toujours comptées dans le chiffre d'affaires.
      this.prisma.refund.aggregate({
        where: { sale: { AND: [where, { status: 'completed' }] } },
        _sum: { amount: true },
      }),
    ]);

    const tickets = await this.fiscal.ticketsForSales(rows.map((row) => row.id));
    return {
      items: rows.map((row) => toSaleEvent(row, tickets.get(row.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
      summary: {
        completedAmount: this.roundTnd(
          (completed._sum.amount ?? 0) - (returned._sum.amount ?? 0),
        ),
        completedCount: completed._count._all,
        pendingCount,
      },
    };
  }

  async findById(id: string, companyId: string, branchId: string): Promise<SaleEvent | null> {
    const row = await this.prisma.sale.findFirst({
      where: { id, companyId, branchId },
      include: saleInclude,
    });

    if (!row) return null;
    const tickets = await this.fiscal.ticketsForSales([row.id]);
    return toSaleEvent(row, tickets.get(row.id));
  }

  async update(
    id: string,
    companyId: string,
    branchId: string,
    status: SaleEvent['status'],
    actorUserId: string,
  ): Promise<SaleEvent | null> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.sale.findFirst({
        where: { id, companyId, branchId },
        include: saleInclude,
      });
      if (!existing) return null;
      if (existing.status === status) return toSaleEvent(existing);
      if (existing.status === 'cancelled') {
        throw new BadRequestException('Une vente annulée ne peut pas être réactivée.');
      }
      if (existing.status === 'completed') {
        throw new BadRequestException(
          'Une vente terminée est journalisée : utilisez l’opération de remboursement.',
        );
      }
      if (status !== 'cancelled') {
        // Une vente ne devient « terminée » qu'à travers l'encaissement, qui
        // enregistre paiement, stock et ticket fiscal dans la même transaction.
        throw new BadRequestException('Une vente en attente peut seulement être annulée.');
      }

      const updated = await tx.sale.update({
        where: { id },
        data: { status },
        include: saleInclude,
      });
      return toSaleEvent(updated);
    });
  }

  async remove(
    id: string,
    companyId: string,
    branchId: string,
    actorUserId: string,
    registerId: string,
  ): Promise<boolean> {
    const sale = await this.prisma.sale.findFirst({
      where: { id, companyId, branchId },
      select: { status: true },
    });
    if (!sale) return false;
    if (sale.status === 'completed') {
      await this.refund(
        id,
        companyId,
        branchId,
        actorUserId,
        { reason: 'Annulation demandée via la suppression de vente.' },
        registerId,
      );
      return true;
    }
    await this.prisma.sale.update({
      where: { id },
      data: { status: 'cancelled' },
    });
    return true;
  }

  /** Retour de tout ou partie d'une vente : stock, argent et journal fiscal ensemble. */
  async refund(
    id: string,
    companyId: string,
    branchId: string,
    actorUserId: string,
    input: RefundInput,
    registerId: string,
  ): Promise<SaleEvent> {
    return this.prisma.$transaction(async (tx) => {
      // Le retour peut faire naître un avoir : même verrou, et même ordre, que la facturation.
      await lockSelling(tx, companyId);
      // Deux retours simultanés de la même vente passent l'un après l'autre.
      await tx.$queryRaw`SELECT "id" FROM "Sale" WHERE "id" = ${id} AND "companyId" = ${companyId} FOR NO KEY UPDATE`;
      const existing = await tx.sale.findFirst({
        where: { id, companyId, branchId },
        include: saleInclude,
      });
      if (!existing) throw new NotFoundException('Vente introuvable.');
      const alreadyDone = input.id
        ? existing.refunds.some((refund) => refund.id === input.id)
        : !input.lines && isFullyReturned(existing);
      if (alreadyDone) {
        return toSaleEvent(existing, await this.fiscalTicketsInTx(tx, existing.id));
      }
      if (input.id && (await tx.refund.findUnique({ where: { id: input.id } }))) {
        throw new ConflictException('Cet identifiant de retour est déjà utilisé.');
      }
      if (existing.status !== 'completed' || isFullyReturned(existing)) {
        throw new BadRequestException(
          existing.refunds.length > 0
            ? 'Cette vente a déjà été entièrement retournée.'
            : 'Seule une vente terminée peut être remboursée.',
        );
      }

      const { lines, totals, complete } = this.planReturn(existing, input.lines);
      const amount = totals.totalTtcMillimes / 1000;
      const requestedParts = input.paymentCode
        ? await this.paymentModes.resolveParts(
            tx,
            companyId,
            [{ code: input.paymentCode, amount }],
            amount,
          )
        : this.defaultRefundParts(existing, totals.totalTtcMillimes);
      await assertRefundable(tx, existing, requestedParts);
      const salePayments = existing.payments.map(toPaymentPart);
      assertCreditRefund({ ...existing, payments: salePayments }, requestedParts);
      const refundId = input.id ?? randomUUID();
      const parts = await issueStoreCredit(
        tx,
        { id: refundId, companyId, customerId: existing.customerId, userId: actorUserId },
        requestedParts,
      );
      const cashAmount = parts
        .filter((part) => part.kind === 'cash')
        .reduce((sum, part) => sum + part.amount, 0);

      // Les espèces rendues sortent du tiroir de la session en cours, même si la
      // vente avait été encaissée lors d'une session précédente.
      const cashSessionId =
        cashAmount > 0 ? await this.lockOpenSession(tx, { companyId, branchId }, registerId) : null;
      const refund = await tx.refund.create({
        data: {
          id: refundId,
          saleId: existing.id,
          companyId,
          branchId,
          amount,
          reason: input.reason,
          userId: actorUserId,
          cashSessionId,
          cashAmount,
          payments: parts as unknown as Prisma.InputJsonValue,
          items: {
            create: lines.map((line, index) => ({
              saleItemId: line.item.id,
              productName: line.item.productName,
              unit: line.item.unit,
              quantity: line.quantity,
              amount: totals.lines[index]!.netTtcMillimes / 1000,
              restocked: line.restock,
            })),
          },
        },
      });
      await this.stock.moveSale(
        tx,
        { companyId, branchId, userId: actorUserId },
        existing.id,
        'return',
        lines
          .filter((line) => line.restock && line.item.stockTrackedAtSale)
          .map((line) => ({
            productId: line.item.productId,
            productName: line.item.productName,
            quantity: line.quantity,
          })),
        refund.id,
      );
      if (complete) {
        await tx.sale.update({ where: { id: existing.id }, data: { status: 'cancelled' } });
        await tx.payment.updateMany({
          where: { saleId: existing.id, status: { in: ['pending', 'approved'] } },
          data: { status: 'refunded' },
        });
      }
      const refundTicket = await this.fiscal.recordRefund(
        tx,
        { ...existing, payments: parts },
        refund,
        { method: this.paymentModes.methodOf(parts), payments: parts, totals },
        actorUserId,
        registerId,
      );
      await recordOnAccount(
        tx,
        'account_refund',
        {
          saleId: existing.id,
          refundId: refund.id,
          companyId,
          branchId,
          customerId: existing.customerId,
          ticketNumber: refundTicket.ticketNumber,
          at: refund.createdAt,
          userId: actorUserId,
        },
        parts,
      );
      await creditInvoicedTicket(tx, companyId, refund.id, actorUserId);
      await recordLoyaltyReturn(tx, { ...existing, payments: salePayments }, refund.id, actorUserId);
      const updated = await tx.sale.findUniqueOrThrow({
        where: { id: existing.id },
        include: saleInclude,
      });
      const event = toSaleEvent(updated, await this.fiscalTicketsInTx(tx, updated.id));
      await tx.syncOutbox.create({
        data: {
          entityType: 'sale',
          entityId: event.id,
          eventType: 'sale.refunded',
          payload: JSON.parse(JSON.stringify(event)),
        },
      });
      return event;
    });
  }

  /** Lignes et montants d'un retour ; sans demande précise, tout ce qui reste. */
  private planReturn(sale: SaleRecord, requested: RefundInput['lines']) {
    const returned = returnedQuantities(sale);
    const { items } = sale;
    const netTotals = netLineTotals(sale);
    const wanted = new Map(requested?.map((line) => [line.itemId, line]));
    if ([...wanted.keys()].some((itemId) => !items.some((item) => item.id === itemId))) {
      throw new BadRequestException('Une des lignes à retourner n’appartient pas à cette vente.');
    }
    const plan = items.map((item) => {
      const before = returned.get(item.id) ?? 0;
      const remaining = roundQuantity(item.quantity - before);
      const line = wanted.get(item.id);
      const quantity = requested ? (line?.quantity ?? 0) : remaining;
      assertQuantityFitsUnit(quantity, item.unit, item.productName);
      if (quantity > remaining) {
        throw new BadRequestException(
          `« ${item.productName} » : il ne reste que ${remaining} à retourner.`,
        );
      }
      return {
        item,
        before,
        quantity,
        remaining,
        restock: line?.restock ?? true,
        netMillimes: netTotals.get(item.id)!,
      };
    });
    const totals = computeReturnTotals(
      plan.map((line) => ({
        name: line.item.productName,
        unit: line.item.unit,
        unitPriceTtc: line.item.unitPrice,
        taxRate: line.item.taxRate,
        quantity: line.item.quantity,
        netMillimes: line.netMillimes,
        returnedBefore: line.before,
        returnedNow: line.quantity,
      })),
    );
    return {
      lines: plan.filter((line) => line.quantity > 0),
      totals,
      complete: plan.every((line) => line.quantity === line.remaining),
    };
  }

  /** Rend l'argent dans les modes de la vente, dans l'ordre, sans dépasser ce qui y fut payé. */
  private defaultRefundParts(sale: SaleRecord, amountMillimes: number): PaymentPart[] {
    const refunded = new Map<string, number>();
    for (const refund of sale.refunds) {
      for (const part of refund.payments as unknown as PaymentPart[]) {
        refunded.set(part.code, (refunded.get(part.code) ?? 0) + toMillimes(part.amount));
      }
    }
    // Le compte du client, puis le bon, passent avant l'argent.
    const rank = { account: 0, store_credit: 1 } as Record<string, number>;
    const paid = sale.payments
      .map(toPaymentPart)
      .sort((left, right) => (rank[left.kind] ?? 2) - (rank[right.kind] ?? 2));
    let left = amountMillimes;
    const parts = paid.flatMap(({ reference: _reference, ...part }) => {
      const available = Math.max(0, toMillimes(part.amount) - (refunded.get(part.code) ?? 0));
      const share = Math.min(left, available);
      left -= share;
      return share > 0 ? [{ ...part, amount: share / 1000 }] : [];
    });
    if (left === 0 && parts.length > 0) return parts;
    // Un responsable a pu rendre un autre mode que celui de la vente : le reste va en espèces.
    const cash = parts.find((part) => part.kind === 'cash');
    if (cash) cash.amount = (toMillimes(cash.amount) + left) / 1000;
    else parts.push({ code: 'cash', label: 'Espèces', kind: 'cash', amount: left / 1000 });
    return parts;
  }

  private saleTotals(
    items: Array<{ productName: string; quantity: number; unitPrice: number; taxRate: number }>,
    discount: number,
  ): FiscalTotals {
    return computeFiscalTotals(
      items.map((item) => ({
        productId: null,
        name: item.productName,
        quantity: item.quantity,
        unitPriceTtc: item.unitPrice,
        taxRate: item.taxRate,
      })),
      discount,
    );
  }

  /** Tiroir ouvert de la caisse, verrouillé pour qu'il ne soit pas clôturé entre-temps. */
  private async lockOpenSession(
    tx: Prisma.TransactionClient,
    scope: { companyId: string; branchId: string },
    registerId: string,
  ): Promise<string | null> {
    const where = {
      companyId: scope.companyId,
      branchId: scope.branchId,
      registerId,
      status: 'open' as const,
    };
    const session = await tx.cashRegisterSession.findFirst({ where, select: { id: true } });
    if (!session) return null;
    await tx.$queryRaw`SELECT "id" FROM "CashRegisterSession" WHERE "id" = ${session.id} FOR UPDATE`;
    const stillOpen = await tx.cashRegisterSession.findFirst({
      where: { ...where, id: session.id },
      select: { id: true },
    });
    if (!stillOpen) throw new ConflictException('La session de caisse vient d’être clôturée.');
    return session.id;
  }

  private matchesExistingSale(existing: SaleRecord, input: CreateSaleInput): boolean {
    const paid = new Map(
      existing.payments.map(toPaymentPart).map((part) => [part.code, toMillimes(part.amount)]),
    );
    const requestedParts = input.payments?.length
      ? input.payments
      : [{ code: input.paymentMethod ?? 'cash', amount: existing.amount }];
    const samePayments =
      requestedParts.length === paid.size &&
      requestedParts.every((part) => paid.get(part.code) === toMillimes(part.amount));
    const amountReceived = existing.payments.some((payment) => payment.method === 'cash')
      ? (input.amountReceived ?? null)
      : null;
    const unmatchedItems = [...existing.items];
    if (unmatchedItems.length !== input.items.length) return false;

    for (const requested of input.items) {
      const index = unmatchedItems.findIndex(
        (persisted) =>
          persisted.quantity === requested.quantity &&
          (persisted.productId === requested.productId ||
            (persisted.productId === null &&
              requested.expectedProductName !== undefined &&
              requested.expectedUnitPrice !== undefined)) &&
          (requested.expectedProductName === undefined ||
            persisted.productName === requested.expectedProductName) &&
          (requested.expectedUnitPrice === undefined ||
            persisted.unitPrice === requested.expectedUnitPrice),
      );
      if (index < 0) return false;
      unmatchedItems.splice(index, 1);
    }

    return (
      existing.customerId === (input.customerId ?? null) &&
      (input.customerId !== undefined || existing.customerName === input.customerName) &&
      existing.discount === input.discount &&
      samePayments &&
      existing.amountReceived === amountReceived &&
      unmatchedItems.length === 0
    );
  }

  private roundTnd(amount: number): number {
    return Math.round((amount + Number.EPSILON) * 1000) / 1000;
  }

  private async fiscalTicketsInTx(
    tx: Prisma.TransactionClient,
    saleId: string,
  ): Promise<FiscalTicketSummary[]> {
    const records = await tx.fiscalRecord.findMany({
      where: { saleId, ticketType: 'normal' },
      orderBy: { sequence: 'asc' },
    });
    return records.map((record) => this.fiscal.toSummary(record));
  }
}
