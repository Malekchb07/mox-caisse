import { BadRequestException, ConflictException } from '@nestjs/common';

import { PaymentPart, VOUCHER_PREFIX } from '@caisse/types';

import { fromMillimes, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { sumMillimes, Tx } from '../procurement/procurement.common';
import { addDays, money } from '../selling/selling.common';
import {
  addMonths,
  loadProgram,
  randomCode,
  subscriptionInclude,
  toSubscriptionView,
  toVoucherView,
  voucherInclude,
} from './loyalty.common';

type SaleFacts = {
  id: string;
  companyId: string;
  customerId: number | null;
  amount: number;
  createdAt: Date;
  items: Array<{ id: string; productId: number | null; productName: string; quantity: number }>;
};

const creditMillimes = (parts: PaymentPart[]) =>
  sumMillimes(parts.filter((part) => part.kind === 'store_credit').map((part) => part.amount));
const pointsFor = (millimes: number, amountPerPoint: number) =>
  Math.max(0, Math.floor(millimes / toMillimes(amountPerPoint)));

/**
 * Suites d'une vente : le bon est débité, les points et les abonnements naissent.
 * Une vente reçue longtemps après (`late`) a déjà eu lieu : elle est enregistrée même si le
 * bon a servi ailleurs entre-temps. Renvoie alors la raison, à inscrire au journal d'audit.
 */
export async function recordLoyaltySale(
  tx: Tx,
  sale: SaleFacts,
  parts: PaymentPart[],
  options: { userId: string; late: boolean },
): Promise<string | null> {
  const day = tunisBusinessDate(sale.createdAt);
  const anomaly = await spendVoucher(tx, sale, parts, day, options.late);

  if (sale.customerId !== null) {
    const program = await loadProgram(tx, sale.companyId);
    // Ce qui est payé avec un bon ne rapporte pas de nouveaux points.
    const points = program.isActive
      ? pointsFor(toMillimes(sale.amount) - creditMillimes(parts), program.amountPerPoint)
      : 0;
    if (points > 0) {
      await tx.loyaltyEntry.create({
        data: {
          companyId: sale.companyId,
          customerId: sale.customerId,
          kind: 'earn',
          points,
          saleId: sale.id,
          amountPerPoint: program.amountPerPoint,
          expiresDay: program.pointsMonths ? addMonths(day, program.pointsMonths) : null,
          createdById: options.userId,
          createdAt: sale.createdAt,
        },
      });
    }
  }
  await openSubscriptions(tx, sale, day);
  return anomaly;
}

async function spendVoucher(
  tx: Tx,
  sale: SaleFacts,
  parts: PaymentPart[],
  day: string,
  late: boolean,
): Promise<string | null> {
  const credits = parts.filter((part) => part.kind === 'store_credit');
  if (credits.length === 0) return null;
  if (credits.length > 1) throw new BadRequestException('Un seul bon par ticket.');
  const [{ amount, reference: code }] = credits as [PaymentPart];
  if (!code) throw new BadRequestException('Saisissez ou scannez le code du bon.');
  // Deux caisses ne dépensent pas le même bon en même temps.
  await tx.$queryRaw`SELECT "id" FROM "Voucher" WHERE "companyId" = ${sale.companyId} AND "code" = ${code} FOR UPDATE`;
  const row = await tx.voucher.findUnique({
    where: { companyId_code: { companyId: sale.companyId, code } },
    include: voucherInclude,
  });
  if (!row) throw new BadRequestException(`Aucun bon ne porte le code ${code}.`);
  const voucher = toVoucherView(row, day);
  const problem =
    voucher.state === 'cancelled'
      ? 'Ce bon a été annulé.'
      : voucher.state === 'spent'
        ? 'Ce bon est déjà entièrement utilisé.'
        : voucher.state === 'expired'
          ? `Ce bon a expiré le ${voucher.expiresDay!.split('-').reverse().join('/')}.`
          : toMillimes(amount) > toMillimes(voucher.balance)
            ? `Il ne reste que ${money(toMillimes(voucher.balance))} sur ce bon.`
            : null;
  if (problem && !late) throw new ConflictException(problem);
  await tx.voucherUse.create({ data: { voucherId: row.id, saleId: sale.id, amount } });
  return problem && `Bon ${code} : ${problem}`;
}

/** Chaque article d'abonnement ouvre une période ; un renouvellement suit la précédente. */
async function openSubscriptions(tx: Tx, sale: SaleFacts, day: string): Promise<void> {
  const plans = await tx.subscriptionPlan.findMany({
    where: {
      companyId: sale.companyId,
      isActive: true,
      productId: { in: sale.items.flatMap((item) => item.productId ?? []) },
    },
  });
  for (const item of sale.items) {
    const plan = plans.find((candidate) => candidate.productId === item.productId);
    if (!plan) continue;
    const previous =
      sale.customerId === null
        ? []
        : (
            await tx.subscription.findMany({
              where: { planId: plan.id, customerId: sale.customerId, cancelledAt: null },
              include: subscriptionInclude,
            })
          )
            .map((row) => toSubscriptionView(row, day))
            .filter((view) => view.state === 'active' || view.state === 'upcoming')
            .map((view) => addDays(view.endDay, 1));
    await tx.subscription.create({
      data: {
        companyId: sale.companyId,
        planId: plan.id,
        customerId: sale.customerId,
        saleItemId: item.id,
        name: item.productName,
        quantity: Math.max(1, Math.round(item.quantity)),
        durationDays: plan.durationDays,
        usesPerUnit: plan.uses,
        discountRate: plan.discountRate,
        startDay: [day, ...previous].sort().at(-1)!,
      },
    });
  }
}

/** Ce qui fut payé avec un bon se rend en crédit magasin, jamais en argent. */
export function assertCreditRefund(
  sale: { amount: number; payments: PaymentPart[]; refunds: Array<{ payments: unknown }> },
  parts: PaymentPart[],
): void {
  const credit = creditMillimes(sale.payments);
  if (credit === 0) return;
  const before = sale.refunds.flatMap((refund) => refund.payments as PaymentPart[]);
  const all = [...before, ...parts];
  const cash = sumMillimes(all.map((part) => part.amount)) - creditMillimes(all);
  const most = toMillimes(sale.amount) - credit;
  if (cash > most) {
    throw new BadRequestException(
      `Ce ticket a été payé avec un bon de ${money(credit)} : cette part se rend en bon d’achat.`,
    );
  }
}

/** Crée le crédit magasin d'un retour et note son code, qui sera imprimé sur le ticket. */
export async function issueStoreCredit(
  tx: Tx,
  refund: { id: string; companyId: string; customerId: number | null; userId: string },
  parts: PaymentPart[],
): Promise<PaymentPart[]> {
  const amount = creditMillimes(parts);
  if (amount === 0) return parts;
  const program = await loadProgram(tx, refund.companyId);
  const code = randomCode(VOUCHER_PREFIX);
  await tx.voucher.create({
    data: {
      companyId: refund.companyId,
      code,
      kind: 'credit',
      customerId: refund.customerId,
      amount: fromMillimes(amount),
      expiresDay: program.storeCreditDays
        ? addDays(tunisBusinessDate(new Date()), program.storeCreditDays)
        : null,
      refundId: refund.id,
      createdById: refund.userId,
      createdByName: await userDisplayName(tx, refund.userId),
    },
  });
  return parts.map((part) => (part.kind === 'store_credit' ? { ...part, reference: code } : part));
}

/** Suites d'un retour : points repris au barème de la vente, abonnement rendu raccourci ou annulé. */
export async function recordLoyaltyReturn(
  tx: Tx,
  sale: SaleFacts & { payments: PaymentPart[] },
  refundId: string,
  userId: string,
): Promise<void> {
  const [entries, refunds] = await Promise.all([
    tx.loyaltyEntry.findMany({ where: { companyId: sale.companyId, saleId: sale.id } }),
    tx.refund.findMany({ where: { saleId: sale.id }, include: { items: true } }),
  ]);
  const earned = entries.find((entry) => entry.kind === 'earn');
  if (earned?.amountPerPoint) {
    const givenBack = creditMillimes(
      refunds.flatMap((refund) => refund.payments as unknown as PaymentPart[]),
    );
    const kept =
      toMillimes(sale.amount) -
      sumMillimes(refunds.map((refund) => refund.amount)) -
      Math.max(0, creditMillimes(sale.payments) - givenBack);
    const current = entries.reduce((total, entry) => total + entry.points, 0);
    const change = Math.min(0, pointsFor(kept, earned.amountPerPoint) - current);
    if (change < 0) {
      await tx.loyaltyEntry.create({
        data: {
          companyId: sale.companyId,
          customerId: earned.customerId,
          kind: 'return',
          points: change,
          saleId: sale.id,
          refundId,
          createdById: userId,
        },
      });
    }
  }
  const subscriptions = await tx.subscription.findMany({
    where: { saleItemId: { in: sale.items.map((item) => item.id) }, cancelledAt: null },
  });
  for (const subscription of subscriptions) {
    const sold = sale.items.find((item) => item.id === subscription.saleItemId)!.quantity;
    const back = refunds
      .flatMap((refund) => refund.items)
      .filter((item) => item.saleItemId === subscription.saleItemId)
      .reduce((total, item) => total + item.quantity, 0);
    const quantity = Math.round(sold - back);
    await tx.subscription.update({
      where: { id: subscription.id },
      data: quantity > 0 ? { quantity } : { cancelledAt: new Date() },
    });
  }
}
