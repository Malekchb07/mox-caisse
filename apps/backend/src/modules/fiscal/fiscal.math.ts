import { createHash } from 'node:crypto';

import { returnedLineMillimes } from '@caisse/types';

/** Taux de TVA tunisiens en vigueur (pourcentage). */
export const TUNISIAN_VAT_RATES = [0, 7, 13, 19] as const;
export type TunisianVatRate = (typeof TUNISIAN_VAT_RATES)[number];

export const GENESIS_HASH = '0'.repeat(64);

/** Convertit un montant en dinars vers des millimes entiers (1 TND = 1000 millimes). */
export function toMillimes(amount: number): number {
  const sign = amount < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(amount) + Number.EPSILON) * 1000);
}

export function fromMillimes(millimes: number): number {
  return millimes / 1000;
}

export function formatMillimes(millimes: number): string {
  const sign = millimes < 0 ? '-' : '';
  const absolute = Math.abs(millimes);
  return `${sign}${Math.floor(absolute / 1000)}.${String(absolute % 1000).padStart(3, '0')}`;
}

/**
 * Total TTC d'une ligne, arrondi au millime. La quantité est ramenée en millièmes
 * entiers : 0,350 kg à 12,500 DT donne exactement 4375 millimes.
 */
export function lineTotalMillimes(unitPriceTtcMillimes: number, quantity: number): number {
  return Math.round((unitPriceTtcMillimes * Math.round(quantity * 1000)) / 1000);
}

export type FiscalLineInput = {
  productId: number | null;
  name: string;
  quantity: number;
  unit?: string;
  unitPriceTtc: number;
  taxRate: number;
};

export type FiscalLine = {
  productId: number | null;
  name: string;
  quantity: number;
  unit?: string;
  taxRate: number;
  unitPriceTtcMillimes: number;
  unitPriceHtMillimes: number;
  grossTtcMillimes: number;
  discountMillimes: number;
  netTtcMillimes: number;
};

export type TaxBreakdownEntry = {
  rate: number;
  ttcMillimes: number;
  htMillimes: number;
  taxMillimes: number;
};

export type FiscalTotals = {
  lines: FiscalLine[];
  grossTtcMillimes: number;
  discountMillimes: number;
  totalTtcMillimes: number;
  totalHtMillimes: number;
  totalTaxMillimes: number;
  taxBreakdown: TaxBreakdownEntry[];
};

/** Partie hors taxes d'un montant TTC pour un taux donné, arrondie au millime. */
export function htFromTtc(ttcMillimes: number, rate: number): number {
  return Math.round((ttcMillimes * 100) / (100 + rate));
}

/**
 * Calcule les lignes fiscales d'un ticket : prix HT unitaires, répartition de la
 * remise globale au prorata des lignes, puis ventilation de la TVA par taux.
 * Tous les calculs sont faits en millimes entiers.
 */
export function computeFiscalTotals(
  inputs: FiscalLineInput[],
  discountAmount: number,
): FiscalTotals {
  const discountMillimes = toMillimes(discountAmount);
  const lines: FiscalLine[] = inputs.map((input) => {
    const unitPriceTtcMillimes = toMillimes(input.unitPriceTtc);
    const grossTtcMillimes = lineTotalMillimes(unitPriceTtcMillimes, input.quantity);
    return {
      productId: input.productId,
      name: input.name,
      quantity: input.quantity,
      unit: input.unit,
      taxRate: input.taxRate,
      unitPriceTtcMillimes,
      unitPriceHtMillimes: htFromTtc(unitPriceTtcMillimes, input.taxRate),
      grossTtcMillimes,
      discountMillimes: 0,
      netTtcMillimes: grossTtcMillimes,
    };
  });
  const grossTtcMillimes = lines.reduce((sum, line) => sum + line.grossTtcMillimes, 0);
  if (discountMillimes < 0 || discountMillimes > grossTtcMillimes) {
    throw new Error('Remise invalide pour le calcul fiscal.');
  }

  if (discountMillimes > 0 && grossTtcMillimes > 0) {
    let allocated = 0;
    lines.forEach((line, index) => {
      const share =
        index === lines.length - 1
          ? discountMillimes - allocated
          : Math.floor((discountMillimes * line.grossTtcMillimes) / grossTtcMillimes);
      allocated += share;
      line.discountMillimes = share;
      line.netTtcMillimes = line.grossTtcMillimes - share;
    });
    // Remise proche du total : les millimes arrondis peuvent dépasser la dernière ligne.
    const last = lines[lines.length - 1]!;
    for (const line of lines) {
      if (last.netTtcMillimes >= 0) break;
      const moved = Math.min(-last.netTtcMillimes, line.netTtcMillimes);
      if (moved <= 0) continue;
      line.discountMillimes += moved;
      line.netTtcMillimes -= moved;
      last.discountMillimes -= moved;
      last.netTtcMillimes += moved;
    }
  }

  const byRate = new Map<number, number>();
  for (const line of lines) {
    byRate.set(line.taxRate, (byRate.get(line.taxRate) ?? 0) + line.netTtcMillimes);
  }
  const taxBreakdown = [...byRate.entries()]
    .sort(([left], [right]) => left - right)
    .map(([rate, ttcMillimes]) => {
      const htMillimes = htFromTtc(ttcMillimes, rate);
      return { rate, ttcMillimes, htMillimes, taxMillimes: ttcMillimes - htMillimes };
    });

  return {
    lines,
    grossTtcMillimes,
    discountMillimes,
    totalTtcMillimes: grossTtcMillimes - discountMillimes,
    totalHtMillimes: taxBreakdown.reduce((sum, entry) => sum + entry.htMillimes, 0),
    totalTaxMillimes: taxBreakdown.reduce((sum, entry) => sum + entry.taxMillimes, 0),
    taxBreakdown,
  };
}

