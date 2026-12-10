import type { SaleRecord } from '../types/index';

export const LOW_STOCK_THRESHOLD = 5;

export const round3 = (n: number) => Math.round(n * 1000) / 1000;
export const formatTND = (n: number) => `${n.toFixed(3)} TND`;
export const parseDecimal = (value: string) => parseFloat(value.replace(',', '.'));
export const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
export const isLowStock = (stock?: number | null, threshold = LOW_STOCK_THRESHOLD) =>
  typeof stock === 'number' && stock <= threshold;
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
    ...sale.items.map((i) => `${i.qty} x ${i.name}  ${(i.price * i.qty).toFixed(3)}`),
    '--------------------------------',
  ];
  if (sale.discount) {
    lines.push(`Sous-total : ${(sale.subtotal ?? sale.total + sale.discount).toFixed(3)} TND`);
    lines.push(`Remise : -${sale.discount.toFixed(3)} TND`);
  }
  lines.push(`TOTAL : ${sale.total.toFixed(3)} TND`);
  lines.push(`Paiement : ${sale.paymentMethod}`);
  if (sale.amountReceived != null) lines.push(`Reçu : ${sale.amountReceived.toFixed(3)} TND`);
  if (sale.change != null && sale.change > 0) lines.push(`Rendu : ${sale.change.toFixed(3)} TND`);
  if (sale.status === 'refunded') lines.push('*** VENTE REMBOURSÉE ***');
  lines.push('Merci de votre visite !');
  return lines.join('\n');
}
