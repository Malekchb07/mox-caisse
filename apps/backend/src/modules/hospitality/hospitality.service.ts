import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { FiscalService } from '../fiscal/fiscal.service';
import { PaymentModesService } from '../pos/payment-modes.service';
import { PromotionsService } from '../pos/promotions.service';
import { PrismaService } from '../prisma/prisma.service';
import { saleInclude, toSaleEvent } from '../sales/sale-event';
import { StockService } from '../stock/stock.service';
import {
  CloseHospitalityOrderDto,
  HospitalityOrderItemDto,
  UpdateKitchenTicketDto,
} from './hospitality.dto';

const orderInclude = { items: { orderBy: { createdAt: 'asc' as const } } };
const tableInclude = { activeOrder: { include: orderInclude } };
const ticketInclude = {
  items: true,
  order: { include: { table: true } },
};

const defaultTables = [
  { label: 'T1', seats: 2 },
  { label: 'T2', seats: 2 },
  { label: 'T3', seats: 4 },
  { label: 'T4', seats: 4 },
  { label: 'T5', seats: 4 },
  { label: 'T6', seats: 6 },
  { label: 'Terrasse 1', seats: 4 },
  { label: 'Terrasse 2', seats: 4 },
];

type Scope = { companyId: string; branchId: string; userId: string };
type OrderWithItems = Prisma.HospitalityOrderGetPayload<{ include: typeof orderInclude }>;
type TableWithOrder = Prisma.DiningTableGetPayload<{ include: typeof tableInclude }>;
type TicketWithRelations = Prisma.KitchenTicketGetPayload<{ include: typeof ticketInclude }>;

