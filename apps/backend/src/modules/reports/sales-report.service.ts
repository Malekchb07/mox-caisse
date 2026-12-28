import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  PAYMENT_KIND_LABELS,
  RefundsReport,
  ReportBasis,
  SalesReport,
  SalesReportAmounts,
  SalesReportRow,
  VatAmounts,
  VatReport,
} from '@caisse/types';

import { FiscalTicketPayload } from '../fiscal/fiscal-ticket.renderer';
import { TaxBreakdownEntry, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { roundQuantity } from '../stock/quantity';
import { ReportLine, SourceLine, toReportLines } from './report-lines';
import { assertPeriod, comparedDay, comparedPeriod, dayEnd, dayStart, Period } from './report-period';
import { ReportPeriodDto, SalesReportDto } from './reports.dto';

export type ReportScope = { companyId: string; branchId: string };
type Selection = Period & { basis: ReportBasis; registerId?: string };

const BATCH = 1000;
const recordSelect = {
  id: true,
  registerId: true,
  sequence: true,
  ticketNumber: true,
  operationType: true,
  saleId: true,
  refundId: true,
  userId: true,
  operationAt: true,
  closureId: true,
  totalTtcMillimes: true,
  totalHtMillimes: true,
  totalTaxMillimes: true,
  taxBreakdown: true,
  paymentMethod: true,
  payload: true,
} satisfies Prisma.FiscalRecordSelect;
type JournalRecord = Prisma.FiscalRecordGetPayload<{ select: typeof recordSelect }>;

type Totals = {
  saleCount: number;
  refundCount: number;
  salesMillimes: number;
  refundsMillimes: number;
  htMillimes: number;
  taxMillimes: number;
  costMillimes: number;
  costedHtMillimes: number;
};
type Group = Totals & {
  key: string;
  label: string;
  unit?: ReportLine['unit'];
  quantity: number;
  /** Dernier ticket compté, pour ne compter un ticket qu'une fois par groupe. */
  lastRecordId?: string;
};

const emptyTotals = (): Totals => ({
  saleCount: 0,
  refundCount: 0,
  salesMillimes: 0,
  refundsMillimes: 0,
  htMillimes: 0,
  taxMillimes: 0,
  costMillimes: 0,
  costedHtMillimes: 0,
});

function toAmounts(totals: Totals): SalesReportAmounts {
  const known = totals.costedHtMillimes !== 0 || totals.costMillimes !== 0;
  const margin = totals.costedHtMillimes - totals.costMillimes;
  return {
    saleCount: totals.saleCount,
    refundCount: totals.refundCount,
    salesMillimes: totals.salesMillimes,
    refundsMillimes: totals.refundsMillimes,
    netMillimes: totals.salesMillimes - totals.refundsMillimes,
    htMillimes: totals.htMillimes,
    taxMillimes: totals.taxMillimes,
    costMillimes: totals.costMillimes,
    marginMillimes: known ? margin : null,
    marginRate:
      totals.costedHtMillimes > 0
        ? Math.round((margin / totals.costedHtMillimes) * 1000) / 10
        : null,
    uncostedHtMillimes: totals.htMillimes - totals.costedHtMillimes,
  };
}

type Names = {
  product: (id: number) => string | undefined;
  family: (productId: number | null) => { key: string; label: string };
  user: (id: string | null) => string;
  register: (id: string) => string;
  payment: (code: string) => string;
};

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const hourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Tunis',
  hour: '2-digit',
  hourCycle: 'h23',
});

/**
 * Rapports de ventes. Ils ne lisent que le journal fiscal, source des clôtures Z :
 * les deux ne peuvent pas diverger. La vente n'apporte que l'article et son coût.
 */
@Injectable()
export class SalesReportService {
  constructor(private readonly prisma: PrismaService) {}

