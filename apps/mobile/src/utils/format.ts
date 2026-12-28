import { activePromotion, PAYMENT_KIND_LABELS, type PaymentPart } from '@caisse/types';

import type { Product, ProductUnit, SaleRecord } from '../types';

export const LOW_STOCK_THRESHOLD = 5;

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** Total d'une ligne au millime, calculé comme le serveur (quantité en millièmes). */
export const lineTotal = (price: number, qty: number) =>
  Math.round((Math.round(price * 1000) * Math.round(qty * 1000)) / 1000) / 1000;
export const UNIT_SYMBOLS: Record<ProductUnit, string> = {
  piece: 'unité',
  kg: 'kg',
  litre: 'L',
  metre: 'm',
};
export const isMeasured = (unit?: ProductUnit) => unit !== undefined && unit !== 'piece';
export const formatQty = (qty: number, unit?: ProductUnit) =>
  unit !== undefined && unit !== 'piece'
    ? `${qty.toFixed(3).replace('.', ',')} ${UNIT_SYMBOLS[unit]}`
    : String(round3(qty)).replace('.', ',');
export const formatTND = (n: number) => `${n.toFixed(3)} TND`;
export const parseDecimal = (value: string) => parseFloat(value.replace(',', '.'));
export const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const isLowStock = (stock?: number | null, threshold = LOW_STOCK_THRESHOLD) =>
  typeof stock === 'number' && stock <= threshold;
/** Règlements d'une vente ; une vente enregistrée avant le paiement mixte n'a qu'un mode. */
export const salePayments = (sale: SaleRecord): PaymentPart[] => {
  if (sale.payments?.length) return sale.payments;
  const kind =
    sale.paymentMethod === 'Carte' ? 'card' : sale.paymentMethod === 'Mobile' ? 'mobile' : 'cash';
  return [{ code: kind, kind, label: PAYMENT_KIND_LABELS[kind], amount: sale.total }];
};
export const paymentLabel = (sale: SaleRecord) =>
  salePayments(sale)
    .map((part) => part.label)
    .join(' + ');
/** Montant restant après les retours. */
export const saleNet = (sale: SaleRecord) => round3(sale.total - (sale.refundedAmount ?? 0));
export const sellingPrice = (product: Pick<Product, 'price' | 'promotions'>, at: Date) =>
  activePromotion(product, at)?.price ?? product.price;

export const isRefunded = (sale: SaleRecord) => sale.status === 'refunded';

export const startOfDay = (date = new Date()) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

export const isToday = (iso: string) => new Date(iso) >= startOfDay();

export const PERIODS = ["Aujourd'hui", '7 jours', '30 jours', 'Tout'] as const;
export type Period = (typeof PERIODS)[number];

export const inPeriod = (iso: string, period: Period) => {
  if (period === 'Tout') return true;
  const date = new Date(iso);
  const from = startOfDay();
  if (period === '7 jours') from.setDate(from.getDate() - 6);
  if (period === '30 jours') from.setDate(from.getDate() - 29);
  return date >= from;
};

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

export function buildReceiptText(sale: SaleRecord, companyName: string) {
  const lines = [
    companyName,
    sale.fiscalTickets?.[0]
      ? `Ticket fiscal N° ${sale.fiscalTickets[0].ticketNumber}`
      : `Ticket provisoire #${sale.id} (non fiscal)`,
    formatDateTime(sale.date),
    `Client : ${sale.customer}`,
    '--------------------------------',
    ...sale.items.map(
      (i) => `${formatQty(i.qty, i.unit)} x ${i.name}  ${lineTotal(i.price, i.qty).toFixed(3)}`,
    ),
    '--------------------------------',
  ];
  if (sale.discount) {
    lines.push(`Sous-total : ${(sale.subtotal ?? sale.total + sale.discount).toFixed(3)} TND`);
    lines.push(`Remise : -${sale.discount.toFixed(3)} TND`);
  }
  lines.push(`TOTAL : ${sale.total.toFixed(3)} TND`);
  for (const part of salePayments(sale)) {
    lines.push(`Payé en ${part.label} : ${part.amount.toFixed(3)} TND`);
  }
  if (sale.amountReceived != null) lines.push(`Reçu : ${sale.amountReceived.toFixed(3)} TND`);
  if (sale.change != null && sale.change > 0) lines.push(`Rendu : ${sale.change.toFixed(3)} TND`);
  if (sale.status === 'refunded') lines.push('*** VENTE REMBOURSÉE ***');
  else if (sale.refundedAmount) {
    lines.push(`Déjà retourné : ${sale.refundedAmount.toFixed(3)} TND`);
  }
  lines.push('Merci de votre visite !');
  return lines.join('\n');
}
