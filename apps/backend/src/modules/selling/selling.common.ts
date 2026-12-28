import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import {
  EditableSalesDocumentType,
  isCustomerCredit,
  isCustomerDebit,
  SALES_DOCUMENT_LABELS,
  SALES_DOCUMENT_PREFIXES,
  SalesDocumentParties,
  SalesDocumentType,
} from '@caisse/types';

import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import type { PrismaService } from '../prisma/prisma.service';
import { sumMillimes, Tx } from '../procurement/procurement.common';

export type Client = Tx | PrismaService;

/** Un verrou par entreprise : numérotation continue, et rien n'est facturé ou réglé deux fois. */
export async function lockSelling(tx: Tx, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`selling:${companyId}`}))::text AS locked`;
}

export const salesReference = (document: {
  type: SalesDocumentType;
  number: number | null;
  ticketNumber: string | null;
}) =>
  document.type === 'account_sale' || document.type === 'account_refund'
    ? `Ticket ${document.ticketNumber ?? ''}`.trim()
    : `${SALES_DOCUMENT_PREFIXES[document.type]}-${String(document.number).padStart(6, '0')}`;
export const customerPaymentReference = (payment: { type: 'payment' | 'refund'; number: number }) =>
  `${payment.type === 'payment' ? 'EN' : 'RE'}-${String(payment.number).padStart(6, '0')}`;

export const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

type Totals = { totalAmount: number; totalVat: number; stampDuty: number; paidOnTicket: number };
export const totalsOnly = {
  totalAmount: true,
  totalVat: true,
  stampDuty: true,
  paidOnTicket: true,
} as const;
export const salesTotalMillimes = (document: Omit<Totals, 'paidOnTicket'>) =>
  sumMillimes([document.totalAmount, document.totalVat, document.stampDuty]);
/** Part d'une pièce qui entre dans le compte du client. */
export const accountMillimes = (document: Totals) =>
  salesTotalMillimes(document) - toMillimes(document.paidOnTicket);

export const activeSettlements = {
  where: { cancelledAt: null },
  select: { amount: true },
} as const;
type Settled = {
  settlements: Array<{ amount: number }>;
  creditUses: Array<{ amount: number }>;
};
export const settledMillimes = (document: Settled) =>
  sumMillimes([...document.settlements, ...document.creditUses].map((row) => row.amount));

/** Vendeur et client recopiés dans la pièce : une réimpression reste identique. */
export async function partiesOf(
  client: Client,
  companyId: string,
  customerId: number,
): Promise<SalesDocumentParties> {
  const [company, customer] = await Promise.all([
    client.company.findUniqueOrThrow({ where: { id: companyId } }),
    client.client.findUniqueOrThrow({ where: { id: customerId } }),
  ]);
  return {
    seller: {
      name: company.legalName ?? company.name,
      taxId: company.taxId,
      address: company.address,
      phone: company.phone,
    },
    customer: {
      name: customer.name,
      taxId: customer.taxId,
      address: customer.address,
      phone: customer.phone,
    },
    vatExemption: null,
  };
}

export async function nextNumber(
  tx: Tx,
  companyId: string,
  type: EditableSalesDocumentType,
): Promise<number> {
  const last = await tx.salesDocument.aggregate({
    where: { companyId, type },
    _max: { number: true },
  });
  return (last._max.number ?? 0) + 1;
}

/** Une facture ou un avoir ne peut pas être daté avant le précédent : la série suit les dates. */
export async function assertChronological(
  tx: Tx,
  companyId: string,
  type: 'invoice' | 'credit_note',
  day: string,
): Promise<void> {
  const last = await tx.salesDocument.findFirst({
    where: { companyId, type },
    orderBy: { number: 'desc' },
  });
  if (last && last.documentDay > day) {
    throw new ConflictException(
      `${SALES_DOCUMENT_LABELS[type]} : la date ne peut pas précéder celle de ${salesReference(last)} (${last.documentDay.split('-').reverse().join('/')}).`,
    );
  }
}

/** Solde par client, en millimes : pièces dues − avoirs − règlements (retenue comprise) + remboursements. */
export async function customerBalances(
  client: Client,
  companyId: string,
  customerId?: number,
): Promise<Map<number, number>> {
  const [documents, payments] = await Promise.all([
    client.salesDocument.groupBy({
      by: ['customerId', 'type'],
      where: { companyId, customerId, status: 'validated' },
      _sum: totalsOnly,
    }),
    client.customerPayment.groupBy({
      by: ['customerId', 'type'],
      where: { companyId, customerId, cancelledAt: null },
      _sum: { amount: true, withheld: true },
    }),
  ]);
  const balances = new Map<number, number>();
  const add = (id: number, millimes: number) => balances.set(id, (balances.get(id) ?? 0) + millimes);
  for (const { customerId: id, type, _sum: sums } of documents) {
    const amount = accountMillimes({
      totalAmount: sums.totalAmount ?? 0,
      totalVat: sums.totalVat ?? 0,
      stampDuty: sums.stampDuty ?? 0,
      paidOnTicket: sums.paidOnTicket ?? 0,
    });
    if (isCustomerDebit(type)) add(id, amount);
    if (isCustomerCredit(type)) add(id, -amount);
  }
  for (const { customerId: id, type, _sum: sums } of payments) {
    const amount = toMillimes(sums.amount ?? 0) + toMillimes(sums.withheld ?? 0);
    add(id, type === 'payment' ? -amount : amount);
  }
  return balances;
}

/** Dette du client et marchandise livrée pas encore facturée. */
export async function customerExposure(
  tx: Tx,
  companyId: string,
  customerId: number,
): Promise<number> {
  const [balances, delivered] = await Promise.all([
    customerBalances(tx, companyId, customerId),
    tx.salesDocumentItem.findMany({
      where: { document: { companyId, customerId, type: 'delivery', status: 'validated' } },
      select: {
        quantity: true,
        lineTotal: true,
        vatAmount: true,
        derivedItems: {
          where: { document: { status: 'validated' } },
          select: { quantity: true },
        },
      },
    }),
  ]);
  return delivered.reduce((total, item) => {
    const left = item.quantity - item.derivedItems.reduce((sum, row) => sum + row.quantity, 0);
    return (
      total + Math.round((sumMillimes([item.lineTotal, item.vatAmount]) * left) / item.quantity)
    );
  }, balances.get(customerId) ?? 0);
}

export const money = (millimes: number) => `${fromMillimes(millimes).toFixed(3)} TND`;
export type JsonParties = Prisma.InputJsonValue;