  async sales(scope: ReportScope, input: SalesReportDto): Promise<SalesReport> {
    const selection = this.selection(input);
    const names = await this.names(scope);
    const [current, compared] = await Promise.all([
      this.summarize(scope, selection, input.groupBy, names),
      input.compare
        ? this.summarize(
            scope,
            { ...selection, ...comparedPeriod(selection, input.compare) },
            input.groupBy,
            names,
          )
        : null,
    ]);
    const { compare } = input;
    const rows = [...current.groups.values()].map((group): SalesReportRow => ({
      key: group.key,
      label: group.label,
      ...(input.groupBy === 'product' ? { unit: group.unit, quantity: group.quantity } : {}),
      ...toAmounts(group),
    }));
    if (compare && compared) {
      const known = new Set<string>();
      for (const row of rows) {
        const key = input.groupBy === 'day' ? comparedDay(row.key, selection, compare) : row.key;
        const group = compared.groups.get(key);
        known.add(key);
        row.comparedMillimes = group ? group.salesMillimes - group.refundsMillimes : 0;
      }
      // Vendu alors, plus du tout maintenant : la ligne reste visible, à zéro.
      if (input.groupBy !== 'day') {
        for (const group of compared.groups.values()) {
          if (known.has(group.key)) continue;
          rows.push({
            key: group.key,
            label: group.label,
            ...(input.groupBy === 'product' ? { unit: group.unit, quantity: 0 } : {}),
            ...toAmounts(emptyTotals()),
            comparedMillimes: group.salesMillimes - group.refundsMillimes,
          });
        }
      }
    }
    const chronological = input.groupBy === 'day' || input.groupBy === 'hour';
    rows.sort((left, right) =>
      chronological
        ? left.key.localeCompare(right.key)
        : right.netMillimes - left.netMillimes || left.label.localeCompare(right.label, 'fr'),
    );
    const totals = toAmounts(current.totals);
    return {
      from: selection.from,
      to: selection.to,
      basis: selection.basis,
      groupBy: input.groupBy,
      totals,
      rows,
      payments: [...current.payments.values()].sort(
        (left, right) => right.netMillimes - left.netMillimes,
      ),
      comparison:
        compare && compared
          ? { ...comparedPeriod(selection, compare), totals: toAmounts(compared.totals) }
          : null,
      closures: selection.basis === 'closure' ? await this.control(scope, selection, totals) : null,
      outsideJournal: await this.outsideJournal(scope, selection),
    };
  }

  async refunds(scope: ReportScope, input: ReportPeriodDto): Promise<RefundsReport> {
    const names = await this.names(scope);
    const rows: RefundsReport['rows'] = [];
    for await (const { records } of this.journal(scope, this.selection(input), 'refund')) {
      for (const record of records) {
        const payload = record.payload as unknown as FiscalTicketPayload;
        rows.push({
          id: record.id,
          at: record.operationAt.toISOString(),
          ticketNumber: record.ticketNumber,
          originalTicketNumber: payload.originalTicketNumber ?? null,
          registerName: names.register(record.registerId),
          userName: names.user(record.userId),
          customerName: payload.customerName ?? null,
          reason: payload.reason ?? null,
          items: payload.lines
            .map((line) => `${String(line.quantity).replace('.', ',')} × ${line.name}`)
            .join(', '),
          amountMillimes: record.totalTtcMillimes,
        });
      }
    }
    rows.sort((left, right) => right.at.localeCompare(left.at));
    return { rows, totalMillimes: rows.reduce((sum, row) => sum + row.amountMillimes, 0) };
  }

  async vat(scope: ReportScope, input: ReportPeriodDto): Promise<VatReport> {
    const days = new Map<string, VatAmounts & { day: string }>();
    const totals = new Map<number, VatAmounts>();
    const empty = (rate: number): VatAmounts => ({
      rate,
      salesTtcMillimes: 0,
      refundsTtcMillimes: 0,
      htMillimes: 0,
      taxMillimes: 0,
    });
    for await (const { records, dayOf } of this.journal(scope, this.selection(input))) {
      for (const record of records) {
        const refund = record.operationType === 'refund';
        const sign = refund ? -1 : 1;
        const day = dayOf(record);
        for (const tax of record.taxBreakdown as unknown as TaxBreakdownEntry[]) {
          const key = `${day}|${tax.rate}`;
          const row = days.get(key) ?? { day, ...empty(tax.rate) };
          const total = totals.get(tax.rate) ?? empty(tax.rate);
          for (const target of [row, total]) {
            target[refund ? 'refundsTtcMillimes' : 'salesTtcMillimes'] += tax.ttcMillimes;
            target.htMillimes += sign * tax.htMillimes;
            target.taxMillimes += sign * tax.taxMillimes;
          }
          days.set(key, row);
          totals.set(tax.rate, total);
        }
      }
    }
    return {
      rows: [...days.values()].sort(
        (left, right) => left.day.localeCompare(right.day) || left.rate - right.rate,
      ),
      totals: [...totals.values()].sort((left, right) => left.rate - right.rate),
    };
  }

  private selection(input: ReportPeriodDto): Selection {
    assertPeriod(input);
    return {
      from: input.from,
      to: input.to,
      basis: input.basis ?? 'operation',
      registerId: input.registerId || undefined,
    };
  }

