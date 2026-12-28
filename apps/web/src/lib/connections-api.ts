import type {
  ApiKeyView,
  ApiScope,
  AssistantState,
  AssistantTurn,
  NewApiKey,
  NewWebhook,
  WebhookDeliveryView,
  WebhookView,
} from '@caisse/types';

import { API_BASE_URL, apiRequest } from './api';

const send = <T>(token: string, method: string, path: string, body?: unknown) =>
  apiRequest<T>(`/connections${path}`, token, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const read = <T>(token: string, path: string) => apiRequest<T>(`/connections${path}`, token);

/** Adresse complète à donner à un outil externe. */
export const publicAddress = (path: string) => new URL(`${API_BASE_URL}${path}`, window.location.origin).href;

export type ApiKeyInput = { name: string; scopes: ApiScope[]; lastDay?: string };
export const getApiKeys = (token: string) => read<ApiKeyView[]>(token, '/keys');
export const createApiKey = (token: string, input: ApiKeyInput) => send<NewApiKey>(token, 'POST', '/keys', input);
export const revokeApiKey = (token: string, id: string) => send<ApiKeyView>(token, 'DELETE', `/keys/${id}`);

export type WebhookInput = Pick<WebhookView, 'name' | 'targetUrl' | 'events' | 'keyHeader' | 'isActive'> & { toolKey?: string };
export const getWebhooks = (token: string) => read<WebhookView[]>(token, '/webhooks');
export const createWebhook = (token: string, input: WebhookInput) => send<NewWebhook>(token, 'POST', '/webhooks', input);
export const updateWebhook = (token: string, id: string, input: WebhookInput) => send<WebhookView>(token, 'PUT', `/webhooks/${id}`, input);
export const removeWebhook = (token: string, id: string) => send<WebhookView>(token, 'DELETE', `/webhooks/${id}`);
export const renewWebhookSecret = (token: string, id: string) => send<NewWebhook>(token, 'POST', `/webhooks/${id}/secret`);
export const testWebhook = (token: string, id: string) => send<void>(token, 'POST', `/webhooks/${id}/test`);
export const getDeliveries = (token: string) => read<WebhookDeliveryView[]>(token, '/deliveries');
export const retryDelivery = (token: string, id: string) => send<void>(token, 'POST', `/deliveries/${id}/retry`);

export const getAssistant = (token: string) => read<AssistantState>(token, '/claude');
export const saveAssistant = (token: string, input: { apiKey?: string; dailyLimit: number }) => send<AssistantState>(token, 'PUT', '/claude', input);
export const removeAssistantKey = (token: string) => send<void>(token, 'DELETE', '/claude');
export const askAssistant = (token: string, question: string, history: AssistantTurn[]) =>
  send<{ answer: string }>(token, 'POST', '/claude/questions', { question, history });
