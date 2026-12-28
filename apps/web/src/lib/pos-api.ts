import type {
  PaymentKind,
  PaymentMode,
  PosConfig,
  QuickKey,
  SafeMovementType,
  ScaleBarcodeFormat,
} from '@caisse/types';

import { apiRequest, CashSession } from './api';

export type PromotionInput = {
  name: string;
  type: 'percent' | 'amount' | 'price';
  value: number;
  /** Premier et dernier jours inclus (AAAA-MM-JJ). */
  startDate: string;
  endDate: string;
  isActive: boolean;
  productIds: number[];
  familyIds: string[];
};
export type Promotion = PromotionInput & { id: string };
export type Safe = {
  balance: number;
  movements: Array<{
    id: string;
    type: SafeMovementType;
    amount: number;
    registerName: string | null;
    note: string | null;
    userName: string;
    createdAt: string;
  }>;
};

const send = <T>(token: string, method: string, path: string, body: unknown) =>
  apiRequest<T>(path, token, { method, body: JSON.stringify(body) });

export const getPosConfig = (token: string) => apiRequest<PosConfig>('/pos/config', token);
export const getPaymentModes = (token: string) =>
  apiRequest<PaymentMode[]>('/pos/payment-modes', token);
export const createPaymentMode = (token: string, input: { name: string; kind: PaymentKind }) =>
  send<PaymentMode>(token, 'POST', '/pos/payment-modes', input);
export const updatePaymentMode = (
  token: string,
  id: string,
  input: { name?: string; isActive?: boolean; position?: number },
) => send<PaymentMode>(token, 'PATCH', `/pos/payment-modes/${id}`, input);

export const saveQuickKeys = (token: string, keys: QuickKey[]) =>
  send<QuickKey[]>(token, 'PUT', '/pos/quick-keys', { keys });
export const saveScaleFormats = (token: string, formats: ScaleBarcodeFormat[]) =>
  send<ScaleBarcodeFormat[]>(token, 'PUT', '/pos/scale-formats', { formats });

export const getPromotions = (token: string) => apiRequest<Promotion[]>('/pos/promotions', token);
export const savePromotion = (token: string, id: string | null, input: PromotionInput) =>
  send<Promotion>(token, id ? 'PUT' : 'POST', `/pos/promotions${id ? `/${id}` : ''}`, input);
export const deletePromotion = (token: string, id: string) =>
  apiRequest<void>(`/pos/promotions/${id}`, token, { method: 'DELETE' });

export const getSafe = (token: string) => apiRequest<Safe>('/cash-register/safe', token);
export const addSafeMovement = (
  token: string,
  input: { type: 'contribution' | 'bank_deposit' | 'withdrawal'; amount: number; note: string },
) => send<Safe>(token, 'POST', '/cash-register/safe/movements', input);
export const transferSafe = (
  token: string,
  sessionId: string,
  input: { direction: 'to_safe' | 'from_safe'; amount: number },
) =>
  send<CashSession>(token, 'POST', `/cash-register/sessions/${sessionId}/safe-transfers`, input);
