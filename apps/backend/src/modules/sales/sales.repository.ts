import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockMovementReason } from '@prisma/client';

import { PaymentEvent, SaleEvent, SalePageEvent } from '@caisse/types';

import { FiscalService, FiscalTicketSummary } from '../fiscal/fiscal.service';
import { TUNISIAN_VAT_RATES } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';

/** Tolérance d'horloge pour une vente datée par l'appareil. */
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000;
/** Une vente hors ligne plus ancienne doit être saisie à nouveau par un responsable. */
const MAX_OFFLINE_AGE_MS = 30 * 24 * 3600 * 1000;
const LATE_SALE_THRESHOLD_MS = 10 * 60 * 1000;
const DEFAULT_TAX_RATE = 19;

const saleInclude = {
  items: true,
  refund: true,
} satisfies Prisma.SaleInclude;

type SaleRecord = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

export type CreateSaleInput = {
  id: string;
  companyId: string;
  branchId: string;
  /** Caisse qui encaisse (déjà validée pour l'établissement). */
  registerId: string;
  customerName: string;
  customerId?: number;
  discount: number;
  paymentMethod: 'cash' | 'card' | 'mobile';
  amountReceived?: number;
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
  paymentMethod?: 'cash' | 'card' | 'mobile';
  status?: 'pending' | 'completed' | 'cancelled';
};

