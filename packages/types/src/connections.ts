import type { MessageStatus } from './exploitation';

// ----- Clés d'accès données à des outils externes -----

export const API_SCOPES = {
  'products:read': 'Articles et prix',
  'stock:read': 'Quantités en stock',
  'sales:read': 'Chiffres de ventes',
  'costs:read': 'Coûts d’achat et marges',
  'orders:read': 'Commandes, sans les coordonnées',
  'customers:read': 'Nom, téléphone et adresse des clients',
  'orders:write': 'Envoyer et annuler des commandes',
} as const;
export type ApiScope = keyof typeof API_SCOPES;
export const API_SCOPE_NAMES = Object.keys(API_SCOPES) as ApiScope[];

/** Droits proposés selon l'outil ; le propriétaire peut les changer. */
export const API_KEY_PRESETS: Array<{ name: string; scopes: ApiScope[] }> = [
  { name: 'Marketplace', scopes: ['products:read', 'stock:read', 'orders:read', 'orders:write'] },
  { name: 'Claude', scopes: ['products:read', 'stock:read', 'sales:read', 'orders:read'] },
];

export type ApiKeyView = {
  id: string;
  name: string;
  /** Début de la clé ; le reste n'est gardé nulle part. */
  prefix: string;
  branchName: string;
  scopes: ApiScope[];
  createdByName: string;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
};
export type NewApiKey = ApiKeyView & { key: string };

// ----- Outils prévenus par la caisse -----

export const WEBHOOK_EVENTS = {
  'order.changed': 'Commande reçue ou modifiée',
  'products.changed': 'Prix, fiche ou stock d’un article modifié',
} as const;
export type WebhookEvent = keyof typeof WEBHOOK_EVENTS;
export const WEBHOOK_EVENT_NAMES = Object.keys(WEBHOOK_EVENTS) as WebhookEvent[];

/** En-tête qui porte la clé de l'outil : « Authorization: Bearer clé » ou « X-Api-Key: clé ». */
export const TOOL_KEY_HEADERS = ['Authorization', 'X-Api-Key'] as const;
export type ToolKeyHeader = (typeof TOOL_KEY_HEADERS)[number];

export type WebhookView = {
  id: string;
  name: string;
  targetUrl: string;
  events: WebhookEvent[];
  keyHeader: ToolKeyHeader;
  hasToolKey: boolean;
  isActive: boolean;
  branchName: string;
};
/** Le secret de signature ne s'affiche qu'à sa création. */
export type NewWebhook = WebhookView & { signingSecret: string };

export type WebhookDeliveryView = {
  id: string;
  webhookName: string;
  event: WebhookEvent;
  status: MessageStatus;
  attempts: number;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
};

// ----- Claude -----

export type AssistantState = {
  hasKey: boolean;
  /** Questions par jour, au plus : chacune est facturée par Anthropic. */
  dailyLimit: number;
  usedToday: number;
};
export type AssistantTurn = { question: string; answer: string };
