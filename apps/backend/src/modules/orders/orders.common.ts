import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { OnlineStore, Prisma } from '@prisma/client';

import {
  DEFAULT_STORE_SETTINGS,
  OrderLine,
  orderReference,
  OrderView,
  runReference,
  StoreSettings,
  tunisianPhone,
  WebhookEvent,
} from '@caisse/types';

import { fromMillimes, lineTotalMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import type { PrismaService } from '../prisma/prisma.service';
import { Tx } from '../procurement/procurement.common';

export type Client = Tx | PrismaService;

export const orderInclude = {
  items: { orderBy: { position: 'asc' } },
  events: { orderBy: { at: 'asc' } },
  stops: {
    where: { outcome: { not: 'failed' } },
    select: { run: { select: { id: true, number: true } } },
  },
} satisfies Prisma.CustomerOrderInclude;
export type OrderRecord = Prisma.CustomerOrderGetPayload<{ include: typeof orderInclude }>;

/** Numérotation continue, stock promis une seule fois, un seul client par téléphone. */
export async function lockOrders(tx: Tx, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`orders:${companyId}`}))::text AS locked`;
}

export async function lockOrder(tx: Tx, companyId: string, id: string): Promise<OrderRecord> {
  await tx.$queryRaw`SELECT "id" FROM "CustomerOrder" WHERE "id" = ${id} FOR UPDATE`;
  const order = await tx.customerOrder.findFirst({ where: { id, companyId }, include: orderInclude });
  if (!order) throw new NotFoundException('Commande introuvable.');
  return order;
}

export async function addEvent(
  tx: Tx,
  orderId: string,
  label: string,
  userId?: string,
): Promise<void> {
  await tx.customerOrderEvent.create({
    data: { orderId, label, userId, byName: userId ? await userDisplayName(tx, userId) : null },
  });
  // Chaque étape d'une commande passe ici : les outils reliés sont prévenus avec elle.
  const { branchId } = await tx.customerOrder.findUniqueOrThrow({
    where: { id: orderId },
    select: { branchId: true },
  });
  const webhooks = await tx.webhook.findMany({
    where: { branchId, isActive: true, events: { has: 'order.changed' satisfies WebhookEvent } },
    select: { id: true },
  });
  if (webhooks.length === 0) return;
  await tx.webhookDelivery.createMany({
    data: webhooks.map(({ id }) => ({ webhookId: id, event: 'order.changed', orderId })),
  });
}

export function requirePhone(raw: string): string {
  const phone = tunisianPhone(raw);
  if (!phone) throw new BadRequestException('Le téléphone doit être un numéro tunisien à 8 chiffres.');
  return phone;
}

export function toSettings(row: OnlineStore | null): StoreSettings {
  if (!row) return DEFAULT_STORE_SETTINGS;
  const { companyId: _companyId, updatedAt: _updatedAt, ...settings } = row;
  return settings;
}

type Line = OrderRecord['items'][number];
const lineMillimes = (item: Pick<Line, 'unitPrice' | 'quantity' | 'preparedQuantity'>) =>
  lineTotalMillimes(toMillimes(item.unitPrice), item.preparedQuantity ?? item.quantity);
export const itemsMillimes = (
  items: Array<Pick<Line, 'unitPrice' | 'quantity' | 'preparedQuantity'>>,
) => items.reduce((sum, item) => sum + lineMillimes(item), 0);
export const orderMillimes = (order: Pick<OrderRecord, 'items' | 'deliveryFee'>) =>
  itemsMillimes(order.items) + toMillimes(order.deliveryFee);

export function toOrderView(order: OrderRecord, slug: string | null): OrderView {
  const run = order.stops[order.stops.length - 1]?.run;
  return {
    id: order.id,
    reference: orderReference(order.number),
    externalId: order.externalId,
    status: order.status,
    channel: order.channel,
    method: order.method,
    customer: {
      id: order.customerId,
      name: order.customerName,
      phone: order.phone,
      email: order.email,
    },
    address: order.address,
    zone: order.zoneName,
    delay: order.delay,
    note: order.note,
    items: order.items.map(
      (item): OrderLine => ({
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        unit: item.unit,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
        preparedQuantity: item.preparedQuantity,
        lineTotal: fromMillimes(lineMillimes(item)),
      }),
    ),
    itemsTotal: fromMillimes(itemsMillimes(order.items)),
    deliveryFee: order.deliveryFee,
    total: fromMillimes(orderMillimes(order)),
    saleId: order.saleId,
    paidLabel: order.paidLabel,
    run: run ? { id: run.id, reference: runReference(run.number) } : null,
    cancelReason: order.cancelReason,
    tracking: slug ? { slug, token: order.token } : null,
    createdAt: order.createdAt.toISOString(),
    events: order.events.map((event) => ({
      label: event.label,
      at: event.at.toISOString(),
      byName: event.byName,
    })),
  };
}

export const changed = (message = 'La commande a changé entre-temps : rechargez la page.') =>
  new ConflictException(message);
