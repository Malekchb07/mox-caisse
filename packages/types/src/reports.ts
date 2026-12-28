import type { ProductUnit } from './index';

/** Rapports de gestion. Tous les montants sont en millimes entiers. */
export const SALES_REPORT_GROUPS = ['product', 'family', 'user', 'register', 'hour', 'day'] as const;
export type SalesReportGroup = (typeof SALES_REPORT_GROUPS)[number];

/**
 * `operation` : date de la vente en caisse. `closure` : journée des clôtures Z, dont
 * les totaux sont exactement ceux du rapport.
 */
export const REPORT_BASES = ['operation', 'closure'] as const;
export type ReportBasis = (typeof REPORT_BASES)[number];

/** `previous` : période de même durée juste avant. `year` : mêmes dates un an plus tôt. */
export const REPORT_COMPARISONS = ['previous', 'year'] as const;
export type ReportComparison = (typeof REPORT_COMPARISONS)[number];

export type SalesReportAmounts = {
  saleCount: number;
  refundCount: number;
  salesMillimes: number;
  refundsMillimes: number;
  netMillimes: number;
  htMillimes: number;
  taxMillimes: number;
  /** Coût hors taxes des articles dont le coût est connu. */
  costMillimes: number;
  /** Marge hors taxes sur ces mêmes articles (null : aucun coût connu). */
  marginMillimes: number | null;
  /** Marge en pourcentage du chiffre hors taxes de ces articles. */
  marginRate: number | null;
  /** Part du chiffre hors taxes vendue sans coût connu, absente de la marge. */
  uncostedHtMillimes: number;
};

export type SalesReportRow = SalesReportAmounts & {
  key: string;
  label: string;
  /** Renseignés pour les articles seulement. */
  unit?: ProductUnit;
  quantity?: number;
  /** Net TTC de la période de comparaison. */
  comparedMillimes?: number;
};

export type SalesReport = {
  from: string;
  to: string;
  basis: ReportBasis;
  groupBy: SalesReportGroup;
  totals: SalesReportAmounts;
  rows: SalesReportRow[];
  payments: Array<{ code: string; label: string; netMillimes: number }>;
  comparison: { from: string; to: string; totals: SalesReportAmounts } | null;
  /** Contrôle avec les clôtures Z (base `closure`). */
  closures: {
    count: number;
    netTtcMillimes: number;
    netHtMillimes: number;
    netTaxMillimes: number;
    matches: boolean;
  } | null;
  /** Ventes antérieures au journal fiscal, absentes des totaux. */
  outsideJournal: { count: number; amountMillimes: number };
};

export type RefundsReport = {
  totalMillimes: number;
  rows: Array<{
    id: string;
    at: string;
    ticketNumber: string;
    originalTicketNumber: string | null;
    registerName: string;
    userName: string;
    customerName: string | null;
    reason: string | null;
    items: string;
    amountMillimes: number;
  }>;
};

export type VatAmounts = {
  rate: number;
  salesTtcMillimes: number;
  refundsTtcMillimes: number;
  htMillimes: number;
  taxMillimes: number;
};
export type VatReport = {
  rows: Array<VatAmounts & { day: string }>;
  totals: VatAmounts[];
};

export type StockValueReport = {
  /** Jour demandé, stock en fin de journée (null : maintenant). */
  date: string | null;
  totalCostMillimes: number;
  totalSaleMillimes: number;
  withoutCost: number;
  rows: Array<{
    productId: number;
    name: string;
    barcode: string;
    family: string | null;
    unit: ProductUnit;
    quantity: number;
    unitCost: number | null;
    costMillimes: number | null;
    /** Valeur au prix de vente TTC actuel. */
    saleMillimes: number;
  }>;
};
