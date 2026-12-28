import type { ProductUnit } from './index';
import type { PosLoyalty } from './loyalty';

/** Nature d'un mode de paiement ; seules les espèces passent par le tiroir et rendent la monnaie. */
export const PAYMENT_KINDS = ['cash', 'card', 'mobile', 'voucher', 'cheque', 'other', 'account', 'store_credit'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

export const PAYMENT_KIND_LABELS: Record<PaymentKind | 'mixed', string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  mobile: 'Paiement mobile',
  voucher: 'Ticket restaurant',
  cheque: 'Chèque',
  other: 'Autre',
  account: 'Crédit client',
  store_credit: 'Bon d’achat',
  mixed: 'Plusieurs modes',
};

export interface PaymentMode {
  id: string;
  /** Identifiant stable envoyé par la caisse (« cash », « card »…). */
  code: string;
  name: string;
  kind: PaymentKind;
  isActive: boolean;
  position: number;
}

/** Modes présents dans chaque entreprise ; ils servent aussi avant la première connexion. */
export const DEFAULT_PAYMENT_MODES: ReadonlyArray<Pick<PaymentMode, 'code' | 'name' | 'kind'>> = (
  ['cash', 'card', 'mobile', 'voucher', 'cheque'] as const
).map((kind) => ({ code: kind, kind, name: PAYMENT_KIND_LABELS[kind] }));

/** Part d'une vente ou d'un remboursement réglée par un mode de paiement. */
export interface PaymentPart {
  code: string;
  label: string;
  kind: PaymentKind;
  amount: number;
  reference?: string;
}

export interface ProductPromotion {
  id: string;
  name: string;
  /** Prix de vente TTC pendant la promotion. */
  price: number;
  startsAt: string;
  endsAt: string;
}

/** Promotion la plus avantageuse à une date, ou null si aucune ne baisse le prix. */
export function activePromotion(
  product: { price: number; promotions?: ProductPromotion[] },
  at: Date = new Date(),
): ProductPromotion | null {
  let best: ProductPromotion | null = null;
  for (const promotion of product.promotions ?? []) {
    if (at < new Date(promotion.startsAt) || at > new Date(promotion.endsAt)) continue;
    if (promotion.price < (best?.price ?? product.price)) best = promotion;
  }
  return best;
}

export type ScaleBarcodeContent = 'weight' | 'price';

/** Étiquette de balance EAN-13 : préfixe (2), code article, poids ou prix, clé de contrôle. */
export interface ScaleBarcodeFormat {
  prefix: string;
  /** Nombre de chiffres du code article ; le reste jusqu'à la clé est la valeur. */
  codeLength: number;
  content: ScaleBarcodeContent;
}

export interface ScaleBarcode {
  prefix: string;
  code: string;
  content: ScaleBarcodeContent;
  /** Kilogrammes ou dinars, selon le contenu. */
  value: number;
}

export function isValidEan13(barcode: string): boolean {
  if (!/^\d{13}$/.test(barcode)) return false;
  const digits = [...barcode].map(Number);
  const sum = digits
    .slice(0, 12)
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10 === digits[12];
}

export function decodeScaleBarcode(
  barcode: string,
  formats: ScaleBarcodeFormat[],
): ScaleBarcode | null {
  if (!isValidEan13(barcode)) return null;
  const format = formats.find((candidate) => barcode.startsWith(candidate.prefix));
  if (!format) return null;
  const valueStart = 2 + format.codeLength;
  return {
    prefix: format.prefix,
    code: barcode.slice(2, valueStart),
    content: format.content,
    value: Number(barcode.slice(valueStart, 12)) / 1000,
  };
}

