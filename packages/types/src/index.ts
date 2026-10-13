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
  amount: number;
  currency: string;
  status: 'pending' | 'completed' | 'cancelled';
  createdAt: string;
}

export interface PaymentEvent {
  id: string;
  saleId: string;
  companyId: CompanyId;
  branchId: BranchId;
  amount: number;
  method: 'cash' | 'card' | 'mobile';
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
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

export * from './workspace';
