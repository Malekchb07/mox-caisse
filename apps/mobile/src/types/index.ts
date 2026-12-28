import type {
  DiningTableEvent,
  FiscalTicketRef,
  KitchenTicketEvent,
  PaymentPart,
  ProductPromotion,
  SaleReturnEvent,
} from '@caisse/types';

export type ProductUnit = 'piece' | 'kg' | 'litre' | 'metre';

export type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
  category?: string | null;
  stock?: number | null;
  lowStockThreshold?: number;
  /** Taux de TVA (%) ; le prix est TTC. */
  taxRate?: number;
  /** Absent des catalogues enregistrés avant la vente au poids : à la pièce. */
  unit?: ProductUnit;
  imageUrl?: string | null;
  /** Promotions en cours ou à venir ; la meilleure s'applique à l'heure de la vente. */
  promotions?: ProductPromotion[];
};

export type CartItem = Product & { qty: number };

/** Ancien format des ventes gardées sur l'appareil ; remplacé par `payments`. */
export type PaymentMethod = 'Cash' | 'Carte' | 'Mobile';

export type SaleItem = {
  /** Ligne de vente du serveur, nécessaire à un retour. */
  saleItemId?: string;
  netTotal?: number;
  returnedQuantity?: number;
  listPrice?: number;
  promotionName?: string;
  productId: number | null;
  name: string;
  price: number;
  qty: number;
  unit?: ProductUnit;
  /** Taux de TVA au moment de la vente (instantané). */
  taxRate?: number;
};

export type SaleRecord = {
  id: string;
  customer: string;
  clientId?: number;
  items: SaleItem[];
  subtotal?: number;
  discount?: number;
  total: number;
  paymentMethod?: PaymentMethod;
  payments?: PaymentPart[];
  amountReceived?: number;
  change?: number;
  date: string; // ISO string
  time: string; // display string, e.g. "09:15"
  status?: 'pending' | 'completed' | 'refunded' | 'cancelled';
  refund?: {
    amount: number;
    reason: string;
    userId: string;
    createdAt: string;
  };
  /** Détail de chaque retour ; la vente reste « terminée » tant qu'il reste des articles. */
  refunds?: SaleReturnEvent[];
  refundedAmount?: number;
  synced?: boolean;
  syncState?: 'pending' | 'synced' | 'conflict';
  syncError?: string;
  priceConflict?: boolean;
  /** Tickets fiscaux numérotés émis par le serveur (vente puis remboursement). */
  fiscalTickets?: FiscalTicketRef[];
  /** Caisse de l'établissement sur laquelle la vente a été encaissée. */
  registerId?: string;
};

export type Client = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  totalSpent: number;
  purchaseCount: number;
  /** Ce que le client doit déjà, et la dette acceptée au plus (null : pas de plafond). */
  balance?: number;
  creditLimit?: number | null;
  /** Numéros de ses cartes de fidélité. */
  cards?: string[];
};

export type DiningTable = DiningTableEvent;
export type KitchenTicket = KitchenTicketEvent;
export type KitchenTicketStatus = KitchenTicket['status'];
