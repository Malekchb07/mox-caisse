import type { DiningTableEvent, FiscalTicketRef, KitchenTicketEvent } from '@caisse/types';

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
};

export type CartItem = Product & { qty: number };

export type PaymentMethod = 'Cash' | 'Carte' | 'Mobile';

export type SaleItem = {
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
  paymentMethod: PaymentMethod;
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
};

export type DiningTable = DiningTableEvent;
export type KitchenTicket = KitchenTicketEvent;
export type KitchenTicketStatus = KitchenTicket['status'];
