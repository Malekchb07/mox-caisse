import type {
  CustomerLoyaltyDetail,
  LoyaltyMember,
  LoyaltyNotice,
  LoyaltyProgram,
  SubscriptionPlanView,
  SubscriptionView,
  VoucherView,
} from '@caisse/types';

import { apiRequest } from './api';

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(`/loyalty${path}`, token, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const get = <T>(token: string, path: string) => apiRequest<T>(`/loyalty${path}`, token);

export type SubscriptionPlanInput = Omit<SubscriptionPlanView, 'id' | 'productName' | 'price'>;

export const getLoyaltyProgram = (token: string) => get<LoyaltyProgram>(token, '/program');
export const saveLoyaltyProgram = (token: string, input: LoyaltyProgram) =>
  send<LoyaltyProgram>(token, 'PUT', '/program', input);
export const getLoyaltyMembers = (token: string) => get<LoyaltyMember[]>(token, '/members');
export const getCustomerLoyalty = (token: string, id: number) =>
  get<CustomerLoyaltyDetail>(token, `/customers/${id}/detail`);
export const addLoyaltyCard = (token: string, id: number, number?: string) =>
  send<{ number: string }>(token, 'POST', `/customers/${id}/cards`, number ? { number } : {});
export const removeLoyaltyCard = (token: string, id: number, number: string) =>
  send<void>(token, 'DELETE', `/customers/${id}/cards/${encodeURIComponent(number)}`);
export const convertPoints = (token: string, id: number, input: { id: string; count: number }) =>
  send<VoucherView>(token, 'POST', `/customers/${id}/convert`, input);
export const adjustPoints = (
  token: string,
  id: number,
  input: { id: string; points: number; note: string },
) => send<void>(token, 'POST', `/customers/${id}/adjust`, input);
export const getVouchers = (token: string, code: string) =>
  get<VoucherView[]>(token, `/vouchers?${new URLSearchParams(code ? { code } : {})}`);
export const offerVoucher = (
  token: string,
  input: { id: string; amount: number; customerId: number | null; expiresDay: string | null; note: string },
) => send<VoucherView>(token, 'POST', '/vouchers', input);
export const cancelVoucher = (token: string, id: string) =>
  send<VoucherView>(token, 'POST', `/vouchers/${id}/cancel`);
export const getSubscriptionPlans = (token: string) =>
  get<SubscriptionPlanView[]>(token, '/plans');
export const saveSubscriptionPlan = (token: string, input: SubscriptionPlanInput) =>
  send<SubscriptionPlanView[]>(token, 'PUT', '/plans', input);
export const getSubscriptions = (token: string) => get<SubscriptionView[]>(token, '/subscriptions');
export const assignSubscription = (token: string, id: string, customerId: number) =>
  send<void>(token, 'POST', `/subscriptions/${id}/assign`, { customerId });
export const addVisit = (token: string, id: string, visitId: string) =>
  send<SubscriptionView>(token, 'POST', `/subscriptions/${id}/visits`, { id: visitId });
export const cancelVisit = (token: string, id: string) =>
  send<SubscriptionView>(token, 'POST', `/subscriptions/${id}/visits/cancel`);
export const getLoyaltyNotices = (token: string) =>
  get<{ notices: LoyaltyNotice[]; withoutConsent: number }>(token, '/notices');
export const markNotified = (token: string, key: string) =>
  send<void>(token, 'POST', '/notices', { key });
