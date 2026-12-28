/** Achats et fournisseurs : libellés et calculs communs au serveur et au back-office. */

export type PurchaseType = 'order' | 'receipt' | 'invoice' | 'return' | 'credit_note';
export type PurchaseStatus = 'draft' | 'validated' | 'cancelled';

export const PURCHASE_TYPE_LABELS: Record<PurchaseType, string> = {
  order: 'Bon de commande',
  receipt: 'Bon de réception',
  invoice: 'Facture fournisseur',
  return: 'Bon de retour',
  credit_note: 'Avoir fournisseur',
};
export const PURCHASE_PREFIXES: Record<PurchaseType, string> = {
  order: 'CF',
  receipt: 'BR',
  invoice: 'FF',
  return: 'RF',
  credit_note: 'AF',
};
/** Pièces que l'on peut tirer d'une autre : chaque ligne garde le lien avec son origine. */
export const PURCHASE_TRANSFORMATIONS: Record<PurchaseType, readonly PurchaseType[]> = {
  order: ['receipt', 'invoice'],
  receipt: ['invoice', 'return'],
  invoice: ['return'],
  return: ['credit_note'],
  credit_note: [],
};

export type SupplierPaymentMethod = 'safe' | 'drawer' | 'check' | 'transfer' | 'card' | 'bill';
export const SUPPLIER_PAYMENT_LABELS: Record<SupplierPaymentMethod, string> = {
  safe: 'Espèces de la caisse centrale',
  drawer: 'Espèces du tiroir',
  check: 'Chèque',
  transfer: 'Virement',
  card: 'Carte bancaire',
  bill: 'Traite',
};

export const EXPENSE_CATEGORIES = [
  'Loyer',
  'Électricité et gaz',
  'Eau',
  'Téléphone et internet',
  'Transport',
  'Salaires et avances',
  'Entretien et réparations',
  'Fournitures',
  'Impôts et taxes',
  'Frais bancaires',
  'Divers',
] as const;

/** Taux du fonds de développement de la compétitivité, dû sur certains produits fabriqués. */
export const FODEC_RATE = 1;
/** Écart accepté entre notre calcul et le total imprimé par le fournisseur, en millimes. */
export const MAX_ROUNDING_MILLIMES = 100;

export type PurchaseAmountLine = {
  quantity: number;
  /** Prix unitaire hors taxes, avant remise, en dinars. */
  unitCost: number;
  /** Remise en pourcentage. */
  discountRate?: number;
  fodec?: boolean;
  vatRate: number;
};
export type PurchaseLineAmounts = { htMillimes: number; fodecMillimes: number; vatMillimes: number };

/**
 * Montants d'une pièce d'achat en millimes. La TVA est calculée par taux sur la base
 * totale, comme sur la facture papier, puis répartie : la somme des lignes est exacte.
 */
export function purchaseAmounts(
  lines: readonly PurchaseAmountLine[],
  extras: { stampMillimes?: number; roundingMillimes?: number } = {},
) {
  const seen = new Map<number, { base: number; vat: number }>();
  const amounts: PurchaseLineAmounts[] = lines.map((line) => {
    const gross = Math.round(
      (Math.round(line.unitCost * 1000) * Math.round(line.quantity * 1000)) / 1000,
    );
    const kept = 10_000 - Math.round((line.discountRate ?? 0) * 100);
    const htMillimes = Math.round((gross * kept) / 10_000);
    const fodecMillimes = line.fodec ? Math.round((htMillimes * FODEC_RATE) / 100) : 0;
    const group = seen.get(line.vatRate) ?? { base: 0, vat: 0 };
    const base = group.base + htMillimes + fodecMillimes;
    const vat = Math.round((base * line.vatRate) / 100);
    seen.set(line.vatRate, { base, vat });
    return { htMillimes, fodecMillimes, vatMillimes: vat - group.vat };
  });
  const sum = (key: keyof PurchaseLineAmounts) =>
    amounts.reduce((total, line) => total + line[key], 0);
  const htMillimes = sum('htMillimes');
  const fodecMillimes = sum('fodecMillimes');
  const vatMillimes = sum('vatMillimes');
  return {
    lines: amounts,
    htMillimes,
    fodecMillimes,
    vatMillimes,
    totalMillimes:
      htMillimes +
      fodecMillimes +
      vatMillimes +
      (extras.stampMillimes ?? 0) +
      (extras.roundingMillimes ?? 0),
    vat: [...seen]
      .sort(([left], [right]) => left - right)
      .map(([rate, group]) => ({ rate, baseMillimes: group.base, vatMillimes: group.vat })),
  };
}

