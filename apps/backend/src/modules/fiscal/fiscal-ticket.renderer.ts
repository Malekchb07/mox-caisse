import { formatMillimes, lineTotalMillimes } from './fiscal.math';

/** Contenu canonique d'un ticket, tel qu'il est chaîné dans le journal fiscal. */
export type FiscalTicketPayload = {
  version: 1;
  ticketNumber: string;
  sequence: number;
  operationType: 'sale' | 'refund' | 'training';
  ticketType: 'normal' | 'copy' | 'proforma';
  operationAt: string;
  recordedAt: string;
  company: {
    legalName: string | null;
    tradeName: string | null;
    taxId: string | null;
    address: string | null;
    phone: string | null;
  };
  branch: { id: string; name: string; address: string | null };
  fiscalModuleId: string | null;
  cashRegisterId: string | null;
  /** Nom de la caisse (absent des tickets antérieurs au multi-caisse). */
  cashRegisterName?: string | null;
  saleId: string | null;
  refundId: string | null;
  originalTicketNumber: string | null;
  cashierId: string | null;
  customerName: string | null;
  reason: string | null;
  lines: Array<{
    name: string;
    quantity: number;
    /** Unité de mesure, absente pour une vente à la pièce. */
    unit?: string;
    taxRate: number;
    unitPriceHtMillimes: number;
    unitPriceTtcMillimes: number;
    netTtcMillimes: number;
    /** Présent quand il diffère de prix × quantité (retours successifs d'une pesée). */
    grossTtcMillimes?: number;
  }>;
  grossTtcMillimes: number;
  discountMillimes: number;
  totalTtcMillimes: number;
  totalHtMillimes: number;
  totalTaxMillimes: number;
  taxBreakdown: Array<{ rate: number; ttcMillimes: number; htMillimes: number; taxMillimes: number }>;
  payment: {
    method: string | null;
    amountPaidMillimes: number | null;
    changeMillimes: number | null;
    /** Détail par mode de paiement (absent des tickets antérieurs au paiement mixte). */
    parts?: FiscalPaymentPart[];
  };
};

export type FiscalPaymentPart = {
  method: string;
  label: string;
  kind: string;
  amountMillimes: number;
  reference?: string;
};

const UNIT_SYMBOLS: Record<string, string> = { kg: 'kg', litre: 'L', metre: 'm' };

function formatQuantity(quantity: number, unit?: string): string {
  const symbol = unit ? UNIT_SYMBOLS[unit] : undefined;
  return symbol ? `${quantity.toFixed(3)} ${symbol}` : String(quantity);
}

const OPERATION_LABELS: Record<FiscalTicketPayload['operationType'], string> = {
  sale: 'VENTE',
  refund: 'REMBOURSEMENT',
  training: 'FORMATION - SANS VALEUR FISCALE',
};

const TICKET_TYPE_LABELS: Record<FiscalTicketPayload['ticketType'], string> = {
  normal: 'ORIGINAL',
  copy: 'COPIE',
  proforma: 'PRO-FORMA - NON FISCAL',
};

const PAYMENT_LABELS: Record<string, string> = {
  cash: 'Espèces',
  card: 'Carte bancaire',
  mobile: 'Paiement mobile',
};

/** Centre le texte et le replie sur plusieurs lignes au lieu de le tronquer. */
function center(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= width) {
      current = candidate;
      continue;
    }
    if (current) lines.push(current);
    let rest = word;
    while (rest.length > width) {
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    current = rest;
  }
  if (current) lines.push(current);
  return lines.map((line) => {
    const padding = Math.max(0, Math.floor((width - line.length) / 2));
    return `${' '.repeat(padding)}${line}`;
  });
}

function justify(left: string, right: string, width: number): string {
  const available = Math.max(1, width - right.length - 1);
  const leftPart = left.length > available ? left.slice(0, available) : left;
  return `${leftPart}${' '.repeat(width - leftPart.length - right.length)}${right}`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
  return parts.replace(',', '');
}

