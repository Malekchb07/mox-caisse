import type { DiningTableEvent, KitchenTicketEvent } from '@caisse/types';

export type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
  category?: string | null;
  stock?: number | null;
  lowStockThreshold?: number;
  imageUrl?: string | null;
};

export type CartItem = Product & { qty: number };

export type PaymentMethod = 'Cash' | 'Carte' | 'Mobile';

export type SaleItem = {
  productId: number | null;
  name: string;
  price: number;
  qty: number;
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
