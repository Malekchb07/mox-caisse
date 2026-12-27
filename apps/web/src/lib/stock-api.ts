import type { ProductUnit } from '@caisse/types';

import { apiBlob, apiRequest } from './api';

export type ProductFamily = {
  id: string;
  name: string;
  parentId: string | null;
  productCount: number;
};
export type Warehouse = {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  isActive: boolean;
  /** Dépôt de vente de l'établissement. */
  isMain: boolean;
  canManage: boolean;
};
type WarehouseRef = { id: string; name: string; branchName: string };
export type StockLevels = {
  warehouseId: string;
  totalValue: number;
  withoutCost: number;
  items: Array<{
    productId: number;
    name: string;
    barcode: string;
    category: string | null;
    unit: ProductUnit;
    quantity: number;
    averageCost: number | null;
    value: number | null;
  }>;
};
export type StockDocumentType = 'entry' | 'exit' | 'transfer';
export type StockDocument = {
  id: string;
  type: StockDocumentType;
  reference: string;
  warehouse: WarehouseRef;
  targetWarehouse: WarehouseRef | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
  lines: Array<{ id: string; productName: string; unit: ProductUnit; quantity: number }>;
};
export type StockDocumentInput = {
  id: string;
  type: StockDocumentType;
  warehouseId: string;
  targetWarehouseId?: string;
  note?: string;
  lines: Array<{ productId: number; quantity: number; unitCost?: number }>;
};
export type StockCount = {
  id: string;
  status: 'open' | 'validated' | 'cancelled';
  note: string | null;
  createdAt: string;
  createdByName: string;
  warehouse: WarehouseRef;
  differenceValue: number;
  lines: Array<{
    productId: number;
    productName: string;
    unit: ProductUnit;
    expectedQuantity: number;
    countedQuantity: number;
    difference: number;
  }>;
};
export type ImportResult = {
  created: number;
  updated: number;
  ignoredStock: number;
  errors: Array<{ line: number; message: string }>;
  errorCount: number;
  applied: boolean;
};

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(path, token, { method, body: JSON.stringify(body ?? {}) });

export const getFamilies = (token: string) =>
  apiRequest<ProductFamily[]>('/product-families', token);
export const saveFamily = (
  token: string,
  id: string | null,
  input: { name: string; parentId: string | null },
) =>
  send<ProductFamily>(
    token,
    id ? 'PATCH' : 'POST',
    `/product-families${id ? `/${id}` : ''}`,
    input,
  );
export const deleteFamily = (token: string, id: string) =>
  apiRequest<void>(`/product-families/${id}`, token, { method: 'DELETE' });

export const exportProducts = (token: string) => apiBlob('/products/export', token);
export const importProducts = (token: string, file: File, apply: boolean) => {
  const body = new FormData();
  body.append('file', file);
  return apiRequest<ImportResult>(`/products/import${apply ? '?apply=true' : ''}`, token, {
    method: 'POST',
    body,
  });
};

export const getWarehouses = (token: string) =>
  apiRequest<Warehouse[]>('/inventory/warehouses', token);
export const saveWarehouse = (
  token: string,
  id: string | null,
  input: { name?: string; branchId?: string; isActive?: boolean },
) =>
  send<unknown>(token, id ? 'PATCH' : 'POST', `/inventory/warehouses${id ? `/${id}` : ''}`, input);
export const getStockLevels = (token: string, warehouseId: string) =>
  apiRequest<StockLevels>(
    `/inventory/levels?warehouseId=${encodeURIComponent(warehouseId)}`,
    token,
  );

export const getStockDocuments = (token: string) =>
  apiRequest<StockDocument[]>('/inventory/documents', token);
export const createStockDocument = (token: string, input: StockDocumentInput) =>
  send<StockDocument>(token, 'POST', '/inventory/documents', input);

export const getStockCounts = (token: string) =>
  apiRequest<StockCount[]>('/inventory/counts', token);
export const openStockCount = (token: string, warehouseId: string) =>
  send<StockCount>(token, 'POST', '/inventory/counts', { warehouseId });
export const saveStockCountLine = (
  token: string,
  id: string,
  line: { productId: number; countedQuantity: number },
) => send<StockCount>(token, 'PUT', `/inventory/counts/${id}/lines`, { lines: [line] });
export const deleteStockCountLine = (token: string, id: string, productId: number) =>
  apiRequest<StockCount>(`/inventory/counts/${id}/lines/${productId}`, token, { method: 'DELETE' });
export const finishStockCount = (token: string, id: string, action: 'validate' | 'cancel') =>
  send<StockCount>(token, 'POST', `/inventory/counts/${id}/${action}`);
