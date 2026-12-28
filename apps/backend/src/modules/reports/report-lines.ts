import { ProductUnit } from '@prisma/client';

import { TaxBreakdownEntry } from '../fiscal/fiscal.math';

/** Ligne de ticket telle qu'elle est figée dans le journal fiscal. */
export type JournalLine = {
  name: string;
  quantity: number;
  unit?: string;
  taxRate: number;
  unitPriceTtcMillimes: number;
  netTtcMillimes: number;
};

/** Ligne de vente ou de retour qui apporte l'article et son coût. */
export type SourceLine = {
  productId: number | null;
  productName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number | null;
  /** Faux si l'article rendu est perdu : son coût reste à la charge du magasin. */
  restocked: boolean;
};

export type ReportLine = {
  productId: number | null;
  name: string;
  unit: ProductUnit;
  quantity: number;
  ttcMillimes: number;
  htMillimes: number;
  costMillimes: number | null;
};

/**
 * Répartit le hors taxes de chaque taux sur ses lignes. Les arrondis sont cumulés :
 * la somme des lignes égale exactement le hors taxes du ticket, donc celui du Z.
 */
export function splitHt(lines: JournalLine[], taxes: TaxBreakdownEntry[]): number[] {
  const progress = new Map(taxes.map((tax) => [tax.rate, { tax, ttc: 0, ht: 0 }]));
  return lines.map((line) => {
    const rate = progress.get(line.taxRate);
    if (!rate || rate.tax.ttcMillimes === 0) return 0;
    rate.ttc += line.netTtcMillimes;
    const ht = Math.round((rate.tax.htMillimes * rate.ttc) / rate.tax.ttcMillimes);
    const share = ht - rate.ht;
    rate.ht = ht;
    return share;
  });
}

/** Rapproche les lignes du journal de celles de la vente, qui portent l'article et le coût. */
export function toReportLines(
  lines: JournalLine[],
  taxes: TaxBreakdownEntry[],
  sources: SourceLine[],
): ReportLine[] {
  const ht = splitHt(lines, taxes);
  const left = [...sources];
  return lines.map((line, index) => {
    const position = left.findIndex(
      (source) =>
        source.productName === line.name &&
        Math.abs(source.quantity - line.quantity) < 0.0005 &&
        Math.round(source.unitPrice * 1000) === line.unitPriceTtcMillimes,
    );
    const source = position < 0 ? undefined : left.splice(position, 1)[0];
    return {
      productId: source?.productId ?? null,
      name: line.name,
      unit: (line.unit ?? 'piece') as ProductUnit,
      quantity: line.quantity,
      ttcMillimes: line.netTtcMillimes,
      htMillimes: ht[index]!,
      costMillimes:
        source === undefined || source.unitCost === null
          ? null
          : source.restocked
            ? Math.round(source.unitCost * line.quantity * 1000)
            : 0,
    };
  });
}
