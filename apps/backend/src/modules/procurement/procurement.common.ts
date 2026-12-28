import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { PURCHASE_PREFIXES, PurchaseType } from '@caisse/types';

import { fromMillimes, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { assertDay } from '../reports/report-period';

export type Tx = Prisma.TransactionClient;
export type Viewer = { id: string; companyId: string; branchId: string; roles: string[] };

export const today = () => tunisBusinessDate(new Date());

/** Jour d'une opération déjà faite : il existe et n'est pas à venir. */
export function assertPastDay(day: string): void {
  assertDay(day);
  if (day > today()) throw new BadRequestException('La date de l’opération est dans le futur.');
}

const numbered = (prefix: string, number: number | null) =>
  number === null ? prefix : `${prefix}-${String(number).padStart(6, '0')}`;
export const purchaseReference = (document: { type: PurchaseType; number: number | null }) =>
  numbered(PURCHASE_PREFIXES[document.type], document.number);
export const paymentReference = (payment: { type: 'payment' | 'refund'; number: number }) =>
  numbered(payment.type === 'payment' ? 'RG' : 'RB', payment.number);
export const expenseReference = (number: number) => numbered('DP', number);
export const certificateReference = (certificate: { year: number; number: number }) =>
  `${String(certificate.number).padStart(4, '0')}/${certificate.year}`;

/**
 * Un seul verrou par entreprise pour les achats : la numérotation reste continue, et deux
 * postes ne peuvent ni facturer deux fois la même réception ni régler deux fois une facture.
 */
export async function lockPurchasing(tx: Tx, companyId: string): Promise<void> {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`purchasing:${companyId}`}))::text AS locked`;
}

export const sumMillimes = (amounts: number[]) =>
  amounts.reduce((total, amount) => total + toMillimes(amount), 0);
/** Somme exacte de montants en dinars. */
export const sumTnd = (amounts: number[]) => fromMillimes(sumMillimes(amounts));

type Totals = {
  totalAmount: number;
  totalFodec: number;
  totalVat: number;
  stampDuty: number;
  rounding: number;
};
export const documentTotalMillimes = (document: Totals) =>
  sumMillimes([
    document.totalAmount,
    document.totalFodec,
    document.totalVat,
    document.stampDuty,
    document.rounding,
  ]);

export const text = (value?: string | null) => value?.trim() || null;

/** Sept chiffres et la clé, seule partie du matricule fiscal demandée par TEJ. */
export function taxNumber(taxId: string | null | undefined): string | null {
  const match = /^(\d{7})[\s/]*([A-Z])/.exec(taxId?.trim().toUpperCase() ?? '');
  return match ? `${match[1]}${match[2]}` : null;
}