export type FiscalPersonType = 'PM' | 'PP';

export type WithholdingOperation = {
  code: string;
  label: string;
  rate: number;
  /** Montant TTC à partir duquel la retenue est proposée ; 0 : toujours. */
  threshold: number;
};
/**
 * Opérations avec un bénéficiaire résident, telles que les liste l'administration
 * (cahier des charges TEJ, septembre 2026). Le propriétaire peut corriger taux et seuil.
 */
export const WITHHOLDING_OPERATIONS: readonly WithholdingOperation[] = [
  { code: 'RS7_000001', rate: 1.5, threshold: 1000, label: 'Marchandises, matériel et services : cas général' },
  { code: 'RS7_000002', rate: 1, threshold: 1000, label: 'Marchandises, matériel et services : société au taux d’IS visé par la retenue de 1 %' },
  { code: 'RS7_000003', rate: 0.5, threshold: 1000, label: 'Marchandises, matériel et services : IS à 10 % ou déduction des deux tiers' },
  { code: 'RS7_000006', rate: 0, threshold: 1000, label: 'Marchandises, matériel et services : fournisseur exonéré de retenue' },
  { code: 'RS2_000001', rate: 10, threshold: 0, label: 'Honoraires, commissions et courtages : forfait d’assiette' },
  { code: 'RS2_000002', rate: 3, threshold: 0, label: 'Honoraires : régime réel' },
  { code: 'RS2_000005', rate: 0, threshold: 0, label: 'Honoraires : bénéficiaire exonéré de retenue' },
  { code: 'RS1_000002', rate: 10, threshold: 0, label: 'Loyers' },
  { code: 'RS1_000001', rate: 5, threshold: 0, label: 'Loyers d’hôtels' },
];

export type PurchaseItemView = {
  id: string;
  productId: number | null;
  productName: string;
  unit: 'piece' | 'kg' | 'litre' | 'metre' | null;
  quantity: number;
  unitCost: number;
  discountRate: number;
  fodec: boolean;
  /** null : ancien achat saisi sans TVA. */
  vatRate: number | null;
  lineTotal: number;
  vatAmount: number;
  /** Quantité encore transformable vers chaque type de pièce permis. */
  remaining: Partial<Record<PurchaseType, number>>;
};
export type PurchaseLink = { id: string; type: PurchaseType; reference: string; status: PurchaseStatus };
export type PurchaseView = {
  id: string;
  type: PurchaseType;
  status: PurchaseStatus;
  reference: string;
  supplier: { id: string; name: string };
  branchName: string;
  warehouse: { id: string; name: string } | null;
  documentDay: string;
  dueDay: string | null;
  supplierReference: string | null;
  note: string | null;
  totalHt: number;
  totalFodec: number;
  totalVat: number;
  stampDuty: number;
  rounding: number;
  totalTtc: number;
  /** Facture ou avoir : montant déjà réglé ou imputé, et reste. */
  settled: number;
  open: number;
  createdByName: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelledByName: string | null;
  items: PurchaseItemView[];
  /** Pièces d'origine et pièces tirées de celle-ci. */
  sources: PurchaseLink[];
  derived: PurchaseLink[];
  /** Transformations encore possibles. */
  next: PurchaseType[];
};

export type SupplierView = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  taxId: string | null;
  personType: FiscalPersonType | null;
  nationalId: string | null;
  birthDay: string | null;
  activity: string | null;
  withholdingCode: string | null;
  paymentTermDays: number | null;
  note: string | null;
  isActive: boolean;
  /** Ce que nous devons ; négatif quand le fournisseur nous doit. */
  balance: number;
};