@Injectable()
export class HospitalityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
    private readonly stock: StockService,
    private readonly paymentModes: PaymentModesService,
    private readonly promotions: PromotionsService,
  ) {}

  async findTables(companyId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, companyId },
      include: { company: { select: { businessType: true } } },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');

    if (
      ['cafe', 'restaurant', 'fast_food', 'pastry'].includes(
        branch.businessType ?? branch.company.businessType,
      )
    ) {
      await this.prisma.diningTable.createMany({
        data: defaultTables.map((table) => ({ ...table, companyId, branchId })),
        skipDuplicates: true,
      });
    }

    const tables = await this.prisma.diningTable.findMany({
      where: { companyId, branchId },
      include: tableInclude,
      orderBy: { createdAt: 'asc' },
    });
    return tables.map((table) => this.toTableEvent(table));
  }

  async createTable(companyId: string, branchId: string, input: { label: string; seats: number }) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, companyId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');
    const table = await this.prisma.diningTable.create({
      data: { ...input, companyId, branchId },
      include: tableInclude,
    });
    return this.toTableEvent(table);
  }

  async openOrder(tableId: string, scope: Scope) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockTable(tx, tableId, scope);
      const table = await tx.diningTable.findFirst({
        where: { id: tableId, companyId: scope.companyId, branchId: scope.branchId },
        include: tableInclude,
      });
      if (!table) throw new NotFoundException('Table introuvable dans cet établissement.');
      if (table.activeOrder) return this.toOrderEvent(table.activeOrder);

      const order = await tx.hospitalityOrder.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          tableId,
          openedById: scope.userId,
        },
        include: orderInclude,
      });
      await tx.diningTable.update({
        where: { id: tableId },
        data: { activeOrderId: order.id },
      });
      return this.toOrderEvent(order);
    });
  }

  async updateOrderItems(orderId: string, scope: Scope, inputItems: HospitalityOrderItemDto[]) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId, scope);
      if (order.status !== 'open') throw new ConflictException('Cette commande est déjà clôturée.');

      const productIds = inputItems.map((item) => item.productId);
      const products = await tx.product.findMany({
        where: { companyId: scope.companyId, id: { in: productIds } },
      });
      if (products.length !== new Set(productIds).size) {
        throw new NotFoundException('Un ou plusieurs produits sont introuvables.');
      }
      const prices = await this.promotions.pricesAt(tx, scope.companyId, products, new Date());

      const existingItems = await tx.hospitalityOrderItem.findMany({
        where: { orderId },
      });
      const existingByProduct = new Map(
        existingItems
          .filter((item) => item.productId !== null)
          .map((item) => [item.productId as number, item]),
      );
      const desiredByProduct = new Map(inputItems.map((item) => [item.productId, item]));

      for (const existing of existingItems) {
        if (existing.productId === null) continue;
        const desired = desiredByProduct.get(existing.productId);
        const quantity = desired?.quantity ?? 0;
        if (quantity < existing.sentQuantity) {
          throw new ConflictException(
            `${existing.productName} a déjà été envoyé en cuisine et ne peut pas être retiré.`,
          );
        }
        if (!desired) {
          await tx.hospitalityOrderItem.delete({ where: { id: existing.id } });
          continue;
        }
        const product = products.find((candidate) => candidate.id === existing.productId)!;
        await tx.hospitalityOrderItem.update({
          where: { id: existing.id },
          data: {
            quantity,
            ...(existing.sentQuantity === 0
              ? { productName: product.name, unitPrice: prices.get(product.id)!.price }
              : {}),
          },
        });
      }

      for (const [productId, desired] of desiredByProduct) {
        if (existingByProduct.has(productId)) continue;
        const product = products.find((candidate) => candidate.id === productId)!;
        await tx.hospitalityOrderItem.create({
          data: {
            orderId,
            productId,
            productName: product.name,
            unitPrice: prices.get(productId)!.price,
            quantity: desired.quantity,
          },
        });
      }

      const updated = await tx.hospitalityOrder.findUniqueOrThrow({
        where: { id: orderId },
        include: orderInclude,
      });
      return this.toOrderEvent(updated);
    });
  }

  async sendKitchenTicket(orderId: string, scope: Scope) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId, scope);
      if (order.status !== 'open') throw new ConflictException('Cette commande est déjà clôturée.');
      const items = await tx.hospitalityOrderItem.findMany({
        where: { orderId, quantity: { gt: 0 } },
        orderBy: { createdAt: 'asc' },
      });
      const unsent = items.filter((item) => item.quantity > item.sentQuantity);
      if (unsent.length === 0) {
        throw new BadRequestException('Aucun nouvel article à envoyer en cuisine.');
      }

      const ticket = await tx.kitchenTicket.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          orderId,
          items: {
            create: unsent.map((item) => ({
              productId: item.productId,
              productName: item.productName,
              unitPrice: item.unitPrice,
              quantity: item.quantity - item.sentQuantity,
            })),
          },
          transitions: { create: { toStatus: 'sent', userId: scope.userId } },
        },
        include: ticketInclude,
      });
      for (const item of unsent) {
        await tx.hospitalityOrderItem.update({
          where: { id: item.id },
          data: { sentQuantity: item.quantity },
        });
      }
      return this.toTicketEvent(ticket);
    });
  }

  async cancelEmptyOrder(orderId: string, scope: Scope): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId, scope);
      if (order.status !== 'open') throw new ConflictException('Cette commande est déjà clôturée.');
      const [itemCount, ticketCount] = await Promise.all([
        tx.hospitalityOrderItem.count({ where: { orderId } }),
        tx.kitchenTicket.count({ where: { orderId } }),
      ]);
      if (itemCount || ticketCount) {
        throw new ConflictException('Seule une commande vide peut libérer la table.');
      }
      await tx.hospitalityOrder.update({
        where: { id: orderId },
        data: { status: 'closed', closedAt: new Date() },
      });
      await tx.diningTable.updateMany({
        where: { id: order.tableId, activeOrderId: orderId },
        data: { activeOrderId: null },
      });
    });
  }

  async findKitchenTickets(companyId: string, branchId: string) {
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        companyId,
        branchId,
        order: { status: 'open' },
      },
      include: ticketInclude,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return tickets.map((ticket) => this.toTicketEvent(ticket));
  }

  async updateKitchenTicketStatus(ticketId: string, scope: Scope, input: UpdateKitchenTicketDto) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.kitchenTicket.findFirst({
        where: {
          id: ticketId,
          companyId: scope.companyId,
          branchId: scope.branchId,
          order: { status: 'open' },
        },
        select: { id: true },
      });
      if (!current) throw new NotFoundException('Ticket cuisine introuvable.');
      await tx.$queryRaw`SELECT "id" FROM "KitchenTicket" WHERE "id" = ${ticketId} FOR UPDATE`;
      const ticket = await tx.kitchenTicket.findFirst({
        where: {
          id: ticketId,
          companyId: scope.companyId,
          branchId: scope.branchId,
          order: { status: 'open' },
        },
        include: ticketInclude,
      });
      if (!ticket) throw new NotFoundException('Ticket cuisine introuvable.');
      const permitted =
        (ticket.status === 'sent' && input.status === 'preparing') ||
        (ticket.status === 'preparing' && input.status === 'ready') ||
        (ticket.status === 'ready' && input.status === 'preparing');
      if (!permitted) {
        throw new ConflictException('Transition d’état cuisine non autorisée.');
      }

      const updated = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: {
          status: input.status,
          transitions: {
            create: { fromStatus: ticket.status, toStatus: input.status, userId: scope.userId },
          },
        },
        include: ticketInclude,
      });
      return this.toTicketEvent(updated);
    });
  }

  async closeOrder(orderId: string, scope: Scope, input: CloseHospitalityOrderDto, registerId: string) {
    return this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, orderId, scope);
      if (order.status === 'closed' && order.saleId) {
        const existingSale = await tx.sale.findUnique({
          where: { id: order.saleId },
          include: saleInclude,
        });
        if (existingSale) {
          const tickets = await tx.fiscalRecord.findMany({
            where: { saleId: existingSale.id, ticketType: 'normal' },
            orderBy: { sequence: 'asc' },
          });
          return toSaleEvent(
            existingSale,
            tickets.map((record) => this.fiscal.toSummary(record)),
          );
        }
      }
      if (order.status !== 'open') throw new ConflictException('Cette commande est déjà clôturée.');

      const table = await tx.diningTable.findFirst({
        where: { id: order.tableId, companyId: scope.companyId, branchId: scope.branchId },
      });
      if (!table || table.activeOrderId !== order.id) {
        throw new ConflictException('La commande active de la table a changé.');
      }
      const cashSession = await tx.cashRegisterSession.findFirst({
        where: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          registerId,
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
      const items = await tx.hospitalityOrderItem.findMany({
        where: { orderId },
        orderBy: { createdAt: 'asc' },
      });
      if (items.length === 0)
        throw new BadRequestException('La commande ne contient aucun article.');

      const productIds = items.flatMap((item) => (item.productId === null ? [] : [item.productId]));
      const products = await tx.product.findMany({
        where: { companyId: scope.companyId, id: { in: productIds } },
      });
      const productsById = new Map(products.map((product) => [product.id, product]));
      const subtotal = this.roundTnd(
        items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0),
      );
      const payment = await this.paymentModes.resolve(tx, scope.companyId, input, subtotal);
      if (payment.parts.some((part) => part.kind === 'store_credit')) {
        throw new BadRequestException('Un bon d’achat se prend à la caisse, pas à la table.');
      }
      const sale = await tx.sale.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          customerName: table.label,
          subtotal,
          amount: subtotal,
          currency: 'TND',
          paymentMethod: payment.method,
          amountReceived: payment.amountReceived,
          change: payment.change,
          status: 'completed',
          items: {
            create: items.map((item) => {
              const product =
                item.productId === null ? undefined : productsById.get(item.productId);
              return {
                productId: product?.id ?? null,
                productName: item.productName,
                unitPrice: item.unitPrice,
                quantity: item.quantity,
                unit: product?.unit ?? 'piece',
                unitCost: product?.averageCost ?? null,
                lineTotal: this.roundTnd(item.unitPrice * item.quantity),
                netTotal: this.roundTnd(item.unitPrice * item.quantity),
                taxRate: product?.taxRate ?? 19,
                stockTrackedAtSale: product !== undefined && product.stock !== null,
              };
            }),
          },
        },
        include: saleInclude,
      });

      await this.stock.moveSale(tx, scope, sale.id, 'sale', sale.items);

      const payments = await this.paymentModes.record(
        tx,
        sale,
        payment.parts,
        cashSession?.id ?? null,
      );
      const fiscalTicket = await this.fiscal.recordSale(
        tx,
        { ...sale, payments: payment.parts },
        scope.userId,
        registerId,
      );
      const event = toSaleEvent({ ...sale, payments }, [fiscalTicket]);
      await tx.syncOutbox.create({
        data: {
          entityType: 'sale',
          entityId: event.id,
          eventType: 'sale.created',
          payload: JSON.parse(JSON.stringify(event)),
        },
      });
      await tx.hospitalityOrder.update({
        where: { id: order.id },
        data: { status: 'closed', saleId: sale.id, closedAt: new Date() },
      });
      await tx.diningTable.update({
        where: { id: table.id },
        data: { activeOrderId: null },
      });
      return event;
    });
  }

  private async lockTable(
    tx: Prisma.TransactionClient,
    tableId: string,
    scope: Scope,
  ): Promise<void> {
    const table = await tx.diningTable.findFirst({
      where: { id: tableId, companyId: scope.companyId, branchId: scope.branchId },
      select: { id: true },
    });
    if (!table) throw new NotFoundException('Table introuvable dans cet établissement.');
    await tx.$queryRaw`SELECT "id" FROM "DiningTable" WHERE "id" = ${tableId} FOR UPDATE`;
  }

  private async lockOrder(tx: Prisma.TransactionClient, orderId: string, scope: Scope) {
    const order = await tx.hospitalityOrder.findFirst({
      where: { id: orderId, companyId: scope.companyId, branchId: scope.branchId },
      select: { id: true },
    });
    if (!order) throw new NotFoundException('Commande introuvable.');
    await tx.$queryRaw`SELECT "id" FROM "HospitalityOrder" WHERE "id" = ${orderId} FOR UPDATE`;
    return tx.hospitalityOrder.findFirstOrThrow({
      where: { id: orderId, companyId: scope.companyId, branchId: scope.branchId },
      include: orderInclude,
    });
  }

  private toTableEvent(table: TableWithOrder) {
    return {
      id: table.id,
      label: table.label,
      seats: table.seats,
      activeOrder: table.activeOrder ? this.toOrderEvent(table.activeOrder) : null,
    };
  }

  private toOrderEvent(order: OrderWithItems) {
    return {
      id: order.id,
      tableId: order.tableId,
      status: order.status,
      items: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        sentQuantity: item.sentQuantity,
      })),
      createdAt: order.createdAt.toISOString(),
      updatedAt: order.updatedAt.toISOString(),
      ...(order.closedAt ? { closedAt: order.closedAt.toISOString() } : {}),
    };
  }

  private toTicketEvent(ticket: TicketWithRelations) {
    return {
      id: ticket.id,
      orderId: ticket.orderId,
      tableId: ticket.order.tableId,
      tableLabel: ticket.order.table.label,
      status: ticket.status,
      items: ticket.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      })),
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    };
  }

  private roundTnd(amount: number): number {
    return Math.round((amount + Number.EPSILON) * 1000) / 1000;
  }
}
