import type {
  CashCountLine,
  BusinessType,
  FiscalTicket,
  FiscalTicketRef,
  KitchenTicketEvent,
  ProductUnit,
  SaleEvent,
  SalePageEvent,
  SessionWorkspace,
  StockMovementEvent,
} from '@caisse/types';

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, '');
const API_BASE_URL =
  configuredApiUrl ||
  (typeof window === 'undefined'
    ? 'http://localhost:3000'
    : `${window.location.protocol}//${window.location.hostname}:3000`);

export type Product = {
  id: number;
  name: string;
  price: number;
  barcode: string;
  category: string | null;
  familyId?: string | null;
  unit: ProductUnit;
  /** Prix d'achat et coût moyen hors taxes : envoyés aux responsables seulement. */
  purchasePrice?: number | null;
  averageCost?: number | null;
  /** Quantité au magasin de l'utilisateur ; `totalStock` couvre tous les dépôts. */
  totalStock?: number | null;
  stock: number | null;
  lowStockThreshold: number;
  /** Taux de TVA (%) ; le prix est TTC. */
  taxRate: number;
  imageUrl: string | null;
};

export type ProductInput = Omit<Product, 'id' | 'imageUrl' | 'averageCost' | 'totalStock' | 'familyId'>;
export type ProductUpdateInput = Omit<ProductInput, 'stock'>;
export type StockMovement = StockMovementEvent;
export type StockAdjustmentInput = {
  quantity: number;
  reason: 'entry' | 'correction';
  expectedStock: number | null;
  note?: string;
};

export type Sale = SaleEvent;
export type KitchenTicket = KitchenTicketEvent;
export type CashSession = {
  id: string;
  register: { id: string; code: string; name: string };
  status: 'open' | 'closed';
  openingFloat: number;
  closingCash: number | null;
  expectedCash: number;
  difference: number | null;
  closingCount: CashCountLine[] | null;
  safeDeposit: number | null;
  openedAt: string;
  closedAt: string | null;
  openedBy: { id: string; firstName: string | null; lastName: string | null; email: string };
  summary: {
    payments: Array<{ method: string; label: string; count: number; amount: number }>;
    cashRefunds: { count: number; amount: number };
  } | null;
  movements: Array<{
    id: string;
    type: 'cash_in' | 'cash_out';
    amount: number;
    reason: string;
    note: string | null;
    createdAt: string;
  }>;
};
export type Supplier = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
};
export type Purchase = {
  id: string;
  status: 'draft' | 'received' | 'cancelled';
  totalAmount: number;
  createdAt: string;
  receivedAt: string | null;
  supplier: { id: string; name: string };
  items: Array<{
    id: string;
    productId: number;
    productName: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
  }>;
};
export type SaleQuery = {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  paymentMethod?: SaleEvent['paymentMethod'];
  status?: SaleEvent['status'];
};

export type LoginResponse = {
  accessToken: string;
  refreshToken: string;
  workspace: SessionWorkspace;
};

export type AdminRole = {
  id: string;
  companyId: string;
  code: string;
  name: string;
  description: string | null;
  userCount: number;
  permissions: Array<{ id: string; code: string; description: string | null }>;
};

export type AdminUser = {
  id: string;
  companyId: string;
  defaultBranchId: string | null;
  defaultBranch: { id: string; name: string } | null;
  email: string;
  firstName: string | null;
  lastName: string | null;
  roles: Array<{ id: string; code: string; name: string }>;
  createdAt: string;
  updatedAt: string;
};

export type AdminBranch = {
  id: string;
  companyId: string;
  name: string;
  businessType: BusinessType | null;
  address?: string | null;
  fiscalModuleId?: string | null;
  cashRegisterId?: string | null;
  receiptPrinterHost?: string | null;
};

export type AdminCompany = {
  id: string;
  code: string | null;
  name: string;
  businessType: BusinessType;
  legalName?: string | null;
  tradeName?: string | null;
  taxId?: string | null;
  address?: string | null;
  phone?: string | null;
};

export type FiscalIdentityInput = {
  legalName?: string | null;
  tradeName?: string | null;
  taxId?: string | null;
  address?: string | null;
  phone?: string | null;
};

export type FiscalDeviceInput = {
  address?: string | null;
  fiscalModuleId?: string | null;
  cashRegisterId?: string | null;
  receiptPrinterHost?: string | null;
};

export type TaxBreakdownEntry = {
  rate: number;
  ttcMillimes: number;
  htMillimes: number;
  taxMillimes: number;
};

