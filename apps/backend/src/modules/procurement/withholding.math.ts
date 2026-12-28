import type { WithholdingLine } from '@caisse/types';

import { toMillimes } from '../fiscal/fiscal.math';

type Item = { vatRate: number | null; lineTotal: number; fodecAmount: number; vatAmount: number };
export type VatGroup = { rate: number; baseMillimes: number; vatMillimes: number };
type Amounts = Pick<
  WithholdingLine,
  'vatRate' | 'htMillimes' | 'vatMillimes' | 'ttcMillimes' | 'withheldMillimes'
>;

/** Bases et TVA d'une facture par taux, telles qu'elles y figurent. */
export function vatGroups(items: Item[]): VatGroup[] {
  const groups = new Map<number, VatGroup>();
  for (const item of items) {
    const rate = item.vatRate ?? 0;
    const group = groups.get(rate) ?? { rate, baseMillimes: 0, vatMillimes: 0 };
    group.baseMillimes += toMillimes(item.lineTotal) + toMillimes(item.fodecAmount);
    group.vatMillimes += toMillimes(item.vatAmount);
    groups.set(rate, group);
  }
  return [...groups.values()].sort((left, right) => left.rate - right.rate);
}

/**
 * Part d'une facture couverte par un règlement, qui éteint sa dette de `before` à `after`
 * millimes. L'arrondi se fait sur le cumul : plusieurs acomptes redonnent exactement la
 * facture. Le timbre et l'arrondi du fournisseur ne sont pas soumis à la retenue.
 */
export function withholdingOnInvoice(
  groups: VatGroup[],
  totalMillimes: number,
  before: number,
  after: number,
  rate: number,
): Amounts[] {
  const part = (amount: number) =>
    Math.round((amount * after) / totalMillimes) - Math.round((amount * before) / totalMillimes);
  return groups
    .map((group) => {
      const ttcMillimes = part(group.baseMillimes + group.vatMillimes);
      const htMillimes = part(group.baseMillimes);
      return amounts(group.rate, htMillimes, ttcMillimes, rate);
    })
    .filter((line) => line.ttcMillimes > 0);
}

/** Avance versée sans facture : la TVA est déduite du taux indiqué. */
export function withholdingOnAdvance(ttcMillimes: number, vatRate: number, rate: number): Amounts {
  return amounts(vatRate, Math.round((ttcMillimes * 100) / (100 + vatRate)), ttcMillimes, rate);
}

function amounts(vatRate: number, htMillimes: number, ttcMillimes: number, rate: number): Amounts {
  return {
    vatRate,
    htMillimes,
    vatMillimes: ttcMillimes - htMillimes,
    ttcMillimes,
    // Taux en centièmes de pour cent : 1,15 % reste un entier.
    withheldMillimes: Math.round((ttcMillimes * Math.round(rate * 100)) / 10_000),
  };
}
