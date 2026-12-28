import { BadRequestException } from '@nestjs/common';
import type { FiscalRecord, Prisma } from '@prisma/client';

import type { PaymentPart, SalesDocumentParties } from '@caisse/types';

import type { FiscalTicketPayload } from '../fiscal/fiscal-ticket.renderer';
import { fromMillimes, lineTotalMillimes, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { sumMillimes, Tx } from '../procurement/procurement.common';
import {
  accountMillimes,
  activeSettlements,
  addDays,
  money,
  nextNumber,
  partiesOf,
  settledMillimes,
} from './selling.common';

type Operation = {
  saleId: string;
  refundId?: string;
  companyId: string;
  branchId: string;
  customerId: number | null;
  ticketNumber: string;
  at: Date;
  userId: string;
};
export const accountAmount = (parts: PaymentPart[]) =>
  parts
    .filter((part) => part.kind === 'account')
    .reduce((total, part) => total + toMillimes(part.amount), 0);

/** Un ticket encore dû ne se rend pas en argent : seul ce qui a été payé peut l'être. */
export async function assertRefundable(
  tx: Tx,
  sale: { id: string; companyId: string; amount: number; refunds: Array<{ amount: number }> },
  parts: PaymentPart[],
): Promise<void> {
  const debt = await tx.salesDocument.findFirst({
    where: { companyId: sale.companyId, saleId: sale.id, type: 'account_sale' },
    include: { settlements: activeSettlements, creditUses: activeSettlements },
  });
  if (!debt) return;
  const open = accountMillimes(debt) - settledMillimes(debt);
  const paid = toMillimes(sale.amount) - sumMillimes(sale.refunds.map((row) => row.amount)) - open;
  const returned = sumMillimes(parts.map((part) => part.amount)) - accountAmount(parts);
  if (open > 0 && returned > paid) {
    throw new BadRequestException(
      `Le client doit encore ${money(open)} sur ce ticket : reprenez-les sur son compte.`,
    );
  }
}

/** Inscrit au compte du client la part d'un ticket vendue, ou rendue, à crédit. */
export async function recordOnAccount(
  tx: Tx,
  type: 'account_sale' | 'account_refund',
  operation: Operation,
  parts: PaymentPart[],
): Promise<void> {
  const amount = accountAmount(parts);
  if (amount === 0) return;
  const { customerId, companyId, userId } = operation;
  if (customerId === null) {
    throw new BadRequestException('Choisissez un client enregistré pour vendre à crédit.');
  }
  const customer = await tx.client.findUniqueOrThrow({ where: { id: customerId } });
  const day = tunisBusinessDate(operation.at);
  const document = await tx.salesDocument.create({
    data: {
      companyId,
      branchId: operation.branchId,
      customerId,
      type,
      saleId: operation.saleId,
      refundId: operation.refundId,
      ticketNumber: operation.ticketNumber,
      documentDay: day,
      dueDay: type === 'account_sale' ? addDays(day, customer.paymentTermDays ?? 0) : null,
      parties: (await partiesOf(tx, companyId, customerId)) as unknown as Prisma.InputJsonValue,
      totalAmount: fromMillimes(amount),
      createdById: userId,
      createdByName: await userDisplayName(tx, userId),
    },
  });
  if (type === 'account_sale') return;
  // Le retour éteint d'abord la dette de ce ticket ; le surplus reste à la disposition du client.
  const debt = await tx.salesDocument.findFirst({
    where: { companyId, saleId: operation.saleId, type: 'account_sale' },
    include: { settlements: activeSettlements, creditUses: activeSettlements },
  });
  const settled = debt ? Math.min(amount, accountMillimes(debt) - settledMillimes(debt)) : 0;
  if (debt && settled > 0) {
    await tx.customerSettlement.create({
      data: {
        documentId: debt.id,
        creditNoteId: document.id,
        amount: fromMillimes(settled),
        createdById: userId,
      },
    });
  }
}

/**
 * Lignes hors taxes d'un ticket. Le hors taxes de chaque taux est celui du journal
 * fiscal, réparti sur les lignes : la facture égale le ticket au millime.
 */
export function ticketLines(payload: FiscalTicketPayload) {
  const rates = new Map(payload.taxBreakdown.map((entry) => [entry.rate, { ...entry, seen: 0, ht: 0 }]));
  return payload.lines.map((line, position) => {
    const rate = rates.get(line.taxRate)!;
    rate.seen += line.netTtcMillimes;
    const reached = rate.ttcMillimes
      ? Math.round((rate.seen * rate.htMillimes) / rate.ttcMillimes)
      : 0;
    const ht = reached - rate.ht;
    rate.ht = reached;
    const full = lineTotalMillimes(line.unitPriceHtMillimes, line.quantity);
    const gross =
      line.grossTtcMillimes ?? lineTotalMillimes(line.unitPriceTtcMillimes, line.quantity);
    return {
      position,
      productName: line.name,
      unit: (line.unit ?? 'piece') as 'piece',
      quantity: line.quantity,
      unitPrice: fromMillimes(line.unitPriceHtMillimes),
      discountRate:
        line.netTtcMillimes < gross && full > 0
          ? Math.max(0, Math.round((1 - ht / full) * 10_000) / 100)
          : 0,
      vatRate: line.taxRate,
      lineTotal: fromMillimes(ht),
      vatAmount: fromMillimes(line.netTtcMillimes - ht),
    };
  });
}

/** Facture d'un ticket, ou avoir de son retour : déjà réglés et sortis du stock en caisse. */
export async function createFromTicket(
  tx: Tx,
  record: FiscalRecord,
  type: 'invoice' | 'credit_note',
  input: {
    id?: string;
    customerId: number;
    parties: SalesDocumentParties;
    day: string;
    stampDuty?: number;
    note?: string | null;
    userId: string;
  },
): Promise<string> {
  const document = await tx.salesDocument.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      companyId: record.companyId,
      branchId: record.branchId,
      customerId: input.customerId,
      type,
      number: await nextNumber(tx, record.companyId, type),
      saleId: record.saleId,
      refundId: record.refundId,
      ticketNumber: record.ticketNumber,
      documentDay: input.day,
      dueDay: type === 'invoice' ? input.day : null,
      note: input.note ?? null,
      parties: input.parties as unknown as Prisma.InputJsonValue,
      totalAmount: fromMillimes(record.totalHtMillimes),
      totalVat: fromMillimes(record.totalTaxMillimes),
      stampDuty: input.stampDuty ?? 0,
      paidOnTicket: fromMillimes(record.totalTtcMillimes),
      createdById: input.userId,
      createdByName: await userDisplayName(tx, input.userId),
      items: { create: ticketLines(record.payload as unknown as FiscalTicketPayload) },
    },
  });
  return document.id;
}

/** Retour d'un ticket déjà facturé : son avoir naît avec lui. */
export async function creditInvoicedTicket(
  tx: Tx,
  companyId: string,
  refundId: string,
  userId: string,
): Promise<void> {
  const record = await tx.fiscalRecord.findFirstOrThrow({
    where: { companyId, refundId, operationType: 'refund', ticketType: 'normal' },
  });
  const invoice = await tx.salesDocument.findFirst({
    where: { companyId, saleId: record.saleId, type: 'invoice' },
  });
  if (!invoice) return;
  await createFromTicket(tx, record, 'credit_note', {
    customerId: invoice.customerId,
    parties: invoice.parties as unknown as SalesDocumentParties,
    day: tunisBusinessDate(new Date()),
    note: `Avoir sur la facture FC-${String(invoice.number).padStart(6, '0')}`,
    userId,
  });
}