export type PaymentBreakdownEntry = {
  method: string;
  /** Nom du mode ; absent des rapports antérieurs au paiement mixte. */
  label?: string;
  salesMillimes: number;
  refundsMillimes: number;
  netMillimes: number;
};

export type FiscalReportSummary = {
  firstSequence: number | null;
  lastSequence: number | null;
  recordCount: number;
  saleCount: number;
  refundCount: number;
  copyCount: number;
  trainingCount: number;
  trainingTtcMillimes: number;
  salesTtcMillimes: number;
  refundsTtcMillimes: number;
  netTtcMillimes: number;
  netHtMillimes: number;
  netTaxMillimes: number;
  taxBreakdown: TaxBreakdownEntry[];
  paymentBreakdown: PaymentBreakdownEntry[];
  /** Absent des clôtures antérieures à la ventilation par utilisateur. */
  userBreakdown?: UserBreakdownEntry[];
  grandTotalMillimes: string;
};

export type UserBreakdownEntry = {
  userId: string | null;
  name: string;
  saleCount: number;
  refundCount: number;
  copyCount: number;
  trainingCount: number;
  salesMillimes: number;
  refundsMillimes: number;
  netMillimes: number;
  payments: Record<string, number>;
};

export type FiscalXReport = Omit<FiscalReportSummary, 'firstSequence' | 'lastSequence'> & {
  firstSequence: number | null;
  lastSequence: number | null;
  generatedAt: string;
  businessDate: string;
  registerId: string | null;
  oldestUnclosedAt: string | null;
  registerBreakdown: Array<{
    registerId: string;
    code: string;
    name: string;
    isActive: boolean;
    recordCount: number;
    firstSequence: number | null;
    lastSequence: number | null;
    netTtcMillimes: number;
    paymentBreakdown: PaymentBreakdownEntry[];
    oldestUnclosedAt: string | null;
  }>;
};

export type FiscalClosure = FiscalReportSummary & {
  id: string;
  registerId: string;
  number: number;
  businessDate: string;
  closedById: string;
  hash: string;
  previousHash: string;
  transmissionStatus: string;
  createdAt: string;
};

export type FiscalComplianceStatus = {
  compliant: boolean;
  checks: Array<{ code: string; ok: boolean; label: string }>;
  lastSequence: number | null;
  grandTotalMillimes: string;
  registers: Array<{
    id: string;
    code: string;
    name: string;
    fiscalModuleId: string | null;
    lastSequence: number;
    grandTotalMillimes: string;
    lastClosureNumber: number | null;
    lastClosureDate: string | null;
    oldestUnclosedAt: string | null;
  }>;
  lastClosure: { number: number; businessDate: string; createdAt: string } | null;
  oldestUnclosedAt: string | null;
  pendingTransmissions: number;
  transmissionGateway: string | null;
};

export type FiscalRecordRow = {
  id: string;
  registerId: string;
  ticketNumber: string;
  sequence: number;
  operationType: 'sale' | 'refund' | 'training';
  ticketType: 'normal' | 'copy' | 'proforma';
  saleId: string | null;
  operationAt: string;
  createdAt: string;
  totalTtcMillimes: number;
  totalTaxMillimes: number;
  paymentMethod: string | null;
  hash: string;
  closureId: string | null;
  transmissionStatus: string;
};

export type FiscalVerification = {
  valid: boolean;
  checkedRecords: number;
  checkedClosures: number;
  lastSequence: number;
  anomalies: Array<{ kind: string; sequence?: number; number?: number; detail: string }>;
  verifiedAt: string;
};

export type FiscalAuditEvent = {
  id: string;
  type: string;
  severity: 'info' | 'warning' | 'alarm';
  userId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
};

export type AdminPermission = { id: string; code: string; description: string | null };

// ---------------------------------------------------------------------------
// Caisse de ce poste : chaque PC ou tablette est rattaché à une caisse de
// l'établissement (journal, tiroir et clôture Z propres à la caisse).
// ---------------------------------------------------------------------------

let activeRegisterId: string | null = null;

export function setActiveRegisterId(id: string | null) {
  activeRegisterId = id;
}

export function getActiveRegisterId() {
  return activeRegisterId;
}

export const registerStorageKey = (branchId: string) => `caisse.register.${branchId}`;

async function apiFetch(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(activeRegisterId ? { 'X-Cash-Register-Id': activeRegisterId } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new Error(`Backend injoignable à ${API_BASE_URL}. Vérifiez que le serveur est démarré.`);
  }

  if (!response.ok) {
    const body = await response.text();
    let message = '';
    try {
      const parsed = JSON.parse(body) as { message?: string | string[] };
      message = Array.isArray(parsed.message) ? parsed.message.join(', ') : (parsed.message ?? '');
    } catch {
      message = body;
    }
    throw new Error(message || `Erreur API (${response.status})`);
  }

  return response;
}

