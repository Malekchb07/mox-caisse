import type { ProductUnit } from './index';

/** Commandes à emporter ou à livrer, de la boutique en ligne ou saisies par l'équipe. */
export const ORDER_STATUS_LABELS = {
  new: 'À accepter',
  confirmed: 'À préparer',
  ready: 'Prête',
  shipped: 'En livraison',
  delivered: 'Remise au client',
  cancelled: 'Annulée',
} as const;
export type OrderStatus = keyof typeof ORDER_STATUS_LABELS;
export const ORDER_STATUSES = Object.keys(ORDER_STATUS_LABELS) as OrderStatus[];

export const ORDER_CHANNEL_LABELS = {
  online: 'Boutique en ligne',
  phone: 'Téléphone',
  social: 'Réseaux sociaux',
  counter: 'Au magasin',
  external: 'Outil relié',
} as const;
export type OrderChannel = keyof typeof ORDER_CHANNEL_LABELS;

export const ORDER_METHOD_LABELS = {
  pickup: 'Retrait au magasin',
  delivery: 'Livraison',
} as const;
export type OrderMethod = keyof typeof ORDER_METHOD_LABELS;

export const orderReference = (number: number) => `CMD-${String(number).padStart(6, '0')}`;
export const runReference = (number: number) => `TR-${String(number).padStart(6, '0')}`;

export interface StoreSettings {
  isActive: boolean;
  /** Fin de l'adresse publique : /boutique/<slug>. */
  slug: string | null;
  /** Établissement qui prépare les commandes de la boutique. */
  branchId: string | null;
  intro: string;
  /** Garantie, paiement, délai, rétractation et retours, lus avant de commander. */
  terms: string;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  minimumOrder: number;
  deliveryTaxRate: number;
}
export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  isActive: false,
  slug: null,
  branchId: null,
  intro: '',
  terms: '',
  pickupEnabled: true,
  deliveryEnabled: true,
  minimumOrder: 0,
  deliveryTaxRate: 19,
};

export interface DeliveryZone {
  id: string;
  name: string;
  fee: number;
  /** Livraison offerte à partir de ce montant d'articles. */
  freeFrom: number | null;
  delay: string;
  isActive: boolean;
}
export const zoneFee = (zone: Pick<DeliveryZone, 'fee' | 'freeFrom'>, itemsTotal: number) =>
  zone.freeFrom !== null && itemsTotal >= zone.freeFrom ? 0 : zone.fee;

export interface Driver {
  id: string;
  name: string;
  phone: string | null;
  isActive: boolean;
}
export interface Vehicle {
  id: string;
  name: string;
  registration: string;
  isActive: boolean;
}

export interface OrderLine {
  id: string;
  productId: number | null;
  productName: string;
  unit: ProductUnit;
  unitPrice: number;
  quantity: number;
  /** Quantité trouvée à la préparation (null : pas encore préparée). */
  preparedQuantity: number | null;
  lineTotal: number;
}
export interface OrderEvent {
  label: string;
  at: string;
  byName: string | null;
}
export interface OrderView {
  id: string;
  reference: string;
  /** Numéro de la commande dans l'outil relié qui l'a envoyée. */
  externalId: string | null;
  status: OrderStatus;
  channel: OrderChannel;
  method: OrderMethod;
  customer: { id: number | null; name: string; phone: string; email: string | null };
  address: string | null;
  zone: string | null;
  delay: string | null;
  note: string | null;
  items: OrderLine[];
  itemsTotal: number;
  deliveryFee: number;
  total: number;
  /** Vente encaissée : avant ou pendant la livraison, ou au retrait. */
  saleId: string | null;
  paidLabel: string | null;
  run: { id: string; reference: string } | null;
  cancelReason: string | null;
  /** Fin de l'adresse de suivi, connue du seul client. */
  tracking: { slug: string; token: string } | null;
  createdAt: string;
  events: OrderEvent[];
}

export type StopOutcome = 'pending' | 'delivered' | 'failed';
export interface DeliveryRunView {
  id: string;
  reference: string;
  driver: { name: string; phone: string | null };
  vehicle: string | null;
  departedAt: string;
  closedAt: string | null;
  createdByName: string;
  stops: Array<{
    id: string;
    outcome: StopOutcome;
    reason: string | null;
    collected: number;
    paymentLabel: string | null;
    order: OrderView;
  }>;
}

export interface CatalogRow {
  id: number;
  name: string;
  category: string | null;
  price: number;
  unit: ProductUnit;
  imageUrl: string | null;
  isOnline: boolean;
  onlineDescription: string | null;
}

export interface ShopView {
  name: string;
  taxId: string | null;
  address: string | null;
  phone: string | null;
  intro: string;
  terms: string;
  pickupAddress: string | null;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  minimumOrder: number;
  zones: DeliveryZone[];
  products: Array<{
    id: number;
    name: string;
    description: string | null;
    category: string | null;
    unit: ProductUnit;
    price: number;
    listPrice: number | null;
    /** Dernier instant du prix promotionnel. */
    priceUntil: string | null;
    imageUrl: string | null;
    inStock: boolean;
  }>;
}

/** Suivi public : ni pièce interne, ni nom d'employé. */
export type ShopOrderView = Pick<
  OrderView,
  | 'reference' | 'status' | 'method' | 'address' | 'zone' | 'delay' | 'items' | 'itemsTotal'
  | 'deliveryFee' | 'total' | 'cancelReason' | 'createdAt'
> & {
  customerName: string;
  paid: boolean;
  canCancel: boolean;
  terms: string;
  seller: { name: string; taxId: string | null; address: string | null; phone: string | null };
};

/** Huit chiffres d'un numéro tunisien, avec ou sans indicatif ; null s'il n'en est pas un. */
export function tunisianPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '').replace(/^(00)?216(?=\d{8}$)/, '');
  return /^[2-9]\d{7}$/.test(digits) ? digits : null;
}