export type ReturnLineInput = {
  name: string;
  unit?: string;
  unitPriceTtc: number;
  taxRate: number;
  /** Quantité vendue et total de la ligne après remise. */
  quantity: number;
  netMillimes: number;
  returnedBefore: number;
  returnedNow: number;
};

/**
 * Totaux d'un retour, partiel ou total. Chaque montant est la différence entre le
 * cumul retourné après et avant : quel que soit le nombre de retours, leur somme
 * (TTC, HT et TVA) égale exactement celle du ticket d'origine.
 */
export function computeReturnTotals(inputs: ReturnLineInput[]): FiscalTotals {
  const cumulative = (input: ReturnLineInput, quantity: number) =>
    returnedLineMillimes(
      {
        unitPrice: input.unitPriceTtc,
        quantity: input.quantity,
        netTotal: input.netMillimes / 1000,
      },
      quantity,
    );
  const before = new Map<number, number>();
  const after = new Map<number, number>();
  const lines: FiscalLine[] = [];
  for (const input of inputs) {
    const start = cumulative(input, input.returnedBefore);
    const end = cumulative(
      input,
      Math.round((input.returnedBefore + input.returnedNow) * 1000) / 1000,
    );
    before.set(input.taxRate, (before.get(input.taxRate) ?? 0) + start.net);
    after.set(input.taxRate, (after.get(input.taxRate) ?? 0) + end.net);
    if (input.returnedNow <= 0) continue;
    const unitPriceTtcMillimes = toMillimes(input.unitPriceTtc);
    const grossTtcMillimes = end.gross - start.gross;
    const netTtcMillimes = end.net - start.net;
    lines.push({
      productId: null,
      name: input.name,
      quantity: input.returnedNow,
      unit: input.unit,
      taxRate: input.taxRate,
      unitPriceTtcMillimes,
      unitPriceHtMillimes: htFromTtc(unitPriceTtcMillimes, input.taxRate),
      grossTtcMillimes,
      discountMillimes: grossTtcMillimes - netTtcMillimes,
      netTtcMillimes,
    });
  }
  const taxBreakdown = [...new Set(lines.map((line) => line.taxRate))]
    .sort((left, right) => left - right)
    .map((rate) => {
      const ttcMillimes = after.get(rate)! - before.get(rate)!;
      const htMillimes = htFromTtc(after.get(rate)!, rate) - htFromTtc(before.get(rate)!, rate);
      return { rate, ttcMillimes, htMillimes, taxMillimes: ttcMillimes - htMillimes };
    });
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  return {
    lines,
    grossTtcMillimes: sum(lines.map((line) => line.grossTtcMillimes)),
    discountMillimes: sum(lines.map((line) => line.discountMillimes)),
    totalTtcMillimes: sum(lines.map((line) => line.netTtcMillimes)),
    totalHtMillimes: sum(taxBreakdown.map((entry) => entry.htMillimes)),
    totalTaxMillimes: sum(taxBreakdown.map((entry) => entry.taxMillimes)),
    taxBreakdown,
  };
}

/** Additionne des ventilations de TVA (signe -1 pour soustraire un remboursement). */
export function mergeTaxBreakdowns(
  target: Map<number, TaxBreakdownEntry>,
  entries: TaxBreakdownEntry[],
  sign: 1 | -1,
): void {
  for (const entry of entries) {
    const current = target.get(entry.rate) ?? {
      rate: entry.rate,
      ttcMillimes: 0,
      htMillimes: 0,
      taxMillimes: 0,
    };
    current.ttcMillimes += sign * entry.ttcMillimes;
    current.htMillimes += sign * entry.htMillimes;
    current.taxMillimes += sign * entry.taxMillimes;
    target.set(entry.rate, current);
  }
}

/** Sérialisation JSON déterministe (clés triées) pour le calcul d'empreinte. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

export function chainHash(previousHash: string, payload: unknown): string {
  return createHash('sha256')
    .update(`${previousHash}\n${canonicalJson(payload)}`, 'utf8')
    .digest('hex');
}

/** Date d'activité au fuseau de Tunis (UTC+1, sans heure d'été), format AAAA-MM-JJ. */
export function tunisBusinessDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Tunis',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}