/** Téléchargement d'un fichier produit par le serveur. */
export async function apiBlob(path: string, token: string): Promise<Blob> {
  return (await apiFetch(path, token)).blob();
}

export async function apiRequest<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const response = await apiFetch(path, token, init);
  if (response.status === 204) return undefined as T;
  // Une réponse « null » (ex. aucun tiroir ouvert) arrive avec un corps vide.
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export async function loginToBackend(email: string, password: string): Promise<LoginResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, channel: 'web' }),
    });
  } catch {
    throw new Error(`Backend injoignable à ${API_BASE_URL}. Vérifiez que le serveur est démarré.`);
  }

  if (!response.ok) {
    const body = await response.text();
    let message = '';
    try {
      const parsed = JSON.parse(body) as { message?: string | string[] };
      message = Array.isArray(parsed.message) ? parsed.message.join(', ') : (parsed.message ?? '');
    } catch {
      message = body;
    }
    throw new Error(message || 'Identifiants invalides.');
  }

  return response.json() as Promise<LoginResponse>;
}

export class SessionExpiredError extends Error {}

/** Renouvelle le jeton d'accès (15 min) à partir du jeton de rafraîchissement (7 jours). */
export async function refreshSession(
  refreshToken: string,
): Promise<{ accessToken: string; workspace: SessionWorkspace }> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken, channel: 'web' }),
    });
  } catch {
    throw new Error(`Backend injoignable à ${API_BASE_URL}.`);
  }
  if (response.status === 401) throw new SessionExpiredError('Session expirée.');
  if (!response.ok) throw new Error(`Erreur API (${response.status})`);
  return response.json() as Promise<{ accessToken: string; workspace: SessionWorkspace }>;
}

export const getProducts = (token: string) => apiRequest<Product[]>('/products', token);

export const getKitchenTickets = (token: string) =>
  apiRequest<KitchenTicket[]>('/hospitality/kitchen-tickets', token);

export const getCurrentCashSession = (token: string) =>
  apiRequest<CashSession | null>('/cash-register/current', token);

export const getCashSessions = (token: string) =>
  apiRequest<CashSession[]>('/cash-register/sessions', token);

export const openCashSession = (token: string, openingFloat: number) =>
  apiRequest<CashSession>('/cash-register/sessions', token, {
    method: 'POST',
    body: JSON.stringify({ openingFloat }),
  });

export const createCashMovement = (
  token: string,
  sessionId: string,
  movement: { type: 'cash_in' | 'cash_out'; amount: number; reason: string },
) =>
  apiRequest<CashSession>(
    `/cash-register/sessions/${encodeURIComponent(sessionId)}/movements`,
    token,
    {
      method: 'POST',
      body: JSON.stringify(movement),
    },
  );

