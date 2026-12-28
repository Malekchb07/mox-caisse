import type {
  AgreedPrice,
  CustomerAccountView,
  CustomerPaymentView,
  CustomerPriceView,
  CustomerSchedule,
  CustomerStatement,
  EditableSalesDocumentType,
  SalesDocumentType,
  SalesDocumentView,
  SalesVatReport,
  SupplierPaymentMethod,
} from '@caisse/types';

import { apiRequest } from './api';
import type { DocumentSettlement, Period } from './purchases-api';

export type CustomerInput = Partial<Omit<CustomerAccountView, 'id' | 'balance'>>;
export type SalesContentInput = {
  warehouseId?: string;
  documentDay: string;
  dueDay: string;
  customerReference: string;
  note: string;
  stampDuty: number;
  lines: Array<{
    sourceItemId?: string;
    productId?: number;
    label?: string;
    quantity: number;
    unitPrice: number;
    discountRate: number;
    vatRate: number;
  }>;
};
type Allocation = { documentId: string; amount: number };

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(path, token, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const query = (values: Record<string, string | number | undefined>) =>
  new URLSearchParams(
    Object.entries(values).flatMap(([key, value]) => (value ? [[key, String(value)]] : [])),
  );

export const getCustomers = (token: string) =>
  apiRequest<CustomerAccountView[]>('/customer-accounts', token);
export const saveCustomer = (token: string, id: number | null, input: CustomerInput) =>
  send<CustomerAccountView>(token, id ? 'PUT' : 'POST', `/customer-accounts${id ? `/${id}` : ''}`, input);
export const getCustomerStatement = (token: string, id: number, period: Period) =>
  apiRequest<CustomerStatement>(`/customer-accounts/${id}/statement?${query(period)}`, token);
export const getCustomerSchedule = (token: string) =>
  apiRequest<CustomerSchedule>('/customer-accounts/schedule', token);
export const getCustomerCatalog = (token: string, id: number, day: string) =>
  apiRequest<AgreedPrice[]>(`/customer-accounts/${id}/catalog?${query({ day })}`, token);
export const getCustomerPrices = (token: string, id: number) =>
  apiRequest<CustomerPriceView[]>(`/customer-accounts/${id}/prices`, token);
export const addCustomerPrice = (
  token: string,
  id: number,
  input: Omit<CustomerPriceView, 'id' | 'targetName'>,
) => send<CustomerPriceView>(token, 'POST', `/customer-accounts/${id}/prices`, input);
export const removeCustomerPrice = (token: string, id: number, priceId: string) =>
  send<void>(token, 'DELETE', `/customer-accounts/${id}/prices/${priceId}`);

export const getSalesDocuments = (
  token: string,
  filter: { type?: SalesDocumentType | ''; customerId?: number },
) => apiRequest<SalesDocumentView[]>(`/sales-documents?${query(filter)}`, token);
export const getSalesDocument = (token: string, id: string) =>
  apiRequest<SalesDocumentView>(`/sales-documents/${id}`, token);
export const createSalesDocument = (
  token: string,
  input: SalesContentInput & {
    id: string;
    type: EditableSalesDocumentType;
    customerId: number;
    draft?: boolean;
    restock?: boolean;
    acceptOverLimit?: boolean;
  },
) => send<SalesDocumentView>(token, 'POST', '/sales-documents', input);
export const invoiceTicket = (
  token: string,
  input: { id: string; saleId: string; customerId: number; documentDay: string; stampDuty: number },
) => send<SalesDocumentView>(token, 'POST', '/sales-documents/from-ticket', input);
export const updateSalesDraft = (token: string, id: string, input: SalesContentInput) =>
  send<SalesDocumentView>(token, 'PUT', `/sales-documents/${id}`, input);
export const confirmSalesDraft = (token: string, id: string) =>
  send<SalesDocumentView>(token, 'POST', `/sales-documents/${id}/confirm`);
export const cancelSalesDocument = (token: string, id: string) =>
  send<SalesDocumentView>(token, 'POST', `/sales-documents/${id}/cancel`);
export const getSalesSettlements = (token: string, id: string) =>
  apiRequest<DocumentSettlement[]>(`/sales-documents/${id}/settlements`, token);
export const allocateSalesCredit = (token: string, id: string, input: Allocation) =>
  send<SalesDocumentView>(token, 'POST', `/sales-documents/${id}/settlements`, input);
export const cancelCustomerSettlement = (token: string, id: string) =>
  send<void>(token, 'POST', `/customer-settlements/${id}/cancel`);

export const getCustomerPayments = (token: string, customerId?: number) =>
  apiRequest<CustomerPaymentView[]>(`/customer-payments?${query({ customerId })}`, token);
export const createCustomerPayment = (
  token: string,
  input: {
    id: string;
    customerId: number;
    type: 'payment' | 'refund';
    day: string;
    method: SupplierPaymentMethod;
    amount: number;
    withheld: number;
    withholdingReference: string;
    bankReference: string;
    bankName: string;
    dueDay: string;
    note: string;
    allocations: Allocation[];
  },
) => send<CustomerPaymentView>(token, 'POST', '/customer-payments', input);
export const cancelCustomerPayment = (token: string, id: string) =>
  send<CustomerPaymentView>(token, 'POST', `/customer-payments/${id}/cancel`);
export const setCustomerPaymentCleared = (token: string, id: string, day: string | null) =>
  send<CustomerPaymentView>(token, 'POST', `/customer-payments/${id}/cleared`, { day });
export const allocateCustomerPayment = (token: string, id: string, input: Allocation) =>
  send<CustomerPaymentView>(token, 'POST', `/customer-payments/${id}/settlements`, input);
export const getSalesVat = (token: string, period: Period) =>
  apiRequest<SalesVatReport>(`/sales-documents/vat?${query(period)}`, token);
