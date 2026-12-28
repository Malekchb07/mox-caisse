/** Ventes sur pièces et crédit client : libellés et types communs au serveur et au back-office. */
import type { SupplierPaymentMethod } from './purchases';

export type SalesDocumentType =
  | 'quote'
  | 'order'
  | 'delivery'
  | 'return'
  | 'invoice'
  | 'credit_note'
  /** Part d'un ticket de caisse mise au compte du client, et sa reprise après un retour. */
  | 'account_sale'
  | 'account_refund';
export type SalesDocumentStatus = 'draft' | 'validated' | 'cancelled';
/** Pièces que l'on saisit ; les deux autres naissent en caisse. */
export const SALES_DOCUMENT_TYPES = [
  'quote',
  'order',
  'delivery',
  'return',
  'invoice',
  'credit_note',
] as const satisfies readonly SalesDocumentType[];
export type EditableSalesDocumentType = (typeof SALES_DOCUMENT_TYPES)[number];

export const SALES_DOCUMENT_LABELS: Record<SalesDocumentType, string> = {
  quote: 'Devis',
  order: 'Commande client',
  delivery: 'Bon de livraison',
  return: 'Bon de retour client',
  invoice: 'Facture',
  credit_note: 'Avoir',
  account_sale: 'Vente en compte',
  account_refund: 'Retour en compte',
};
export const SALES_DOCUMENT_PREFIXES: Record<EditableSalesDocumentType, string> = {
  quote: 'DV',
  order: 'CC',
  delivery: 'BL',
  return: 'RC',
  invoice: 'FC',
  credit_note: 'AV',
};
/** Pièces que l'on peut tirer d'une autre : chaque ligne garde le lien avec son origine. */
export const SALES_TRANSFORMATIONS: Record<
  SalesDocumentType,
  readonly EditableSalesDocumentType[]
> = {
  quote: ['order', 'delivery', 'invoice'],
  order: ['delivery', 'invoice'],
  delivery: ['invoice', 'return'],
  return: [],
  invoice: ['credit_note'],
  credit_note: [],
  account_sale: [],
  account_refund: [],
};
/** Ce que le client doit, et ce qui diminue sa dette. */
export const isCustomerDebit = (type: SalesDocumentType) =>
  type === 'invoice' || type === 'account_sale';
export const isCustomerCredit = (type: SalesDocumentType) =>
  type === 'credit_note' || type === 'account_refund';

export type SalesDocumentItemView = {
  id: string;
  productId: number | null;
  productName: string;
  unit: 'piece' | 'kg' | 'litre' | 'metre' | null;
  quantity: number;
  /** Hors taxes, avant remise. */
  unitPrice: number;
  discountRate: number;
  vatRate: number;
  lineTotal: number;
  vatAmount: number;
  movesStock: boolean;
  remaining: Partial<Record<EditableSalesDocumentType, number>>;
};
export type SalesDocumentLink = {
  id: string;
  type: SalesDocumentType;
  reference: string;
  status: SalesDocumentStatus;
};
/** Vendeur et client tels qu'ils étaient à la date de la pièce. */
export type SalesDocumentParties = {
  seller: {
    name: string;
    taxId: string | null;
    address: string | null;
    phone: string | null;
  };
  customer: {
    name: string;
    taxId: string | null;
    address: string | null;
    phone: string | null;
  };
  /** Mention de vente en suspension de taxe. */
  vatExemption: string | null;
};
export type SalesDocumentView = {
  id: string;
  type: SalesDocumentType;
  status: SalesDocumentStatus;
  reference: string;
  customer: { id: number; name: string };
  parties: SalesDocumentParties;
  branchName: string;
  warehouse: { id: string; name: string } | null;
  documentDay: string;
  /** Échéance d'une facture, validité d'un devis, livraison souhaitée d'une commande. */
  dueDay: string | null;
  /** Référence donnée par le client (son bon de commande…). */
  customerReference: string | null;
  note: string | null;
  /** Ticket de caisse d'où vient la pièce. */
  ticketNumber: string | null;
  totalHt: number;
  totalVat: number;
  stampDuty: number;
  totalTtc: number;
  vat: Array<{ rate: number; base: number; vat: number }>;
  /** Part déjà réglée (ou rendue) en caisse avec le ticket. */
  paidOnTicket: number;
  settled: number;
  open: number;
  createdByName: string;
  createdAt: string;
  cancelledByName: string | null;
  items: SalesDocumentItemView[];
  sources: SalesDocumentLink[];
  derived: SalesDocumentLink[];
  next: EditableSalesDocumentType[];
};

export type CustomerAccountView = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  taxId: string | null;
  paymentTermDays: number | null;
  /** Dette maximale acceptée ; null : pas de plafond. */
  creditLimit: number | null;
  /** Attestation de vente en suspension de TVA et dernier jour de validité. */
  vatExemptionRef: string | null;
  vatExemptionUntil: string | null;
  /** Jour où le client a accepté de recevoir des messages ; null : pas d’accord. */
  messagesConsentDay: string | null;
  note: string | null;
  isActive: boolean;
  /** Ce que le client nous doit ; négatif quand nous lui devons. */
  balance: number;
};

