import type {
  CatalogRow,
  DeliveryRunView,
  DeliveryZone,
  Driver,
  OrderChannel,
  OrderMethod,
  OrderStatus,
  OrderView,
  ShopOrderView,
  ShopView,
  StoreSettings,
  Vehicle,
} from '@caisse/types';

import { apiRequest } from './api';

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(`/orders${path}`, token, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const get = <T>(token: string, path: string) => apiRequest<T>(`/orders${path}`, token);
/** « Ajouter » n'a pas d'identifiant : le serveur le crée. */
export type Draft<T extends { id: string }> = Omit<T, 'id'> & { id?: string };

export type Seller = { name: string; taxId: string | null; address: string | null; phone: string | null };
export type OrderSetup = {
  settings: StoreSettings;
  zones: DeliveryZone[];
  drivers: Driver[];
  vehicles: Vehicle[];
  branches: Array<{ id: string; name: string }>;
  seller: Seller;
};
type OrderContent = {
  id: string;
  name: string;
  phone: string;
  email?: string;
  method: OrderMethod;
  address?: string;
  zoneId?: string;
  note?: string;
  items: Array<{ productId: number; quantity: number }>;
};
export type OrderFilter = OrderStatus | 'open' | 'all';

export const getOrders = (token: string, status: OrderFilter, search: string) =>
  get<OrderView[]>(token, `?${new URLSearchParams({ status, ...(search ? { search } : {}) })}`);
export const createOrder = (
  token: string,
  input: OrderContent & { channel: OrderChannel; customerId?: number },
) => send<OrderView>(token, 'POST', '', input);
export const acceptOrder = (token: string, id: string) =>
  send<OrderView>(token, 'POST', `/${id}/accept`);
export const prepareOrder = (
  token: string,
  id: string,
  lines: Array<{ itemId: string; quantity: number }>,
) => send<OrderView>(token, 'POST', `/${id}/prepare`, { lines });
export const reopenOrder = (token: string, id: string) =>
  send<OrderView>(token, 'POST', `/${id}/reopen`);
export const payOrder = (
  token: string,
  id: string,
  input: { paymentCode: string; reference?: string; expectedTotal: number },
) => send<OrderView>(token, 'POST', `/${id}/pay`, input);
export const deliverOrder = (token: string, id: string) =>
  send<OrderView>(token, 'POST', `/${id}/deliver`);
export const undeliveredOrder = (token: string, id: string, reason: string) =>
  send<OrderView>(token, 'POST', `/${id}/undelivered`, { reason });
export const cancelOrder = (token: string, id: string, reason: string) =>
  send<OrderView>(token, 'POST', `/${id}/cancel`, { reason });
export const saveOrderContact = (
  token: string,
  id: string,
  input: { name: string; phone: string; address: string | null; note: string | null },
) => send<OrderView>(token, 'PUT', `/${id}/contact`, input);

export const getRuns = (token: string) => get<DeliveryRunView[]>(token, '/runs');
export const startRun = (
  token: string,
  input: { id: string; driverId: string; vehicleId?: string; orderIds: string[] },
) => send<DeliveryRunView>(token, 'POST', '/runs', input);

export const getOrderSetup = (token: string) => get<OrderSetup>(token, '/setup');
export const saveStoreSettings = (token: string, input: StoreSettings) =>
  send<StoreSettings>(token, 'PUT', '/settings', input);
export const saveZone = (token: string, input: Draft<DeliveryZone>) =>
  send<void>(token, 'PUT', '/zones', input);
export const saveDriver = (token: string, input: Draft<Driver>) =>
  send<void>(token, 'PUT', '/drivers', input);
export const saveVehicle = (token: string, input: Draft<Vehicle>) =>
  send<void>(token, 'PUT', '/vehicles', input);
export const getCatalog = (token: string) => get<CatalogRow[]>(token, '/catalog');
export const publishProducts = (token: string, productIds: number[], isOnline: boolean) =>
  send<void>(token, 'PUT', '/catalog', { productIds, isOnline });
export const describeProduct = (token: string, id: number, description: string | null) =>
  send<void>(token, 'PUT', `/catalog/${id}`, { description });

// Boutique publique : aucune connexion.
const shopPath = (slug: string) => `/shop/${encodeURIComponent(slug)}`;
export const getShop = (slug: string) => apiRequest<ShopView>(shopPath(slug), '');
export const placeShopOrder = (
  slug: string,
  input: OrderContent & { expectedTotal: number; acceptTerms: boolean },
) =>
  apiRequest<ShopOrderView & { token: string }>(`${shopPath(slug)}/orders`, '', {
    method: 'POST',
    body: JSON.stringify(input),
  });
export const getShopOrder = (slug: string, token: string) =>
  apiRequest<ShopOrderView>(`${shopPath(slug)}/orders/${encodeURIComponent(token)}`, '');
export const cancelShopOrder = (slug: string, token: string) =>
  apiRequest<ShopOrderView>(`${shopPath(slug)}/orders/${encodeURIComponent(token)}/cancel`, '', {
    method: 'POST',
  });
