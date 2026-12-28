/** Réglages de fidélité d'une entreprise. */
export interface LoyaltyProgram {
  isActive: boolean;
  /** Montant d'achat, en dinars, qui donne un point. */
  amountPerPoint: number;
  /** Points échangés contre un bon, et valeur de ce bon. */
  pointsPerVoucher: number;
  voucherValue: number;
  /** Validité d'un bon obtenu avec des points (null : sans fin). */
  voucherDays: number | null;
  /** Validité des points à partir de l'achat (null : sans fin). */
  pointsMonths: number | null;
  /** Validité d'un crédit magasin rendu lors d'un retour (null : sans fin). */
  storeCreditDays: number | null;
}

export const DEFAULT_LOYALTY_PROGRAM: LoyaltyProgram = {
  isActive: false,
  amountPerPoint: 1,
  pointsPerVoucher: 100,
  voucherValue: 5,
  voucherDays: 180,
  pointsMonths: 12,
  storeCreditDays: null,
};

export const VOUCHER_KINDS = ['reward', 'gift', 'credit'] as const;
export type VoucherKind = (typeof VOUCHER_KINDS)[number];
export const VOUCHER_KIND_LABELS: Record<VoucherKind, string> = {
  reward: 'Bon de fidélité',
  gift: 'Bon offert',
  credit: 'Crédit magasin',
};

export type VoucherState = 'open' | 'spent' | 'expired' | 'cancelled';
export const VOUCHER_STATE_LABELS: Record<VoucherState, string> = {
  open: 'Utilisable',
  spent: 'Épuisé',
  expired: 'Expiré',
  cancelled: 'Annulé',
};

export interface VoucherView {
  id: string;
  code: string;
  kind: VoucherKind;
  state: VoucherState;
  amount: number;
  /** Ce qui reste à dépenser. */
  balance: number;
  expiresDay: string | null;
  customer: { id: number; name: string } | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
}

export interface SubscriptionPlanView {
  id: string;
  productId: number;
  productName: string;
  price: number;
  durationDays: number;
  /** Nombre de passages compris (null : illimité). */
  uses: number | null;
  /** Remise proposée à la caisse pendant l'abonnement, en pour cent. */
  discountRate: number | null;
  isActive: boolean;
}

export type SubscriptionState = 'upcoming' | 'active' | 'used' | 'ended' | 'cancelled';
export const SUBSCRIPTION_STATE_LABELS: Record<SubscriptionState, string> = {
  upcoming: 'À venir',
  active: 'En cours',
  used: 'Passages épuisés',
  ended: 'Terminé',
  cancelled: 'Annulé',
};

export interface SubscriptionView {
  id: string;
  name: string;
  /** null : vendu sans client, à attribuer. */
  customer: { id: number; name: string } | null;
  state: SubscriptionState;
  startDay: string;
  endDay: string;
  uses: number | null;
  used: number;
  discountRate: number | null;
}

export type LoyaltyEntryKind = 'earn' | 'return' | 'convert' | 'adjust';
export const LOYALTY_ENTRY_LABELS: Record<LoyaltyEntryKind, string> = {
  earn: 'Achat',
  return: 'Retour',
  convert: 'Échange contre un bon',
  adjust: 'Correction',
};
export interface LoyaltyEntryView {
  id: string;
  kind: LoyaltyEntryKind;
  points: number;
  note: string | null;
  createdAt: string;
  expiresDay: string | null;
}

/** Tout ce que la caisse montre pour un client. */
export interface CustomerLoyalty {
  program: LoyaltyProgram;
  customer: { id: number; name: string };
  points: number;
  /** Points les plus proches de leur fin. */
  nextExpiry: { day: string; points: number } | null;
  cards: string[];
  vouchers: VoucherView[];
  subscriptions: SubscriptionView[];
}
export interface CustomerLoyaltyDetail extends CustomerLoyalty {
  entries: LoyaltyEntryView[];
}

export interface LoyaltyMember {
  customer: { id: number; name: string; phone: string | null };
  cards: string[];
  points: number;
  /** Total à dépenser sur les bons au nom du client. */
  vouchers: number;
}

export interface LoyaltyNotice {
  /** Une même occasion ne se présente qu'une fois. */
  key: string;
  customer: { id: number; name: string; phone: string | null };
  day: string | null;
  message: string;
}

/** Réglages de fidélité dont la caisse a besoin, gardés hors ligne. */
export interface PosLoyalty {
  isActive: boolean;
  /** Articles qui ouvrent un abonnement : un client est nécessaire. */
  subscriptionProductIds: number[];
}

/** Préfixe des bons ; 98 pour les cartes : ni l'un ni l'autre ne sert aux articles ou aux balances. */
export const VOUCHER_PREFIX = '99';
export const CARD_PREFIX = '98';

export type PointsEntry = { points: number; day: string; expiresDay: string | null };

/**
 * Points utilisables un jour donné. Une dépense prend d'abord les points qui expirent
 * le plus tôt ; une reprise sur des points déjà dépensés reste due sur les suivants.
 * `entries` est dans l'ordre des opérations.
 */
export function pointsState(
  entries: PointsEntry[],
  day: string,
): { points: number; nextExpiry: { day: string; points: number } | null } {
  let lots: Array<{ points: number; expiresDay: string | null }> = [];
  let debt = 0;
  for (const entry of entries) {
    if (entry.points > 0) {
      const repaid = Math.min(debt, entry.points);
      debt -= repaid;
      lots.push({ points: entry.points - repaid, expiresDay: entry.expiresDay });
      continue;
    }
    let left = -entry.points;
    const usable = lots
      .filter((lot) => lot.expiresDay === null || lot.expiresDay >= entry.day)
      .sort((a, b) => (a.expiresDay ?? '9999').localeCompare(b.expiresDay ?? '9999'));
    for (const lot of usable) {
      const taken = Math.min(left, lot.points);
      lot.points -= taken;
      left -= taken;
    }
    debt += left;
  }
  lots = lots.filter(
    (lot) => lot.points > 0 && (lot.expiresDay === null || lot.expiresDay >= day),
  );
  const nextDay = lots.reduce<string | null>(
    (first, lot) => (lot.expiresDay && (!first || lot.expiresDay < first) ? lot.expiresDay : first),
    null,
  );
  const sum = (rows: typeof lots) => rows.reduce((total, lot) => total + lot.points, 0);
  return {
    points: sum(lots) - debt,
    nextExpiry: nextDay
      ? { day: nextDay, points: sum(lots.filter((lot) => lot.expiresDay === nextDay)) }
      : null,
  };
}