export type CustomerPriceKind = 'price' | 'discount';
export type CustomerPriceView = {
  id: string;
  productId: number | null;
  familyId: string | null;
  /** Nom de l'article ou de la famille ; null : tous les articles. */
  targetName: string | null;
  kind: CustomerPriceKind;
  /** Prix unitaire hors taxes, ou remise en pourcentage. */
  value: number;
  startDay: string | null;
  endDay: string | null;
};
/** Prix de vente d'un article pour un client, à une date. */
export type AgreedPrice = {
  productId: number;
  unitPrice: number;
  discountRate: number;
  agreed: boolean;
};

export type CustomerPaymentView = {
  id: string;
  type: 'payment' | 'refund';
  reference: string;
  customer: { id: number; name: string };
  day: string;
  method: SupplierPaymentMethod;
  amount: number;
  /** Retenue à la source gardée par le client, et numéro de son certificat. */
  withheld: number;
  withholdingReference: string | null;
  /** Part non imputée : acompte. */
  unallocated: number;
  bankReference: string | null;
  bankName: string | null;
  dueDay: string | null;
  clearedDay: string | null;
  note: string | null;
  status: 'active' | 'cancelled';
  createdByName: string;
  createdAt: string;
  cancelledByName: string | null;
  settlements: Array<{
    id: string;
    amount: number;
    document: { id: string; type: SalesDocumentType; reference: string };
  }>;
};

export type CustomerStatement = {
  customer: { id: number; name: string };
  from: string;
  to: string;
  opening: number;
  closing: number;
  entries: Array<{
    id: string;
    day: string;
    label: string;
    reference: string;
    /** Augmente ce que le client doit. */
    debit: number;
    credit: number;
    balance: number;
  }>;
};
export type CustomerSchedule = {
  today: string;
  documents: Array<{
    id: string;
    type: SalesDocumentType;
    reference: string;
    customer: { id: number; name: string; phone: string | null };
    dueDay: string;
    total: number;
    open: number;
    daysLate: number;
  }>;
  /** Chèques et traites reçus, pas encore encaissés par la banque. */
  instruments: Array<{
    id: string;
    reference: string;
    bankReference: string | null;
    bankName: string | null;
    method: SupplierPaymentMethod;
    customer: { id: number; name: string };
    dueDay: string;
    amount: number;
    daysLate: number;
  }>;
  totals: { open: number; overdue: number; next7Days: number; next30Days: number; instruments: number };
};
export type SalesVatReport = {
  from: string;
  to: string;
  rows: Array<{
    rate: number;
    invoicesBase: number;
    invoicesVat: number;
    creditsBase: number;
    creditsVat: number;
    netBase: number;
    netVat: number;
  }>;
  totalVat: number;
  stampDuty: number;
  /** Pièces tirées d'un ticket, déjà comptées dans le journal de caisse. */
  fromTickets: number;
};

const UNITS = [
  '', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze',
  'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf',
];
const TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'];

/** `final` : le nombre termine l'expression, donc « vingts » et « cents » prennent leur s. */
function belowThousand(value: number, final: boolean): string {
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  const words: string[] = [];
  if (hundreds > 0) {
    if (hundreds > 1) words.push(UNITS[hundreds]!);
    words.push(hundreds > 1 && rest === 0 && final ? 'cents' : 'cent');
  }
  if (rest > 0 && rest < 20) words.push(UNITS[rest]!);
  else if (rest >= 20) {
    const ten = Math.floor(rest / 10);
    const unit = rest - ten * 10 + (ten === 7 || ten === 9 ? 10 : 0);
    if (unit === 0) words.push(ten === 8 && final ? 'quatre-vingts' : TENS[ten]!);
    else if ((unit === 1 && ten < 8) || (unit === 11 && ten === 7)) {
      words.push(`${TENS[ten]} et ${UNITS[unit]}`);
    } else words.push(`${TENS[ten]}-${UNITS[unit]}`);
  }
  return words.join(' ');
}

export function numberInWords(value: number): string {
  if (value === 0) return 'zéro';
  const parts: string[] = [];
  let rest = value;
  for (const [size, name] of [[1_000_000_000, 'milliard'], [1_000_000, 'million']] as const) {
    const count = Math.floor(rest / size);
    if (count > 0) parts.push(`${belowThousand(count, true)} ${name}${count > 1 ? 's' : ''}`);
    rest %= size;
  }
  const thousands = Math.floor(rest / 1000);
  if (thousands > 0) parts.push(thousands === 1 ? 'mille' : `${belowThousand(thousands, false)} mille`);
  if (rest % 1000 > 0) parts.push(belowThousand(rest % 1000, true));
  return parts.join(' ');
}

/** « cent vingt dinars et cinq cents millimes », pour arrêter une facture. */
export function amountInWords(amount: number): string {
  const total = Math.round(Math.abs(amount) * 1000);
  const dinars = Math.floor(total / 1000);
  const millimes = total % 1000;
  const words = numberInWords(dinars);
  const link = /(million|milliard)s?$/.test(words) ? ' de' : '';
  return (
    `${words}${link} dinar${dinars > 1 ? 's' : ''}` +
    (millimes ? ` et ${numberInWords(millimes)} millime${millimes > 1 ? 's' : ''}` : '')
  );
}
