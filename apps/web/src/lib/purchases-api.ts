import type {
  ExpenseView,
  FiscalPersonType,
  PaymentPreview,
  PurchaseType,
  PurchaseVatReport,
  PurchaseView,
  SupplierPaymentMethod,
  SupplierPaymentView,
  SupplierSchedule,
  SupplierStatement,
  SupplierView,
  TejPreview,
  WithholdingCertificateView,
  WithholdingSettings,
} from '@caisse/types';

import { apiRequest } from './api';

export type Period = { from: string; to: string };
export type SupplierInput = Partial<Omit<SupplierView, 'id' | 'balance'>>;
export type PurchaseLineInput = {
  sourceItemId?: string;
  productId?: number;
  label?: string;
  quantity: number;
  unitCost: number;
  discountRate: number;
  fodec: boolean;
  vatRate: number;
};
export type PurchaseContentInput = {
  warehouseId?: string;
  documentDay: string;
  dueDay: string;
  supplierReference: string;
  note: string;
  stampDuty: number;
  rounding: number;
  lines: PurchaseLineInput[];
};
export type PaymentInput = {
  supplierId: string;
  type: 'payment' | 'refund';
  gross: number;
  day: string;
  allocations: Array<{ documentId: string; amount: number }>;
  withholdingCode?: string | null;
  advanceVatRate?: number;
};

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(path, token, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const query = (values: Record<string, string | undefined>) =>
  new URLSearchParams(
    Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );

export const getSuppliers = (token: string) => apiRequest<SupplierView[]>('/suppliers', token);
export const saveSupplier = (token: string, id: string | null, input: SupplierInput) =>
  send<SupplierView>(token, id ? 'PUT' : 'POST', `/suppliers${id ? `/${id}` : ''}`, input);
export const getStatement = (token: string, id: string, period: Period) =>
  apiRequest<SupplierStatement>(`/suppliers/${id}/statement?${query(period)}`, token);
export const getSchedule = (token: string) =>
  apiRequest<SupplierSchedule>('/suppliers/schedule', token);

export const getPurchases = (
  token: string,
  filter: { type?: PurchaseType | ''; supplierId?: string },
) => apiRequest<PurchaseView[]>(`/purchases?${query(filter)}`, token);
export const getPurchase = (token: string, id: string) =>
  apiRequest<PurchaseView>(`/purchases/${id}`, token);
export const createPurchase = (
  token: string,
  input: PurchaseContentInput & { id: string; type: PurchaseType; supplierId: string; draft?: boolean },
) => send<PurchaseView>(token, 'POST', '/purchases', input);
export const updateOrder = (token: string, id: string, input: PurchaseContentInput) =>
  send<PurchaseView>(token, 'PUT', `/purchases/${id}`, input);
export const confirmOrder = (token: string, id: string) =>
  send<PurchaseView>(token, 'POST', `/purchases/${id}/confirm`);
export const cancelPurchase = (token: string, id: string) =>
  send<PurchaseView>(token, 'POST', `/purchases/${id}/cancel`);
export type DocumentSettlement = { id: string; amount: number; reference: string; canCancel: boolean };
export const getSettlements = (token: string, id: string) =>
  apiRequest<DocumentSettlement[]>(`/purchases/${id}/settlements`, token);
export const allocateCredit = (token: string, id: string, input: { documentId: string; amount: number }) =>
  send<PurchaseView>(token, 'POST', `/purchases/${id}/settlements`, input);
export const cancelSettlement = (token: string, id: string) =>
  send<void>(token, 'POST', `/supplier-settlements/${id}/cancel`);

export const getPayments = (token: string, supplierId: string) =>
  apiRequest<SupplierPaymentView[]>(`/supplier-payments?${query({ supplierId })}`, token);
export const previewPayment = (token: string, input: PaymentInput) =>
  send<PaymentPreview>(token, 'POST', '/supplier-payments/preview', input);
export const createPayment = (
  token: string,
  input: PaymentInput & {
    id: string;
    method: SupplierPaymentMethod;
    bankReference: string;
    dueDay: string;
    note: string;
    expectedNet: number;
  },
) => send<SupplierPaymentView>(token, 'POST', '/supplier-payments', input);
export const cancelPayment = (token: string, id: string) =>
  send<SupplierPaymentView>(token, 'POST', `/supplier-payments/${id}/cancel`);
export const setPaymentCleared = (token: string, id: string, day: string | null) =>
  send<SupplierPaymentView>(token, 'POST', `/supplier-payments/${id}/cleared`, { day });
export const allocateAdvance = (token: string, id: string, input: { documentId: string; amount: number }) =>
  send<SupplierPaymentView>(token, 'POST', `/supplier-payments/${id}/settlements`, input);

export const getExpenses = (token: string, period: Period) =>
  apiRequest<ExpenseView[]>(`/expenses?${query(period)}`, token);
export const createExpense = (
  token: string,
  input: Pick<ExpenseView, 'id' | 'day' | 'category' | 'label' | 'method' | 'amount' | 'vatRate'> & {
    beneficiary: string;
    bankReference: string;
    note: string;
  },
) => send<ExpenseView>(token, 'POST', '/expenses', input);
export const cancelExpense = (token: string, id: string) =>
  send<ExpenseView>(token, 'POST', `/expenses/${id}/cancel`);

export const getWithholdingSettings = (token: string) =>
  apiRequest<WithholdingSettings>('/withholding/settings', token);
export const saveWithholdingSettings = (
  token: string,
  input: {
    enabled: boolean;
    personType: FiscalPersonType | null;
    operations: Array<{ code: string; rate: number; threshold: number }>;
  },
) => send<WithholdingSettings>(token, 'PUT', '/withholding/settings', input);
export const getCertificates = (token: string, period: Period) =>
  apiRequest<WithholdingCertificateView[]>(`/withholding/certificates?${query(period)}`, token);
export const getTej = (token: string, year: number, month: number) =>
  apiRequest<TejPreview>(`/withholding/tej?year=${year}&month=${month}`, token);
export const recordTejDeposit = (token: string, year: number, month: number, fingerprint: string) =>
  send<TejPreview>(token, 'POST', '/withholding/tej/deposits', { year, month, fingerprint });
export const getTejDeposit = (token: string, id: string) =>
  apiRequest<{ fileName: string; xml: string }>(`/withholding/tej/deposits/${id}`, token);
export const getPurchaseVat = (token: string, period: Period) =>
  apiRequest<PurchaseVatReport>(`/purchases/vat?${query(period)}`, token);
