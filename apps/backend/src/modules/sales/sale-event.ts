import { Prisma } from '@prisma/client';

import { FiscalTicketRef, PaymentPart, SaleEvent } from '@caisse/types';

import { computeFiscalTotals, toMillimes } from '../fiscal/fiscal.math';
import { toPaymentPart } from '../pos/payment-modes.service';
import { roundQuantity } from '../stock/quantity';

export const saleInclude = {
  items: true,
  payments: { orderBy: { position: 'asc' as const } },
  refunds: { include: { items: true }, orderBy: { createdAt: 'asc' as const } },
} satisfies Prisma.SaleInclude;

export type SaleRecord = Prisma.SaleGetPayload<{ include: typeof saleInclude }>;

/**
 * Total de chaque ligne après remise, en millimes. Une vente antérieure aux retours
 * partiels ne l'a pas enregistré : la remise est répartie ici, toujours dans le même ordre.
 */
export function netLineTotals(sale: Pick<SaleRecord, 'items' | 'discount'>): Map<string, number> {
  if (sale.items.every((item) => item.netTotal !== null)) {
    return new Map(sale.items.map((item) => [item.id, toMillimes(item.netTotal!)]));
  }
  const items = [...sale.items].sort((left, right) => (left.id < right.id ? -1 : 1));
  const { lines } = computeFiscalTotals(
    items.map((item) => ({
      productId: null,
      name: item.productName,
      quantity: item.quantity,
      unitPriceTtc: item.unitPrice,
      taxRate: item.taxRate,
    })),
    sale.discount,
  );
  return new Map(items.map((item, index) => [item.id, lines[index]!.netTtcMillimes]));
}

/** Un ancien remboursement, sans détail par ligne, portait toujours sur toute la vente. */
export const isFullyReturned = (sale: Pick<SaleRecord, 'status' | 'refunds'>): boolean =>
  sale.refunds.some((refund) => sale.status === 'cancelled' || refund.items.length === 0);

/** Quantités déjà retournées, par ligne de vente. */
export function returnedQuantities(sale: Pick<SaleRecord, 'refunds'>): Map<string, number> {
  const returned = new Map<string, number>();
  for (const item of sale.refunds.flatMap((refund) => refund.items)) {
    returned.set(
      item.saleItemId,
      roundQuantity((returned.get(item.saleItemId) ?? 0) + item.quantity),
    );
  }
  return returned;
}

export function toSaleEvent(row: SaleRecord, fiscalTickets?: FiscalTicketRef[]): SaleEvent {
  const last = row.refunds.at(-1);
  const refundedAmount =
    row.refunds.reduce((sum, refund) => sum + Math.round(refund.amount * 1000), 0) / 1000;
  const returned = returnedQuantities(row);
  const netTotals = netLineTotals(row);
  const fullyReturned = isFullyReturned(row);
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
    payments: row.payments.map(toPaymentPart),
    amountReceived: row.amountReceived ?? undefined,
    change: row.change ?? undefined,
    status: row.status,
    refund:
      last && fullyReturned
        ? {
            id: last.id,
            saleId: last.saleId,
            companyId: last.companyId,
            branchId: last.branchId,
            amount: refundedAmount,
            reason: last.reason,
            userId: last.userId,
            createdAt: last.createdAt.toISOString(),
          }
        : undefined,
    ...(row.refunds.length > 0
      ? {
          refundedAmount,
          refunds: row.refunds.map((refund) => ({
            id: refund.id,
            amount: refund.amount,
            reason: refund.reason,
            createdAt: refund.createdAt.toISOString(),
            payments: refund.payments as unknown as PaymentPart[],
            items: refund.items.map((item) => ({
              saleItemId: item.saleItemId,
              productName: item.productName,
              unit: item.unit,
              quantity: item.quantity,
              amount: item.amount,
              restocked: item.restocked,
            })),
          })),
        }
      : {}),
    createdAt: row.createdAt.toISOString(),
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      unit: item.unit,
      lineTotal: item.lineTotal,
      netTotal: netTotals.get(item.id)! / 1000,
      // Un ancien remboursement total n'a pas de détail par ligne.
      returnedQuantity: fullyReturned ? item.quantity : (returned.get(item.id) ?? 0),
      ...(item.promotionName
        ? { promotionName: item.promotionName, listPrice: item.listPrice ?? undefined }
        : {}),
      taxRate: item.taxRate,
    })),
    ...(fiscalTickets && fiscalTickets.length > 0 ? { fiscalTickets } : {}),
  };
}