  /** Clôtures Z de la période, par identifiant. */
  private async closures(scope: ReportScope, selection: Selection) {
    return this.prisma.fiscalClosure.findMany({
      where: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        registerId: selection.registerId,
        businessDate: { gte: selection.from, lte: selection.to },
      },
      select: {
        id: true,
        businessDate: true,
        netTtcMillimes: true,
        netHtMillimes: true,
        netTaxMillimes: true,
      },
    });
  }

  /** Ventes et retours du journal, lus par lots pour ne pas tout garder en mémoire. */
  private async *journal(
    scope: ReportScope,
    selection: Selection,
    operationType?: 'sale' | 'refund',
  ) {
    const byClosure =
      selection.basis === 'closure'
        ? new Map(
            (await this.closures(scope, selection)).map((row) => [row.id, row.businessDate]),
          )
        : null;
    if (byClosure?.size === 0) return;
    const where: Prisma.FiscalRecordWhereInput = {
      companyId: scope.companyId,
      branchId: scope.branchId,
      registerId: selection.registerId,
      ticketType: 'normal',
      operationType: operationType ?? { in: ['sale', 'refund'] },
      ...(byClosure
        ? { closureId: { in: [...byClosure.keys()] } }
        : { operationAt: { gte: dayStart(selection.from), lt: dayEnd(selection.to) } }),
    };
    const dayOf = (record: JournalRecord) =>
      byClosure ? byClosure.get(record.closureId!)! : tunisBusinessDate(record.operationAt);
    let cursor: string | undefined;
    for (;;) {
      const records: JournalRecord[] = await this.prisma.fiscalRecord.findMany({
        where,
        select: recordSelect,
        orderBy: [{ registerId: 'asc' }, { sequence: 'asc' }],
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      if (records.length > 0) yield { records, dayOf };
      if (records.length < BATCH) return;
      cursor = records.at(-1)!.id;
    }
  }

  private async summarize(
    scope: ReportScope,
    selection: Selection,
    groupBy: SalesReportDto['groupBy'],
    names: Names,
  ) {
    const totals = emptyTotals();
    const groups = new Map<string, Group>();
    const payments = new Map<string, SalesReport['payments'][number]>();
    for await (const { records, dayOf } of this.journal(scope, selection)) {
      const sources = await this.sources(records);
      for (const record of records) {
        const payload = record.payload as unknown as FiscalTicketPayload;
        const refund = record.operationType === 'refund';
        const sign = refund ? -1 : 1;
        const lines = toReportLines(
          payload.lines,
          record.taxBreakdown as unknown as TaxBreakdownEntry[],
          sources.get(record.id) ?? [],
        );
        totals[refund ? 'refundCount' : 'saleCount'] += 1;
        const parts = payload.payment.parts ?? [
          {
            method: record.paymentMethod ?? 'unknown',
            label: undefined,
            amountMillimes: record.totalTtcMillimes,
          },
        ];
        for (const part of parts) {
          const payment = payments.get(part.method) ?? {
            code: part.method,
            label: names.payment(part.method),
            netMillimes: 0,
          };
          payment.netMillimes += sign * part.amountMillimes;
          if (part.label) payment.label = part.label;
          payments.set(part.method, payment);
        }
        for (const line of lines) {
          const identity = this.identify(groupBy, record, line, dayOf, names);
          let group = groups.get(identity.key);
          if (!group) {
            group = { ...identity, unit: line.unit, quantity: 0, ...emptyTotals() };
            groups.set(identity.key, group);
          }
          if (group.lastRecordId !== record.id) {
            group.lastRecordId = record.id;
            group[refund ? 'refundCount' : 'saleCount'] += 1;
          }
          group.quantity = roundQuantity(group.quantity + sign * line.quantity);
          for (const target of [totals, group]) {
            target[refund ? 'refundsMillimes' : 'salesMillimes'] += line.ttcMillimes;
            target.htMillimes += sign * line.htMillimes;
            target.taxMillimes += sign * (line.ttcMillimes - line.htMillimes);
            if (line.costMillimes !== null) {
              target.costMillimes += sign * line.costMillimes;
              target.costedHtMillimes += sign * line.htMillimes;
            }
          }
        }
      }
    }
    return { totals, groups, payments };
  }

  private identify(
    groupBy: SalesReportDto['groupBy'],
    record: JournalRecord,
    line: ReportLine,
    dayOf: (record: JournalRecord) => string,
    names: Names,
  ): { key: string; label: string } {
    switch (groupBy) {
      case 'product':
        return line.productId === null
          ? { key: `name:${line.name}`, label: line.name }
          : { key: String(line.productId), label: names.product(line.productId) ?? line.name };
      case 'family':
        return names.family(line.productId);
      case 'user':
        return { key: record.userId ?? '', label: names.user(record.userId) };
      case 'register':
        return { key: record.registerId, label: names.register(record.registerId) };
      case 'hour': {
        const hour = hourFormat.format(record.operationAt);
        return { key: hour, label: `${hour} h` };
      }
      case 'day': {
        const day = dayOf(record);
        return { key: day, label: day };
      }
    }
  }

  /** Lignes de vente ou de retour à l'origine de chaque ticket. */
  private async sources(records: JournalRecord[]): Promise<Map<string, SourceLine[]>> {
    const ids = (type: 'saleId' | 'refundId') => [
      ...new Set(records.flatMap((record) => record[type] ?? [])),
    ];
    const [items, returned] = await Promise.all([
      this.prisma.saleItem.findMany({
        where: { saleId: { in: ids('saleId') } },
        select: {
          id: true,
          saleId: true,
          productId: true,
          productName: true,
          quantity: true,
          unitPrice: true,
          unitCost: true,
        },
      }),
      this.prisma.refundItem.findMany({
        where: { refundId: { in: ids('refundId') } },
        select: { refundId: true, saleItemId: true, quantity: true, restocked: true },
      }),
    ]);
    const byId = new Map(items.map((item) => [item.id, item]));
    const bySale = groupBy(items, (item) => item.saleId);
    const byRefund = groupBy(returned, (item) => item.refundId);
    return new Map(
      records.map((record) => {
        const back = record.refundId ? byRefund.get(record.refundId) : undefined;
        const lines = back
          ? back.flatMap((item) => {
              const sold = byId.get(item.saleItemId);
              return sold ? [{ ...sold, quantity: item.quantity, restocked: item.restocked }] : [];
            })
          : (bySale.get(record.saleId ?? '') ?? []).map((item) => ({ ...item, restocked: true }));
        return [record.id, lines];
      }),
    );
  }

  private async control(scope: ReportScope, selection: Selection, totals: SalesReportAmounts) {
    const closures = await this.closures(scope, selection);
    const sum = (key: 'netTtcMillimes' | 'netHtMillimes' | 'netTaxMillimes') =>
      closures.reduce((total, closure) => total + closure[key], 0);
    const result = {
      count: closures.length,
      netTtcMillimes: sum('netTtcMillimes'),
      netHtMillimes: sum('netHtMillimes'),
      netTaxMillimes: sum('netTaxMillimes'),
    };
    return {
      ...result,
      matches:
        result.netTtcMillimes === totals.netMillimes &&
        result.netHtMillimes === totals.htMillimes &&
        result.netTaxMillimes === totals.taxMillimes,
    };
  }

  private async outsideJournal(scope: ReportScope, selection: Selection) {
    if (selection.basis === 'closure' || selection.registerId) return { count: 0, amountMillimes: 0 };
    const [row] = await this.prisma.$queryRaw<Array<{ count: number; amount: number }>>`
      SELECT COUNT(*)::int AS count, COALESCE(SUM(s."amount"), 0)::float AS amount FROM "Sale" s
      WHERE s."companyId" = ${scope.companyId} AND s."branchId" = ${scope.branchId}
        AND s."status" = 'completed'
        AND s."createdAt" >= (${dayStart(selection.from)}::timestamptz AT TIME ZONE 'UTC')
        AND s."createdAt" < (${dayEnd(selection.to)}::timestamptz AT TIME ZONE 'UTC')
        AND NOT EXISTS (SELECT 1 FROM "FiscalRecord" f WHERE f."saleId" = s."id")`;
    return { count: row?.count ?? 0, amountMillimes: toMillimes(row?.amount ?? 0) };
  }

  private async names(scope: ReportScope): Promise<Names> {
    const { companyId } = scope;
    const [products, families, users, registers, modes] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId },
        select: { id: true, name: true, familyId: true },
      }),
      this.prisma.productFamily.findMany({ where: { companyId } }),
      this.prisma.user.findMany({
        where: { companyId },
        select: { id: true, firstName: true, lastName: true, email: true },
      }),
      this.prisma.cashRegister.findMany({ where: { companyId } }),
      this.prisma.paymentMode.findMany({ where: { companyId } }),
    ]);
    const productById = new Map(products.map((row) => [row.id, row]));
    const familyById = new Map(families.map((row) => [row.id, row]));
    const userById = new Map(users.map((row) => [row.id, row]));
    const registerById = new Map(registers.map((row) => [row.id, row]));
    const modeByCode = new Map(modes.map((row) => [row.code, row]));
    return {
      product: (id: number) => productById.get(id)?.name,
      family: (productId: number | null) => {
        const id = productId === null ? null : productById.get(productId)?.familyId;
        const family = id ? familyById.get(id) : undefined;
        if (!family) return { key: '', label: 'Sans famille' };
        const parent = family.parentId ? familyById.get(family.parentId) : undefined;
        return { key: family.id, label: parent ? `${parent.name} › ${family.name}` : family.name };
      },
      user: (id: string | null) => {
        const user = id ? userById.get(id) : undefined;
        if (!user) return id ? 'Utilisateur supprimé' : 'Inconnu';
        return [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email;
      },
      register: (id: string) => registerById.get(id)?.name ?? 'Caisse supprimée',
      payment: (code: string) => modeByCode.get(code)?.name ?? (PAYMENT_KIND_LABELS as Record<string, string>)[code] ?? code,
    };
  }
}

