import Constants from 'expo-constants';
import { useSettingsStore } from '../src/state/settingsStore';
import type {
  CustomerLoyalty,
  OrderView,
  VoucherView,
  DiningTableEvent,
  FiscalTicket,
  FiscalTicketRef,
  HospitalityOrderEvent,
  KitchenTicketEvent,
  PaymentKind,
  PosConfig,
  SaleEvent,
  SalePageEvent,
  SessionWorkspace,
} from '@caisse/types';

import type { StockMovementEvent } from '@caisse/types';
import type { Client, Product, SaleRecord } from '../src/types';

const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
const expoHost = Constants.expoConfig?.hostUri?.split(':')[0];
const API_BASE_URL = (configuredApiUrl || `http://${expoHost || 'localhost'}:3000`).replace(
  /\/+$/,
  '',
);

// Établissement de la session : la caisse mémorisée n'est envoyée que si elle
// appartient à cet établissement (téléphone réutilisé pour un autre commerce).
let sessionBranchId: string | null = null;

export function setApiSessionBranch(branchId: string | null) {
  sessionBranchId = branchId;
}

/** Caisse de ce téléphone pour l'établissement de la session, si elle est choisie. */
export function deviceRegisterId(): string | null {
  const register = useSettingsStore.getState().register;
  return register && register.branchId === sessionBranchId ? register.id : null;
}

async function fetchApi(path: string, init: RequestInit): Promise<Response> {
  const registerId = deviceRegisterId();
  const headers = new Headers(init.headers);
  if (registerId && !headers.has('X-Cash-Register-Id')) headers.set('X-Cash-Register-Id', registerId);
  try {
    return await fetch(`${API_BASE_URL}${path}`, { ...init, headers });
  } catch (error) {
    const detail = error instanceof Error ? ` (${error.message})` : '';
    throw new Error(
      `Backend injoignable à ${API_BASE_URL}. Vérifiez que le téléphone et le backend sont accessibles sur le même réseau.${detail}`,
    );
  }
}

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  workspace: SessionWorkspace;
};

export type ProductPayload = Pick<
  Product,
  'name' | 'price' | 'barcode' | 'category' | 'stock' | 'lowStockThreshold' | 'taxRate' | 'unit'
>;
export type ProductUpdatePayload = Omit<ProductPayload, 'stock'>;
export type StockMovement = StockMovementEvent;
export type StockAdjustmentPayload = {
  quantity: number;
  reason: 'entry' | 'correction';
  expectedStock: number | null;
  note?: string;
};
export type DiningTable = DiningTableEvent;
export type HospitalityOrder = HospitalityOrderEvent;
export type KitchenTicket = KitchenTicketEvent;

export type CreateSalePayload = {
  id: string;
  customerName: string;
  customerId?: number;
  discount: number;
  /** Ancienne forme, pour les ventes hors ligne d'avant le paiement mixte. */
  paymentMethod?: PaymentKind;
  payments?: Array<{ code: string; amount: number; reference?: string }>;
  amountReceived?: number;
  createdAt: string;
  /** Caisse du moment de la vente (une vente hors ligne la garde à la synchronisation). */
  registerId?: string;
  items: Array<{
    productId: number;
    quantity: number;
    expectedProductName: string;
    expectedUnitPrice: number;
    expectedTaxRate?: number;
  }>;
};

export type SaleCatalogConflict = {
  productId: number;
  expectedProductName?: string;
  expectedUnitPrice?: number;
  currentProductName?: string;
  currentUnitPrice?: number;
  reason: 'product_deleted' | 'catalog_changed';
};

export type SaleResponse = SaleEvent;

export type ClientPayload = Pick<Client, 'name' | 'phone' | 'email'>;

type ClientResponse = Omit<Client, 'phone' | 'email'> & {
  phone: string | null;
  email: string | null;
};

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly conflicts?: SaleCatalogConflict[],
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