@Injectable()
export class SalesRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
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
          !this.matchesExistingSale(existing, input)
        ) {
          throw new ConflictException('Cet identifiant de vente est déjà utilisé.');
        }
        return this.toEvent(existing, await this.fiscalTicketsInTx(tx, existing.id));
      }

      const now = new Date();
      const operationAt = this.resolveOperationDate(input.createdAt, now);

      const cashSession = await tx.cashRegisterSession.findFirst({
        where: {
          companyId: input.companyId,
          branchId: input.branchId,
          registerId: input.registerId,
          status: 'open',
        },
        select: { id: true },
      });
      if (cashSession) {
        await tx.$queryRaw`SELECT "id" FROM "CashRegisterSession" WHERE "id" = ${cashSession.id} FOR UPDATE`;
        const stillOpen = await tx.cashRegisterSession.findFirst({
          where: { id: cashSession.id, status: 'open' },
          select: { id: true },
        });
        if (!stillOpen) throw new ConflictException('La session de caisse vient d’être clôturée.');
      }

      const productIds = [...new Set(input.items.map((item) => item.productId))];
      const products = await tx.product.findMany({
        where: { companyId: input.companyId, id: { in: productIds } },
      });
      const productsById = new Map(products.map((product) => [product.id, product]));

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
          (item.expectedUnitPrice !== product.price ||
            (item.expectedProductName !== undefined && item.expectedProductName !== product.name) ||
            (item.expectedTaxRate !== undefined && item.expectedTaxRate !== product.taxRate))
        ) {
          return [
            {
              productId: item.productId,
              expectedProductName: item.expectedProductName,
              expectedUnitPrice: item.expectedUnitPrice,
              currentProductName: product.name,
              currentUnitPrice: product.price,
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

      const customer = input.customerId
        ? await tx.client.findFirst({
            where: { id: input.customerId, companyId: input.companyId },
            select: { id: true, name: true },
          })
        : null;
      if (input.customerId && !customer) {
        throw new NotFoundException('Client introuvable dans cette entreprise.');
      }

      const lines = input.items.map((item) => {
        const product = productsById.get(item.productId);
        if (!product && !priceOverrideApprovedById) {
          throw new NotFoundException('Produit introuvable.');
        }

        return {
          productId: product?.id ?? null,
          productName:
            priceOverrideApprovedById && item.expectedProductName
              ? item.expectedProductName
              : product!.name,
          unitPrice:
            priceOverrideApprovedById && item.expectedUnitPrice !== undefined
              ? item.expectedUnitPrice
              : product!.price,
          quantity: item.quantity,
          lineTotal: this.roundTnd(
            (priceOverrideApprovedById && item.expectedUnitPrice !== undefined
              ? item.expectedUnitPrice
              : product!.price) * item.quantity,
          ),
          taxRate:
            priceOverrideApprovedById && item.expectedTaxRate !== undefined
              ? item.expectedTaxRate
              : (product?.taxRate ?? DEFAULT_TAX_RATE),
          stockTrackedAtSale: product !== undefined && product.stock !== null,
        };
      });
      if (lines.some((line) => !(TUNISIAN_VAT_RATES as readonly number[]).includes(line.taxRate))) {
        throw new BadRequestException('Taux de TVA invalide sur un article.');
      }
      const subtotal = this.roundTnd(lines.reduce((sum, item) => sum + item.lineTotal, 0));
      if (input.discount > subtotal) {
        throw new BadRequestException('La remise ne peut pas dépasser le sous-total.');
      }

      const amount = this.roundTnd(subtotal - input.discount);
      const amountReceived = input.paymentMethod === 'cash' ? input.amountReceived : undefined;
      if (amountReceived !== undefined && amountReceived < amount) {
        throw new BadRequestException('Le montant reçu est inférieur au total de la vente.');
      }
      const change =
        amountReceived === undefined ? undefined : this.roundTnd(amountReceived - amount);

      const quantitiesByProduct = new Map<number, number>();
      for (const item of input.items) {
        quantitiesByProduct.set(
          item.productId,
          (quantitiesByProduct.get(item.productId) ?? 0) + item.quantity,
        );
      }

      for (const [productId, quantity] of quantitiesByProduct) {
        const product = productsById.get(productId);
        if (!product || product.stock === null) continue;

        const updated = await tx.product.updateMany({
          where: { id: productId, companyId: input.companyId, stock: { gte: quantity } },
          data: { stock: { decrement: quantity } },
        });
        if (updated.count !== 1) {
          throw new ConflictException(`Stock insuffisant pour ${product.name}.`);
        }
      }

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
          paymentMethod: input.paymentMethod,
          amountReceived,
          change,
          status: 'completed',
          createdAt: operationAt,
          recordedAt: now,
          items: { create: lines },
        },
        include: saleInclude,
      });
      for (const [productId, quantity] of quantitiesByProduct) {
        const product = productsById.get(productId);
        if (!product || product.stock === null) continue;
        await tx.stockMovement.create({
          data: {
            companyId: input.companyId,
            productId,
            productName: product.name,
            saleId: created.id,
            userId: actorUserId,
            quantityDelta: -quantity,
            reason: StockMovementReason.sale,
          },
        });
      }
      const fiscalTicket = await this.fiscal.recordSale(tx, created, actorUserId, input.registerId);
      if (now.getTime() - operationAt.getTime() > LATE_SALE_THRESHOLD_MS) {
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
      const event = this.toEvent(created, [fiscalTicket]);
      const payment = await tx.payment.create({
        data: {
          saleId: created.id,
          companyId: input.companyId,
          branchId: input.branchId,
          amount,
          method: input.paymentMethod,
          status: 'approved',
          ...(cashSession ? { cashSessionId: cashSession.id } : {}),
          createdAt: created.createdAt,
        },
      });
      const paymentEvent: PaymentEvent = {
        id: payment.id,
        saleId: payment.saleId,
        companyId: payment.companyId,
        branchId: payment.branchId,
        amount: payment.amount,
        method: payment.method,
        status: payment.status,
        createdAt: payment.createdAt.toISOString(),
      };

      await tx.syncOutbox.create({
        data: {
          entityType: 'sale',
          entityId: event.id,
          eventType: 'sale.created',
          payload: JSON.parse(JSON.stringify(event)),
        },
      });
      await tx.syncOutbox.create({
        data: {
          entityType: 'payment',
          entityId: paymentEvent.id,
          eventType: 'payment.created',
          payload: JSON.parse(JSON.stringify(paymentEvent)),
        },
      });

      return event;
    });
  }

  async findAll(companyId: string, branchId: string, query: SaleQuery): Promise<SalePageEvent> {
    const where: Prisma.SaleWhereInput = {
      companyId,
      branchId,
      ...(query.paymentMethod ? { paymentMethod: query.paymentMethod } : {}),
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
    const [rows, total, completed, pendingCount] = await Promise.all([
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
    ]);

    const tickets = await this.fiscal.ticketsForSales(rows.map((row) => row.id));
    return {
      items: rows.map((row) => this.toEvent(row, tickets.get(row.id))),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.ceil(total / query.pageSize),
      summary: {
        completedAmount: completed._sum.amount ?? 0,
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
    return this.toEvent(row, tickets.get(row.id));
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
      if (existing.status === status) return this.toEvent(existing);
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
      return this.toEvent(updated);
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
        'Annulation demandée via la suppression de vente.',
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

  async refund(
    id: string,
    companyId: string,
    branchId: string,
    actorUserId: string,
    reason: string,
    registerId: string,
  ): Promise<SaleEvent> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.sale.findFirst({
          where: { id, companyId, branchId },
          include: saleInclude,
        });
        if (!existing) throw new NotFoundException('Vente introuvable.');
        if (existing.refund) {
          return this.toEvent(existing, await this.fiscalTicketsInTx(tx, existing.id));
        }
        if (existing.status !== 'completed') {
          throw new BadRequestException('Seule une vente terminée peut être remboursée.');
        }

        const returnedQuantities = new Map<number, { quantity: number; productName: string }>();
        for (const item of existing.items) {
          if (item.productId === null || !item.stockTrackedAtSale) continue;
          const current = returnedQuantities.get(item.productId);
          returnedQuantities.set(item.productId, {
            quantity: (current?.quantity ?? 0) + item.quantity,
            productName: item.productName,
          });
        }
        for (const [productId, returned] of returnedQuantities) {
          const updatedStock = await tx.product.updateMany({
            where: { id: productId, companyId, stock: { not: null } },
            data: { stock: { increment: returned.quantity } },
          });
          if (updatedStock.count === 1) {
            await tx.stockMovement.create({
              data: {
                companyId,
                productId,
                productName: returned.productName,
                saleId: existing.id,
                userId: actorUserId,
                quantityDelta: returned.quantity,
                reason: StockMovementReason.return,
              },
            });
          }
        }

        // Un remboursement en espèces sort l'argent du tiroir de la session en cours,
        // même si la vente avait été encaissée lors d'une session précédente.
        const refundSession =
          existing.paymentMethod === 'cash'
            ? await tx.cashRegisterSession.findFirst({
                where: { companyId, branchId, registerId, status: 'open' },
                select: { id: true },
              })
            : null;
        const refund = await tx.refund.create({
          data: {
            saleId: existing.id,
            companyId,
            branchId,
            amount: existing.amount,
            reason,
            userId: actorUserId,
            cashSessionId: refundSession?.id ?? null,
          },
        });
        await tx.sale.update({
          where: { id: existing.id },
          data: { status: 'cancelled' },
        });
        await tx.payment.updateMany({
          where: { saleId: existing.id, status: { in: ['pending', 'approved'] } },
          data: { status: 'refunded' },
        });
        const updated = await tx.sale.findUniqueOrThrow({
          where: { id: existing.id },
          include: saleInclude,
        });
        await this.fiscal.recordRefund(tx, updated, refund, actorUserId, registerId);
        const event = this.toEvent(updated, await this.fiscalTicketsInTx(tx, updated.id));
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
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const existing = await this.prisma.sale.findFirst({
          where: { id, companyId, branchId, refund: { isNot: null } },
          include: saleInclude,
        });
        if (existing) {
          const tickets = await this.fiscal.ticketsForSales([existing.id]);
          return this.toEvent(existing, tickets.get(existing.id));
        }
      }
      throw error;
    }
  }

  private matchesExistingSale(existing: SaleRecord, input: CreateSaleInput): boolean {
    const amountReceived = input.paymentMethod === 'cash' ? (input.amountReceived ?? null) : null;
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
      existing.paymentMethod === input.paymentMethod &&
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

  private toEvent(row: SaleRecord, fiscalTickets?: FiscalTicketSummary[]): SaleEvent {
    return {
      id: row.id,
      companyId: row.companyId,
      branchId: row.branchId,
      customerName: row.customerName,
      customerId: row.customerId ?? undefined,
      priceOverrideApprovedById: row.priceOverrideApprovedById ?? undefined,
      subtotal: row.subtotal,
      discount: row.discount,
      amount: row.amount,
      currency: row.currency,
      paymentMethod: row.paymentMethod,
      amountReceived: row.amountReceived ?? undefined,
      change: row.change ?? undefined,
      status: row.status,
      refund: row.refund
        ? {
            id: row.refund.id,
            saleId: row.refund.saleId,
            companyId: row.refund.companyId,
            branchId: row.refund.branchId,
            amount: row.refund.amount,
            reason: row.refund.reason,
            userId: row.refund.userId,
            createdAt: row.refund.createdAt.toISOString(),
          }
        : undefined,
      createdAt: row.createdAt.toISOString(),
      items: row.items.map((item) => ({
        productId: item.productId,
        productName: item.productName,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        lineTotal: item.lineTotal,
        taxRate: item.taxRate,
      })),
      ...(fiscalTickets && fiscalTickets.length > 0 ? { fiscalTickets } : {}),
    };
  }
}
