import type { PaymentKind, PaymentPart, SaleReturnEvent } from './pos';

export type TenantId = string;
export type UserId = string;
export type BranchId = string;
export type CompanyId = string;

export type SyncQueueItemType = 'sale' | 'payment';
export type SyncOutboxStatus = 'pending' | 'sent' | 'failed';

export interface SyncQueueItem {
  id: string;
  type: SyncQueueItemType;
  payload: string;
}

export interface SyncOutboxItem {
  id: string;
  entityType: SyncQueueItemType;
  entityId: string;
  payload: string;
  status: SyncOutboxStatus;
  createdAt: string;
}

export interface SaleEvent {
  id: string;
  companyId: CompanyId;
  branchId: BranchId;
  customerName: string;
  customerId?: number;
  priceOverrideApprovedById?: UserId;
  subtotal: number;
  discount: number;
  amount: number;
  currency: string;
  /** Nature du paiement, ou « mixed » quand la vente est réglée en plusieurs modes. */
  paymentMethod: PaymentKind | 'mixed';
  payments?: PaymentPart[];
  amountReceived?: number;
  change?: number;
  status: 'pending' | 'completed' | 'cancelled';
  /** Présent quand toute la vente a été retournée ; `refunds` détaille chaque retour. */
  refund?: SaleRefundEvent;
  refunds?: SaleReturnEvent[];
  refundedAmount?: number;
  createdAt: string;
  items: SaleItemEvent[];
  /** Tickets fiscaux originaux liés à la vente (vente puis remboursement éventuel). */
  fiscalTickets?: FiscalTicketRef[];
}

export type FiscalOperationType = 'sale' | 'refund' | 'training';
export type FiscalTicketType = 'normal' | 'copy' | 'proforma';
export type FiscalTransmissionStatus = 'not_configured' | 'pending' | 'transmitted' | 'failed' | 'rejected';

export interface FiscalTicketRef {
  recordId: string;
  ticketNumber: string;
  operationType: FiscalOperationType;
  ticketType: FiscalTicketType;
  hash: string;
  qrPayload: string;
  transmissionStatus: FiscalTransmissionStatus;
  createdAt: string;
}

/** Ticket fiscal complet prêt à afficher ou imprimer. */
export interface FiscalTicket extends FiscalTicketRef {
  sequence: number;
  lines: string[];
  qrDataUrl: string;
  payload: Record<string, unknown>;
}

/** Taux de TVA applicables en Tunisie (pourcentage). */
export const TUNISIAN_VAT_RATES = [0, 7, 13, 19] as const;
export type TunisianVatRate = (typeof TUNISIAN_VAT_RATES)[number];

export interface SaleRefundEvent {
  id: string;
  saleId: string;
  companyId: CompanyId;
  branchId: BranchId;
  amount: number;
  reason: string;
  userId: UserId;
  createdAt: string;
}

export interface SalePageEvent {
  items: SaleEvent[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    completedAmount: number;
    completedCount: number;
    pendingCount: number;
  };
}

/** Unité de vente ; seule la pièce impose une quantité entière. */
export type ProductUnit = 'piece' | 'kg' | 'litre' | 'metre';

export interface SaleItemEvent {
  id?: string;
  productId: number | null;
  productName: string;
  unitPrice: number;
  quantity: number;
  unit?: ProductUnit;
  lineTotal: number;
  /** Total après répartition de la remise : base d'un retour. */
  netTotal?: number;
  returnedQuantity?: number;
  /** Prix du catalogue quand la ligne a été vendue en promotion. */
  listPrice?: number;
  promotionName?: string;
  taxRate?: number;
}

export type StockMovementReason =
  | 'sale'
  | 'entry'
  | 'correction'
  | 'return'
  | 'purchase'
  | 'exit'
  | 'transfer'
  | 'inventory';

export const STOCK_MOVEMENT_LABELS: Record<StockMovementReason, string> = {
  sale: 'Vente',
  entry: 'Entrée',
  correction: 'Correction',
  return: 'Retour',
  purchase: 'Achat',
  exit: 'Sortie',
  transfer: 'Transfert',
  inventory: 'Inventaire',
};

export interface StockMovementEvent {
  id: string;
  companyId: CompanyId;
  productId: number | null;
  productName: string;
  saleId: string | null;
  userId: UserId | null;
  quantityDelta: number;
  reason: StockMovementReason;
  note: string | null;
  warehouse?: { id: string; name: string } | null;
  createdAt: string;
  user: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
}

export interface PaymentEvent {
  id: string;
  saleId: string;
  companyId: CompanyId;
  branchId: BranchId;
  amount: number;
  method: PaymentKind | 'mixed';
  code?: string;
  label?: string;
  status: 'pending' | 'approved' | 'rejected' | 'refunded';
  createdAt: string;
}

export interface HospitalityOrderItemEvent {
  id: string;
  productId: number | null;
  productName: string;
  unitPrice: number;
  quantity: number;
  sentQuantity: number;
}

export interface HospitalityOrderEvent {
  id: string;
  tableId: string;
  status: 'open' | 'closed';
  items: HospitalityOrderItemEvent[];
  createdAt: string;
  updatedAt: string;
  closedAt?: string;
}

export interface DiningTableEvent {
  id: string;
  label: string;
  seats: number;
  activeOrder: HospitalityOrderEvent | null;
}

export interface KitchenTicketEvent {
  id: string;
  orderId: string;
  tableId: string;
  tableLabel: string;
  status: 'sent' | 'preparing' | 'ready';
  items: Array<{
    id: string;
    productId: number | null;
    productName: string;
    unitPrice: number;
    quantity: number;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: UserId;
  email: string;
  firstName?: string;
  lastName?: string;
}

export interface Company {
  id: CompanyId;
  name: string;
  businessType?: string;
}

export interface Branch {
  id: BranchId;
  companyId: CompanyId;
  name: string;
  businessType?: string | null;
}

export * from './reports';
export * from './pos';
export * from './purchases';
export * from './selling';
export * from './loyalty';
export * from './orders';
export * from './exploitation';
export * from './connections';
export * from './workspace';