async function readApiError(response: Response, fallback: string): Promise<ApiRequestError> {
  const body: unknown = await response.json().catch(() => null);
  const details = body && typeof body === 'object' ? (body as Record<string, unknown>) : undefined;
  const rawMessage = details?.message;
  const message = Array.isArray(rawMessage)
    ? rawMessage.join(', ')
    : typeof rawMessage === 'string'
      ? rawMessage
      : fallback;
  return new ApiRequestError(
    message || fallback,
    response.status,
    typeof details?.code === 'string' ? details.code : undefined,
    Array.isArray(details?.conflicts) ? (details.conflicts as SaleCatalogConflict[]) : undefined,
  );
}

export type CashRegisterInfo = {
  id: string;
  branchId: string;
  code: string;
  name: string;
  fiscalModuleId: string | null;
  isActive: boolean;
};

export async function getCashRegisters(token: string): Promise<CashRegisterInfo[]> {
  const response = await fetchApi('/fiscal/registers', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger les caisses.');
  return (await response.json()) as CashRegisterInfo[];
}

export async function getProducts(token: string): Promise<Product[]> {
  const response = await fetchApi('/products', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger les produits.');
  return response.json() as Promise<Product[]>;
}

export async function getInventoryAlerts(token: string): Promise<Product[]> {
  const response = await fetchApi('/inventory/alerts', {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!response.ok)
    throw await readApiError(response, 'Impossible de charger les alertes de stock.');
  return response.json() as Promise<Product[]>;
}

export async function getStockMovements(
  token: string,
  productId?: number,
): Promise<StockMovement[]> {
  const query = productId === undefined ? '' : `?productId=${encodeURIComponent(productId)}`;
  const response = await fetchApi(`/inventory/movements${query}`, {
    method: 'GET',
    headers: { Authorization: 'Bearer ' + token },
  });
  if (!response.ok)
    throw await readApiError(response, 'Impossible de charger l’historique de stock.');
  return response.json() as Promise<StockMovement[]>;
}

export async function adjustProductStock(
  productId: number,
  payload: StockAdjustmentPayload,
  token: string,
): Promise<Product> {
  const response = await fetchApi(`/inventory/products/${productId}/adjustments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de mettre à jour le stock.');
  return response.json() as Promise<Product>;
}

export async function createProduct(payload: ProductPayload, token: string): Promise<Product> {
  const response = await fetchApi('/products', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’enregistrer le produit.');
  return response.json() as Promise<Product>;
}

export async function updateProduct(
  id: number,
  payload: ProductUpdatePayload,
  token: string,
): Promise<Product> {
  const response = await fetchApi(`/products/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de modifier le produit.');
  return response.json() as Promise<Product>;
}

export async function deleteProduct(id: number, token: string): Promise<void> {
  const response = await fetchApi(`/products/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de supprimer le produit.');
}

export async function uploadProductImage(
  id: number,
  asset: { uri: string; fileName?: string | null; mimeType?: string | null },
  token: string,
): Promise<Product> {
  const extension =
    asset.mimeType === 'image/png' ? 'png' : asset.mimeType === 'image/webp' ? 'webp' : 'jpg';
  const form = new FormData();
  form.append('image', {
    uri: asset.uri,
    name: asset.fileName ?? `product.${extension}`,
    type: asset.mimeType ?? 'image/jpeg',
  } as unknown as Blob);
  const response = await fetchApi(`/products/${id}/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’envoyer la photo.');
  return response.json() as Promise<Product>;
}

export async function deleteProductImage(id: number, token: string): Promise<Product> {
  const response = await fetchApi(`/products/${id}/image`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de supprimer la photo.');
  return response.json() as Promise<Product>;
}

export function getProductImageUrl(imageUrl: string | null | undefined): string | undefined {
  if (!imageUrl) return undefined;
  return /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${API_BASE_URL}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}

export async function getCompanyBranding(companyCode: string): Promise<{ name: string } | null> {
  const response = await fetchApi(`/auth/branding/${encodeURIComponent(companyCode)}`, {
    method: 'GET',
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Unable to load company branding');
  }
  return response.json() as Promise<{ name: string }>;
}

export async function loginToBackend(
  companyCode: string,
  email: string,
  password: string,
): Promise<LoginResponse> {
  const response = await fetchApi('/auth/login', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ companyCode, email, password, channel: 'mobile' }),
  });

  if (!response.ok) {
    const message = await response.text();
    throw new Error(message || 'Login failed');
  }

  return response.json() as Promise<LoginResponse>;
}

export async function getSales(token: string): Promise<SaleResponse[]> {
  const allSales: SaleResponse[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const response = await fetchApi(`/sales?page=${page}&pageSize=100`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw await readApiError(response, 'Impossible de charger les ventes.');
    const result = (await response.json()) as SalePageEvent;
    allSales.push(...result.items);
    totalPages = result.totalPages;
    page += 1;
  } while (page <= totalPages);
  return allSales;
}

export async function getDiningTables(token: string): Promise<DiningTable[]> {
  const response = await fetchApi('/hospitality/tables', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger les tables.');
  return response.json() as Promise<DiningTable[]>;
}

export async function getKitchenTickets(token: string): Promise<KitchenTicket[]> {
  const response = await fetchApi('/hospitality/kitchen-tickets', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok)
    throw await readApiError(response, 'Impossible de charger les tickets cuisine.');
  return response.json() as Promise<KitchenTicket[]>;
}

export async function openHospitalityOrder(
  tableId: string,
  token: string,
): Promise<HospitalityOrder> {
  const response = await fetchApi(`/hospitality/tables/${encodeURIComponent(tableId)}/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’ouvrir la commande.');
  return response.json() as Promise<HospitalityOrder>;
}

export async function updateHospitalityOrderItems(
  orderId: string,
  items: Array<{ productId: number; quantity: number }>,
  token: string,
): Promise<HospitalityOrder> {
  const response = await fetchApi(`/hospitality/orders/${encodeURIComponent(orderId)}/items`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ items }),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de modifier la commande.');
  return response.json() as Promise<HospitalityOrder>;
}

export async function sendHospitalityOrderToKitchen(
  orderId: string,
  token: string,
): Promise<KitchenTicket> {
  const response = await fetchApi(
    `/hospitality/orders/${encodeURIComponent(orderId)}/kitchen-tickets`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  if (!response.ok)
    throw await readApiError(response, 'Impossible d’envoyer le ticket en cuisine.');
  return response.json() as Promise<KitchenTicket>;
}

export async function cancelHospitalityOrder(orderId: string, token: string): Promise<void> {
  const response = await fetchApi(`/hospitality/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de libérer la table.');
}

export async function updateKitchenTicket(
  ticketId: string,
  status: 'preparing' | 'ready',
  token: string,
): Promise<KitchenTicket> {
  const response = await fetchApi(`/hospitality/kitchen-tickets/${encodeURIComponent(ticketId)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de modifier le ticket cuisine.');
  return response.json() as Promise<KitchenTicket>;
}

export async function closeHospitalityOrder(
  orderId: string,
  payment: Pick<CreateSalePayload, 'payments' | 'amountReceived'>,
  token: string,
): Promise<SaleEvent> {
  const response = await fetchApi(`/hospitality/orders/${encodeURIComponent(orderId)}/close`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payment),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’encaisser la commande.');
  return response.json() as Promise<SaleEvent>;
}

export type RefundPayload = {
  id: string;
  reason: string;
  lines: Array<{ itemId: string; quantity: number; restock: boolean }>;
  /** Mode dans lequel tout est rendu ; absent, ceux de la vente. */
  paymentCode?: string;
};

export async function getPosConfig(token: string): Promise<PosConfig> {
  const response = await fetchApi('/pos/config', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Réglages de caisse indisponibles.');
  return response.json() as Promise<PosConfig>;
}

export async function refundSale(
  id: string,
  input: RefundPayload,
  token: string,
): Promise<SaleResponse> {
  const response = await fetchApi(`/sales/${encodeURIComponent(id)}/refunds`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de rembourser la vente.');
  return response.json() as Promise<SaleResponse>;
}

async function loyaltyRequest<T>(path: string, token: string, body?: unknown): Promise<T> {
  const response = await fetchApi(`/loyalty${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw await readApiError(response, 'Fidélité indisponible.');
  return response.json() as Promise<T>;
}

export const getCustomerLoyalty = (clientId: number, token: string) =>
  loyaltyRequest<CustomerLoyalty>(`/customers/${clientId}`, token);
export const getVoucher = (code: string, token: string) =>
  loyaltyRequest<VoucherView>(`/vouchers/by-code/${encodeURIComponent(code)}`, token);
export const convertLoyaltyPoints = (
  clientId: number,
  input: { id: string; count: number },
  token: string,
) => loyaltyRequest<VoucherView>(`/customers/${clientId}/convert`, token, input);
export const addLoyaltyCard = (clientId: number, number: string, token: string) =>
  loyaltyRequest<{ number: string }>(`/customers/${clientId}/cards`, token, { number });
export const addSubscriptionVisit = (id: string, visitId: string, token: string) =>
  loyaltyRequest<unknown>(`/subscriptions/${encodeURIComponent(id)}/visits`, token, { id: visitId });

async function ordersRequest<T>(path: string, token: string, body?: object): Promise<T> {
  const response = await fetchApi(`/orders${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw await readApiError(response, 'Commandes indisponibles.');
  return response.json() as Promise<T>;
}

export type OrderAction = 'accept' | 'prepare' | 'pay' | 'deliver';
export const getOpenOrders = (token: string) => ordersRequest<OrderView[]>('?status=open', token);
export const getNewOrderCount = async (token: string) =>
  (await ordersRequest<{ new: number }>('/summary', token)).new;
export const orderAction = (id: string, action: OrderAction, body: object, token: string) =>
  ordersRequest<OrderView>(`/${encodeURIComponent(id)}/${action}`, token, body);

export async function getClients(token: string): Promise<Client[]> {
  const response = await fetchApi('/customers', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger les clients.');
  const clients = (await response.json()) as ClientResponse[];
  return clients.map((client) => ({
    ...client,
    phone: client.phone ?? undefined,
    email: client.email ?? undefined,
  }));
}

export async function createClient(payload: ClientPayload, token: string): Promise<Client> {
  const response = await fetchApi('/customers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’enregistrer le client.');
  const client = (await response.json()) as ClientResponse;
  return { ...client, phone: client.phone ?? undefined, email: client.email ?? undefined };
}

export async function updateClient(
  id: number,
  payload: ClientPayload,
  token: string,
): Promise<Client> {
  const response = await fetchApi(`/customers/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      ...payload,
      phone: payload.phone ?? null,
      email: payload.email ?? null,
    }),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de modifier le client.');
  const client = (await response.json()) as ClientResponse;
  return { ...client, phone: client.phone ?? undefined, email: client.email ?? undefined };
}

export async function deleteClient(id: number, token: string): Promise<void> {
  const response = await fetchApi(`/customers/${id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de supprimer le client.');
}

export async function createSale(payload: CreateSalePayload, token: string): Promise<SaleResponse> {
  return postSale('/sales', payload, token);
}

export async function confirmOfflineSaleWithSnapshot(
  payload: CreateSalePayload,
  token: string,
): Promise<SaleResponse> {
  return postSale('/sales/offline/confirm', payload, token);
}

async function postSale(
  path: string,
  payload: CreateSalePayload,
  token: string,
): Promise<SaleResponse> {
  const response = await fetchApi(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await readApiError(response, 'Impossible d’enregistrer la vente.');
  }

  return response.json() as Promise<SaleResponse>;
}

export function toSaleRecord(sale: SaleResponse, localSale?: SaleRecord): SaleRecord {
  const date = new Date(sale.createdAt);

  return {
    id: sale.id,
    customer: sale.customerName,
    clientId: sale.customerId ?? localSale?.clientId,
    items: sale.items.map((item) => ({
      productId: item.productId,
      name: item.productName,
      price: item.unitPrice,
      qty: item.quantity,
      unit: item.unit,
      taxRate: item.taxRate,
      saleItemId: item.id,
      netTotal: item.netTotal,
      returnedQuantity: item.returnedQuantity,
      listPrice: item.listPrice,
      promotionName: item.promotionName,
    })),
    subtotal: sale.subtotal,
    discount: sale.discount || undefined,
    total: sale.amount,
    payments: sale.payments,
    refunds: sale.refunds,
    refundedAmount: sale.refundedAmount,
    amountReceived: sale.amountReceived ?? undefined,
    change: sale.change ?? undefined,
    date: sale.createdAt,
    time: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: sale.refund ? 'refunded' : sale.status,
    refund: sale.refund,
    synced: true,
    syncState: 'synced',
    syncError: undefined,
    priceConflict: false,
    fiscalTickets: sale.fiscalTickets,
  };
}

/** Ticket fiscal complet (lignes, mentions, QR code) émis par le serveur. */
export async function getFiscalTicket(recordId: string, token: string): Promise<FiscalTicket> {
  const response = await fetchApi(`/fiscal/records/${encodeURIComponent(recordId)}/ticket?width=32`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de charger le ticket fiscal.');
  return (await response.json()) as FiscalTicket;
}

/** Réimpression : le serveur émet une copie avec un nouveau numéro. */
export async function createFiscalCopy(recordId: string, token: string): Promise<FiscalTicketRef> {
  const response = await fetchApi(`/fiscal/records/${encodeURIComponent(recordId)}/copies`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw await readApiError(response, 'Impossible de créer la copie du ticket.');
  return (await response.json()) as FiscalTicketRef;
}

/** Flux ESC/POS du ticket fiscal, rendu par le serveur (32 colonnes = 58 mm, 48 = 80 mm). */
export async function getFiscalTicketEscPos(
  recordId: string,
  width: 32 | 48,
  token: string,
): Promise<Uint8Array> {
  const response = await fetchApi(
    `/fiscal/records/${encodeURIComponent(recordId)}/escpos?width=${width}`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) throw await readApiError(response, 'Impossible de préparer l’impression.');
  return new Uint8Array(await response.arrayBuffer());
}

export type TrainingTicketPayload = {
  items: Array<{ productId: number; quantity: number }>;
  discount: number;
  paymentMethod: PaymentKind | 'mixed';
  amountReceived?: number;
};

/** Mode formation : ticket journalisé « sans valeur fiscale », sans vente ni stock. */
export async function createTrainingTicket(
  payload: TrainingTicketPayload,
  token: string,
): Promise<FiscalTicketRef> {
  const response = await fetchApi('/fiscal/training-tickets', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await readApiError(response, 'Impossible d’émettre le ticket de formation.');
  return (await response.json()) as FiscalTicketRef;
}

/** Renouvelle le jeton d'accès (15 min) à partir du jeton de rafraîchissement (7 jours). */
export async function refreshSession(
  refreshToken: string,
): Promise<{ accessToken: string; workspace: SessionWorkspace }> {
  const response = await fetchApi('/auth/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken, channel: 'mobile' }),
  });
  if (!response.ok) throw await readApiError(response, 'Session expirée : reconnectez-vous.');
  return (await response.json()) as { accessToken: string; workspace: SessionWorkspace };
}
