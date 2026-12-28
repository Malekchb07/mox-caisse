import type { Prisma, Subscription, SubscriptionUse } from '@prisma/client';
import { randomInt } from 'node:crypto';

import {
  DEFAULT_LOYALTY_PROGRAM,
  isValidEan13,
  LoyaltyProgram,
  PointsEntry,
  SubscriptionView,
  VOUCHER_PREFIX,
  VoucherView,
} from '@caisse/types';

import { fromMillimes, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import type { PrismaService } from '../prisma/prisma.service';
import { sumMillimes, Tx } from '../procurement/procurement.common';
import { addDays } from '../selling/selling.common';

export type Client = Tx | PrismaService;

/** Même jour, `months` mois plus tard, ou le dernier jour de ce mois. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

/** Code EAN-13 tiré au hasard : lisible par une douchette, impossible à deviner de proche en proche. */
export function randomCode(prefix: string): string {
  const body = prefix + String(randomInt(10 ** 10)).padStart(10, '0');
  for (let digit = 0; digit < 10; digit += 1) {
    if (isValidEan13(body + digit)) return body + digit;
  }
  throw new Error('Clé de contrôle introuvable.');
}
export const isVoucherCode = (code: string) =>
  code.startsWith(VOUCHER_PREFIX) && isValidEan13(code);

export async function loadProgram(client: Client, companyId: string): Promise<LoyaltyProgram> {
  const row = await client.loyaltyProgram.findUnique({ where: { companyId } });
  if (!row) return DEFAULT_LOYALTY_PROGRAM;
  const { companyId: _companyId, updatedAt: _updatedAt, ...program } = row;
  return program;
}

export const toPointsEntry = (row: {
  points: number;
  createdAt: Date;
  expiresDay: string | null;
}): PointsEntry => ({
  points: row.points,
  day: tunisBusinessDate(row.createdAt),
  expiresDay: row.expiresDay,
});

export const voucherInclude = {
  uses: { select: { amount: true } },
  customer: { select: { id: true, name: true } },
} satisfies Prisma.VoucherInclude;
export type VoucherRecord = Prisma.VoucherGetPayload<{ include: typeof voucherInclude }>;

export function toVoucherView(voucher: VoucherRecord, day: string): VoucherView {
  const balance = toMillimes(voucher.amount) - sumMillimes(voucher.uses.map((use) => use.amount));
  return {
    id: voucher.id,
    code: voucher.code,
    kind: voucher.kind,
    state: voucher.cancelledAt
      ? 'cancelled'
      : balance <= 0
        ? 'spent'
        : voucher.expiresDay && voucher.expiresDay < day
          ? 'expired'
          : 'open',
    amount: voucher.amount,
    balance: fromMillimes(balance),
    expiresDay: voucher.expiresDay,
    customer: voucher.customer,
    note: voucher.note,
    createdByName: voucher.createdByName,
    createdAt: voucher.createdAt.toISOString(),
  };
}

export const subscriptionInclude = {
  visits: { where: { cancelledAt: null } },
  customer: { select: { id: true, name: true } },
} satisfies Prisma.SubscriptionInclude;
type SubscriptionRecord = Subscription & {
  visits: SubscriptionUse[];
  customer: { id: number; name: string } | null;
};

export function toSubscriptionView(row: SubscriptionRecord, day: string): SubscriptionView {
  const endDay = addDays(row.startDay, Math.max(1, row.durationDays * row.quantity) - 1);
  const uses = row.usesPerUnit === null ? null : row.usesPerUnit * row.quantity;
  const used = row.visits.length;
  return {
    id: row.id,
    name: row.name,
    customer: row.customer,
    state: row.cancelledAt
      ? 'cancelled'
      : endDay < day
        ? 'ended'
        : uses !== null && used >= uses
          ? 'used'
          : row.startDay > day
            ? 'upcoming'
            : 'active',
    startDay: row.startDay,
    endDay,
    uses,
    used,
    discountRate: row.discountRate,
  };
}