/** Article désigné par une étiquette de balance : code seul, avec préfixe, ou sans zéros de tête. */
export function findScaleProduct<T extends { barcode: string }>(
  products: T[],
  scanned: ScaleBarcode,
): T | undefined {
  const bare = scanned.code.replace(/^0+/, '');
  return (
    products.find((product) => product.barcode === scanned.code) ??
    products.find((product) => product.barcode === `${scanned.prefix}${scanned.code}`) ??
    (bare ? products.find((product) => product.barcode.replace(/^0+/, '') === bare) : undefined)
  );
}

/** Quantité à vendre pour une étiquette, arrondie au millième. */
export function scaleQuantity(scanned: ScaleBarcode, unitPrice: number): number {
  const quantity =
    scanned.content === 'weight' ? scanned.value : unitPrice > 0 ? scanned.value / unitPrice : 0;
  return Math.round(quantity * 1000) / 1000;
}

export interface QuickKey {
  productId: number;
  label: string | null;
  color: string | null;
}

/** Réglages dont la caisse a besoin, conservés pour le hors ligne. */
export interface PosConfig {
  paymentModes: PaymentMode[];
  quickKeys: QuickKey[];
  scaleFormats: ScaleBarcodeFormat[];
  loyalty: PosLoyalty;
}

export interface SaleReturnEvent {
  id: string;
  amount: number;
  reason: string;
  createdAt: string;
  payments: PaymentPart[];
  items: Array<{
    saleItemId: string;
    productName: string;
    unit: ProductUnit;
    quantity: number;
    amount: number;
    restocked: boolean;
  }>;
}

/** Billets et pièces en dinars tunisiens, pour le comptage du tiroir. */
export const TND_DENOMINATIONS = [
  50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005,
] as const;
export interface CashCountLine {
  value: number;
  count: number;
}
export const cashCountTotal = (lines: CashCountLine[]): number =>
  lines.reduce((sum, line) => sum + Math.round(line.value * 1000) * line.count, 0) / 1000;

export type SafeMovementType =
  | 'drawer_deposit'
  | 'drawer_supply'
  | 'contribution'
  | 'bank_deposit'
  | 'withdrawal'
  | 'supplier_payment'
  | 'expense'
  | 'customer_payment';
export const SAFE_MOVEMENT_LABELS: Record<SafeMovementType, string> = {
  drawer_deposit: 'Versement d’une caisse',
  drawer_supply: 'Approvisionnement d’une caisse',
  contribution: 'Apport',
  bank_deposit: 'Remise en banque',
  withdrawal: 'Sortie',
  supplier_payment: 'Règlement fournisseur',
  expense: 'Dépense',
  customer_payment: 'Règlement client',
};

/**
 * Montants cumulés (en millimes) d'une ligne pour `quantity` unités retournées depuis
 * la vente. La caisse et le serveur utilisent la même règle : l'aperçu est exact.
 */
export function returnedLineMillimes(
  line: { unitPrice: number; quantity: number; netTotal: number },
  quantity: number,
): { gross: number; net: number } {
  const unitPrice = Math.round(line.unitPrice * 1000);
  const total = (value: number) => Math.round((unitPrice * Math.round(value * 1000)) / 1000);
  const full = total(line.quantity);
  const netTotal = Math.round(line.netTotal * 1000);
  if (quantity >= line.quantity) return { gross: full, net: netTotal };
  const gross = total(quantity);
  const discount = full > 0 ? Math.floor(((full - netTotal) * gross) / full) : 0;
  return { gross, net: gross - discount };
}

/** Montant rendu pour un retour supplémentaire de `quantity` sur une ligne de vente. */
export function returnAmount(
  item: {
    unitPrice: number;
    quantity: number;
    lineTotal: number;
    netTotal?: number;
    returnedQuantity?: number;
  },
  quantity: number,
): number {
  const line = { ...item, netTotal: item.netTotal ?? item.lineTotal };
  const before = item.returnedQuantity ?? 0;
  const after = Math.round((before + quantity) * 1000) / 1000;
  return (returnedLineMillimes(line, after).net - returnedLineMillimes(line, before).net) / 1000;
}