/** Rend le ticket en lignes de texte à largeur fixe (48 colonnes = 80 mm, 32 = 58 mm). */
export function renderTicketLines(
  payload: FiscalTicketPayload,
  hash: string,
  width = 48,
): string[] {
  const separator = '-'.repeat(width);
  const lines: string[] = [];
  const title = payload.company.tradeName || payload.company.legalName || payload.branch.name;
  lines.push(...center(title.toUpperCase(), width));
  if (payload.company.legalName && payload.company.legalName !== title) {
    lines.push(...center(payload.company.legalName, width));
  }
  if (payload.branch.address || payload.company.address) {
    lines.push(...center((payload.branch.address || payload.company.address) as string, width));
  }
  if (payload.company.phone) lines.push(...center(`Tél : ${payload.company.phone}`, width));
  lines.push(...center(`MF : ${payload.company.taxId ?? 'NON RENSEIGNÉ'}`, width));
  lines.push(separator);
  lines.push(...center(`${OPERATION_LABELS[payload.operationType]} - ${TICKET_TYPE_LABELS[payload.ticketType]}`, width));
  lines.push(justify('Ticket N°', payload.ticketNumber, width));
  if (payload.originalTicketNumber) {
    lines.push(justify('Ticket d’origine', payload.originalTicketNumber, width));
  }
  lines.push(justify('Date', formatDate(payload.operationAt), width));
  if (payload.operationAt.slice(0, 16) !== payload.recordedAt.slice(0, 16)) {
    lines.push(justify('Enregistré le', formatDate(payload.recordedAt), width));
  }
  lines.push(justify('Module fiscal', payload.fiscalModuleId ?? 'NON HOMOLOGUÉ', width));
  const registerLabel =
    [payload.cashRegisterName, payload.cashRegisterId].filter(Boolean).join(' · ') || payload.branch.name;
  if ('Caisse '.length + registerLabel.length <= width) {
    lines.push(justify('Caisse', registerLabel, width));
  } else {
    // Papier étroit : numéro de série sur la ligne « Caisse », nom en dessous.
    lines.push(justify('Caisse', payload.cashRegisterId ?? '', width));
    if (payload.cashRegisterName) lines.push(justify('', payload.cashRegisterName.slice(0, width), width));
  }
  if (payload.cashierId) lines.push(justify('Agent', payload.cashierId.slice(0, 8), width));
  if (payload.customerName) lines.push(justify('Client', payload.customerName, width));
  if (payload.reason) lines.push(`Motif : ${payload.reason}`.slice(0, width));
  lines.push(separator);
  lines.push(justify('Article', 'Total TTC', width));
  for (const line of payload.lines) {
    lines.push(line.name.slice(0, width));
    const total = formatMillimes(
      line.grossTtcMillimes ?? lineTotalMillimes(line.unitPriceTtcMillimes, line.quantity),
    );
    const price = `  ${formatQuantity(line.quantity, line.unit)} x ${formatMillimes(line.unitPriceHtMillimes)} HT`;
    const rate = `(TVA ${line.taxRate}%)`;
    if (`${price} ${rate} ${total}`.length <= width) {
      lines.push(justify(`${price} ${rate}`, total, width));
    } else {
      // Papier étroit : le taux passe à la ligne plutôt que d'être coupé.
      lines.push(price.slice(0, width), justify(`  ${rate}`, total, width));
    }
  }
  lines.push(separator);
  if (payload.discountMillimes > 0) {
    lines.push(justify('Sous-total TTC', formatMillimes(payload.grossTtcMillimes), width));
    lines.push(justify('Remise', `-${formatMillimes(payload.discountMillimes)}`, width));
  }
  lines.push(justify('Total HT', formatMillimes(payload.totalHtMillimes), width));
  for (const entry of payload.taxBreakdown) {
    lines.push(
      justify(
        `TVA ${entry.rate}% sur ${formatMillimes(entry.htMillimes)}`,
        formatMillimes(entry.taxMillimes),
        width,
      ),
    );
  }
  lines.push(justify('TOTAL TTC (TND)', formatMillimes(payload.totalTtcMillimes), width));
  lines.push(separator);
  const parts = payload.payment.parts ?? [];
  if (parts.length > 1) {
    lines.push(payload.operationType === 'refund' ? 'Remboursé en' : 'Payé en');
    for (const part of parts) {
      lines.push(justify(`  ${part.label}`, formatMillimes(part.amountMillimes), width));
    }
  } else {
    const method = payload.payment.method;
    lines.push(
      justify(
        'Paiement',
        parts[0]?.label ?? (method ? (PAYMENT_LABELS[method] ?? method) : '-'),
        width,
      ),
    );
  }
  for (const part of parts) {
    if (part.reference) lines.push(`Réf. ${part.label} : ${part.reference}`.slice(0, width));
  }
  if (payload.payment.amountPaidMillimes !== null) {
    lines.push(
      justify(
        parts.length > 1 ? 'Espèces reçues' : 'Montant payé',
        formatMillimes(payload.payment.amountPaidMillimes),
        width,
      ),
    );
  }
  if (payload.payment.changeMillimes !== null) {
    lines.push(justify('Montant rendu', formatMillimes(payload.payment.changeMillimes), width));
  }
  lines.push(separator);
  lines.push(...center(`Empreinte ${hash.slice(0, 16).toUpperCase()}`, width));
  if (payload.operationType === 'training') {
    lines.push(...center('*** SANS VALEUR FISCALE ***', width));
  }
  if (!payload.fiscalModuleId) {
    lines.push(...center('Caisse en attente d’homologation NACEF', width));
  }
  lines.push(...center('Merci de votre visite', width));
  return lines;
}

const ESC = 0x1b;
const GS = 0x1d;

function encodeLatin1(text: string): Buffer {
  // Les imprimantes thermiques sont configurées en page de codes WPC1252 (ESC t 16).
  const normalized = text
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-');
  return Buffer.from(normalized.replace(/[^\x00-\xff]/g, '?'), 'latin1');
}

function qrCommands(data: string): Buffer {
  const bytes = Buffer.from(data, 'utf8');
  const storeLength = bytes.length + 3;
  return Buffer.concat([
    // Modèle 2
    Buffer.from([GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00]),
    // Taille de module 6
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06]),
    // Correction d'erreur niveau M
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31]),
    // Stockage des données
    Buffer.from([GS, 0x28, 0x6b, storeLength & 0xff, (storeLength >> 8) & 0xff, 0x31, 0x50, 0x30]),
    bytes,
    // Impression
    Buffer.from([GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30]),
  ]);
}

/** Produit le flux ESC/POS (imprimantes thermiques compatibles Epson) d'un ticket. */
export function renderTicketEscPos(lines: string[], qrPayload: string): Buffer {
  return Buffer.concat([
    Buffer.from([ESC, 0x40]), // initialisation
    Buffer.from([ESC, 0x74, 0x10]), // page de codes WPC1252
    encodeLatin1(`${lines.join('\n')}\n`),
    Buffer.from([ESC, 0x61, 0x01]), // centrage
    qrCommands(qrPayload),
    Buffer.from([ESC, 0x61, 0x00]),
    Buffer.from([ESC, 0x64, 0x04]), // avance de 4 lignes
    Buffer.from([GS, 0x56, 0x42, 0x00]), // coupe partielle
  ]);
}
