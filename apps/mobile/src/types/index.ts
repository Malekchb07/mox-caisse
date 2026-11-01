export type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
  category?: string | null;
  stock?: number | null;
  imageUrl?: string | null;
};

export type CartItem = Product & { qty: number };

export type PaymentMethod = 'Cash' | 'Carte' | 'Mobile';

export type SaleItem = {
  productId: number;
  name: string;
  price: number;
  qty: number;
};

export type SaleRecord = {
  id: number;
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
  status?: 'completed' | 'refunded';
  synced?: boolean;
};

export type Client = {
  id: number;
  name: string;
  phone?: string;
  email?: string;
  totalSpent: number;
};

export type DiningTableStatus = 'free' | 'occupied';

export type DiningTable = {
  id: number;
  label: string;
  seats: number;
  status: DiningTableStatus;
};

export type KitchenTicketStatus = 'sent' | 'preparing' | 'ready';

export type KitchenTicket = {
  id: number;
  tableLabel: string;
  items: SaleItem[];
  status: KitchenTicketStatus;
  createdAt: string;
};