export const closeCashSession = (
  token: string,
  sessionId: string,
  input: { closingCash?: number; count?: CashCountLine[]; safeDeposit?: number },
) =>
  apiRequest<CashSession>(`/cash-register/sessions/${encodeURIComponent(sessionId)}/close`, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const getSuppliers = (token: string) => apiRequest<Supplier[]>('/suppliers', token);

export const createSupplier = (
  token: string,
  supplier: { name: string; phone?: string; email?: string; address?: string },
) =>
  apiRequest<Supplier>('/suppliers', token, {
    method: 'POST',
    body: JSON.stringify(supplier),
  });

export const getPurchases = (token: string) => apiRequest<Purchase[]>('/purchases', token);

export const createPurchase = (
  token: string,
  purchase: {
    supplierId: string;
    items: Array<{ productId: number; quantity: number; unitCost: number }>;
  },
) =>
  apiRequest<Purchase>('/purchases', token, {
    method: 'POST',
    body: JSON.stringify(purchase),
  });

export const receivePurchase = (token: string, purchaseId: string) =>
  apiRequest<Purchase>(`/purchases/${encodeURIComponent(purchaseId)}/receive`, token, {
    method: 'POST',
  });

export const updateKitchenTicket = (
  token: string,
  ticketId: string,
  status: 'preparing' | 'ready',
) =>
  apiRequest<KitchenTicket>(`/hospitality/kitchen-tickets/${encodeURIComponent(ticketId)}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });

export const createProduct = (token: string, product: ProductInput) =>
  apiRequest<Product>('/products', token, { method: 'POST', body: JSON.stringify(product) });

export const updateProduct = (token: string, id: number, product: ProductUpdateInput) =>
  apiRequest<Product>(`/products/${id}`, token, { method: 'PATCH', body: JSON.stringify(product) });

export const getInventoryAlerts = (token: string) =>
  apiRequest<Product[]>('/inventory/alerts', token);

export const getStockMovements = (token: string, productId?: number) =>
  apiRequest<StockMovement[]>(
    `/inventory/movements${productId === undefined ? '' : `?productId=${encodeURIComponent(productId)}`}`,
    token,
  );

export const adjustProductStock = (
  token: string,
  productId: number,
  adjustment: StockAdjustmentInput,
) =>
  apiRequest<Product>(`/inventory/products/${productId}/adjustments`, token, {
    method: 'POST',
    body: JSON.stringify(adjustment),
  });

export const deleteProduct = (token: string, id: number) =>
  apiRequest<{ deleted: boolean }>(`/products/${id}`, token, { method: 'DELETE' });

export const uploadProductImage = (token: string, id: number, image: File) => {
  const body = new FormData();
  body.append('image', image);
  return apiRequest<Product>(`/products/${id}/image`, token, { method: 'POST', body });
};

export const deleteProductImage = (token: string, id: number) =>
  apiRequest<Product>(`/products/${id}/image`, token, { method: 'DELETE' });

export async function getSalesPage(token: string, query: SaleQuery): Promise<SalePageEvent> {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value));
  });
  return apiRequest<SalePageEvent>(`/sales?${params.toString()}`, token);
}

export async function getSales(token: string): Promise<Sale[]> {
  const allSales: Sale[] = [];
  let page = 1;
  let totalPages = 1;
  do {
    const result = await getSalesPage(token, { page, pageSize: 100 });
    allSales.push(...result.items);
    totalPages = result.totalPages;
    page += 1;
  } while (page <= totalPages);
  return allSales;
}

export type RefundInput = {
  id: string;
  reason: string;
  lines: Array<{ itemId: string; quantity: number; restock: boolean }>;
  paymentCode?: string;
};
export const refundSale = (token: string, id: string, input: RefundInput) =>
  apiRequest<Sale>(`/sales/${encodeURIComponent(id)}/refunds`, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const getAdminUsers = (token: string) => apiRequest<AdminUser[]>('/users', token);
export const createAdminUser = (
  token: string,
  input: {
    email: string;
    password: string;
    firstName?: string;
    lastName?: string;
    defaultBranchId?: string;
    roleCodes: string[];
  },
) => apiRequest<AdminUser>('/users', token, { method: 'POST', body: JSON.stringify(input) });
export const updateAdminUser = (
  token: string,
  id: string,
  input: Partial<{
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    defaultBranchId: string | null;
    roleCodes: string[];
  }>,
) =>
  apiRequest<AdminUser>(`/users/${encodeURIComponent(id)}`, token, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
export const deleteAdminUser = (token: string, id: string) =>
  apiRequest<{ deleted: boolean }>(`/users/${encodeURIComponent(id)}`, token, {
    method: 'DELETE',
  });
export const getAdminRoles = (token: string) => apiRequest<AdminRole[]>('/roles', token);
export const getAdminPermissions = (token: string) =>
  apiRequest<AdminPermission[]>('/permissions', token);
export const getAdminBranches = (token: string) => apiRequest<AdminBranch[]>('/branches', token);
export const createAdminBranch = (
  token: string,
  input: { name: string; businessType?: BusinessType },
) => apiRequest<AdminBranch>('/branches', token, { method: 'POST', body: JSON.stringify(input) });
export const getAdminCompany = (token: string) =>
  apiRequest<AdminCompany>('/companies/current', token);
export const updateAdminCompany = (
  token: string,
  input: { name?: string; businessType?: BusinessType },
) =>
  apiRequest<AdminCompany>('/companies/current', token, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export function getProductImageUrl(imageUrl: string | null): string | undefined {
  if (!imageUrl) return undefined;
  return /^https?:\/\//i.test(imageUrl)
    ? imageUrl
    : `${API_BASE_URL}${imageUrl.startsWith('/') ? '' : '/'}${imageUrl}`;
}

export const updateFiscalIdentity = (token: string, input: FiscalIdentityInput) =>
  apiRequest<AdminCompany>('/companies/current', token, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const updateBranchFiscalDevice = (token: string, branchId: string, input: FiscalDeviceInput) =>
  apiRequest<AdminBranch>(`/branches/${branchId}`, token, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });

export const getFiscalStatus = (token: string) =>
  apiRequest<FiscalComplianceStatus>('/fiscal/status', token);
export const getFiscalXReport = (token: string, registerId?: string | null) =>
  apiRequest<FiscalXReport>(
    `/fiscal/reports/x${registerId ? `?registerId=${encodeURIComponent(registerId)}` : ''}`,
    token,
  );
export const getFiscalClosures = (token: string) =>
  apiRequest<FiscalClosure[]>('/fiscal/closures', token);
export const getFiscalClosure = (token: string, id: string) =>
  apiRequest<FiscalClosure>(`/fiscal/closures/${id}`, token);
/** Clôture Z d'une caisse précise. */
export const closeFiscalDay = (token: string, registerId: string) =>
  apiRequest<FiscalClosure>(`/fiscal/closures?registerId=${encodeURIComponent(registerId)}`, token, {
    method: 'POST',
  });

export type CashRegisterInfo = {
  id: string;
  branchId: string;
  code: string;
  name: string;
  fiscalModuleId: string | null;
  isActive: boolean;
  createdAt: string;
};
export const getCashRegisters = (token: string) => apiRequest<CashRegisterInfo[]>('/fiscal/registers', token);
export const createCashRegister = (
  token: string,
  input: { code: string; name: string; fiscalModuleId?: string | null },
) => apiRequest<CashRegisterInfo>('/fiscal/registers', token, { method: 'POST', body: JSON.stringify(input) });
export const updateCashRegister = (
  token: string,
  id: string,
  input: { code?: string; name?: string; fiscalModuleId?: string | null; isActive?: boolean },
) =>
  apiRequest<CashRegisterInfo>(`/fiscal/registers/${encodeURIComponent(id)}`, token, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
export const verifyFiscalChain = (token: string) =>
  apiRequest<FiscalVerification>('/fiscal/verify', token, { method: 'POST' });
export type FiscalTransmissionOverview = {
  configured: boolean;
  gateway: string | null;
  records: Record<string, number>;
  closures: Record<string, number>;
  oldestPending: { sequence: number; createdAt: string; error: string | null; nextAttemptAt: string | null } | null;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  outageStartedAt: string | null;
  outageDaysThisYear: number;
  maxOutageDaysPerYear: number;
  recentOutages: Array<{
    registerName: string | null;
    startedAt: string;
    endedAt: string | null;
    lastError: string | null;
  }>;
  rejected: Array<{
    id: string;
    registerId: string;
    registerName: string | null;
    sequence: number;
    ticketNumber: string;
    transmissionError: string | null;
  }>;
  registers: Array<{
    registerId: string;
    name: string;
    code: string;
    records: Record<string, number>;
    lastSuccessAt: string | null;
    lastError: string | null;
    outageStartedAt: string | null;
    outageDaysThisYear: number;
  }>;
};
export const getFiscalTransmissions = (token: string) =>
  apiRequest<FiscalTransmissionOverview>('/fiscal/transmissions', token);
export const processFiscalTransmissions = (token: string) =>
  apiRequest<{ transmitted: number; failed: number; rejected: number }>('/fiscal/transmissions/process', token, {
    method: 'POST',
  });
export const requeueFiscalTransmissions = (token: string) =>
  apiRequest<{ records: number; closures: number }>('/fiscal/transmissions/requeue', token, { method: 'POST' });
export const getFiscalAudit = (token: string) =>
  apiRequest<FiscalAuditEvent[]>('/fiscal/audit', token);
export const getFiscalRecords = (token: string, page = 1) =>
  apiRequest<{ items: FiscalRecordRow[]; total: number; page: number; pageSize: number }>(
    `/fiscal/records?page=${page}&pageSize=50`,
    token,
  );
export const getFiscalTicket = (token: string, recordId: string, width = 48) =>
  apiRequest<FiscalTicket>(`/fiscal/records/${recordId}/ticket?width=${width}`, token);
export const createFiscalCopy = (token: string, recordId: string) =>
  apiRequest<FiscalTicketRef>(`/fiscal/records/${recordId}/copies`, token, { method: 'POST' });
export const printFiscalTicketOnNetwork = (token: string, recordId: string) =>
  apiRequest<{ printed: boolean }>(`/fiscal/records/${recordId}/print`, token, { method: 'POST' });

export function formatMillimes(millimes: number | string): string {
  const value = typeof millimes === 'string' ? Number(millimes) : millimes;
  return `${(value / 1000).toLocaleString('fr-TN', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })} TND`;
}