export type SettlementView = {
  id: string;
  amount: number;
  document: { id: string; type: PurchaseType; reference: string; supplierReference: string | null };
};
export type SupplierPaymentView = {
  id: string;
  type: 'payment' | 'refund';
  reference: string;
  supplier: { id: string; name: string };
  day: string;
  method: SupplierPaymentMethod;
  /** Montant réellement versé. */
  amount: number;
  withheld: number;
  /** Part non imputée : avance. */
  unallocated: number;
  bankReference: string | null;
  dueDay: string | null;
  clearedDay: string | null;
  note: string | null;
  status: 'active' | 'cancelled';
  createdByName: string;
  createdAt: string;
  cancelledByName: string | null;
  settlements: SettlementView[];
  certificate: { id: string; reference: string; rate: number; label: string } | null;
};

export type WithholdingLine = {
  documentId: string | null;
  documentReference: string | null;
  year: number;
  vatRate: number;
  htMillimes: number;
  vatMillimes: number;
  ttcMillimes: number;
  withheldMillimes: number;
};
export type PaymentPreview = {
  gross: number;
  withheld: number;
  net: number;
  advance: number;
  withholding: { code: string; label: string; rate: number; lines: WithholdingLine[] } | null;
  /** Explique pourquoi une retenue est proposée ou non. */
  explanation: string;
};

export type WithholdingCertificateView = {
  id: string;
  reference: string;
  day: string;
  supplierId: string;
  supplierName: string;
  paymentReference: string;
  code: string;
  label: string;
  rate: number;
  baseHt: number;
  baseVat: number;
  baseTtc: number;
  withheld: number;
  net: number;
  status: 'active' | 'cancelled';
  lines: WithholdingLine[];
  /** Fichiers TEJ où le certificat a été déclaré puis, le cas échéant, annulé. */
  deposited: boolean;
  cancellationDeposited: boolean;
};
export type TejPreview = {
  year: number;
  month: number;
  act: 0 | 1;
  fileName: string;
  added: number;
  cancelled: number;
  withheld: number;
  /** Informations manquantes ; le fichier n'est produit que quand la liste est vide. */
  problems: string[];
  xml: string | null;
  /** Empreinte du fichier, à renvoyer pour déclarer ce fichier-là comme déposé. */
  fingerprint: string | null;
  deposits: Array<{ id: string; fileName: string; act: number; createdAt: string; createdByName: string }>;
};
export type WithholdingSettings = {
  enabled: boolean;
  personType: FiscalPersonType | null;
  taxId: string | null;
  operations: Array<WithholdingOperation & { officialRate: number; officialThreshold: number }>;
};

export type SupplierStatement = {
  supplier: { id: string; name: string };
  from: string;
  to: string;
  opening: number;
  closing: number;
  entries: Array<{
    id: string;
    day: string;
    label: string;
    reference: string;
    /** Augmente ce que nous devons. */
    credit: number;
    /** Diminue ce que nous devons. */
    debit: number;
    balance: number;
  }>;
};
export type SupplierSchedule = {
  today: string;
  invoices: Array<{
    id: string;
    reference: string;
    supplierReference: string | null;
    supplier: { id: string; name: string };
    dueDay: string;
    total: number;
    open: number;
    daysLate: number;
  }>;
  /** Chèques et traites remis, pas encore débités. */
  instruments: Array<{
    id: string;
    reference: string;
    bankReference: string | null;
    method: SupplierPaymentMethod;
    supplier: { id: string; name: string };
    dueDay: string;
    amount: number;
    daysLate: number;
  }>;
  totals: { open: number; overdue: number; next7Days: number; next30Days: number; instruments: number };
};

export type ExpenseView = {
  id: string;
  reference: string;
  day: string;
  category: string;
  label: string;
  beneficiary: string | null;
  method: SupplierPaymentMethod;
  bankReference: string | null;
  amount: number;
  vatRate: number;
  vatAmount: number;
  note: string | null;
  status: 'active' | 'cancelled';
  createdByName: string;
  createdAt: string;
  cancelledByName: string | null;
};
export type PurchaseVatReport = {
  from: string;
  to: string;
  rows: Array<{
    rate: number;
    invoicesBase: number;
    invoicesVat: number;
    creditsBase: number;
    creditsVat: number;
    expensesBase: number;
    expensesVat: number;
    netBase: number;
    netVat: number;
  }>;
  totalVat: number;
};
