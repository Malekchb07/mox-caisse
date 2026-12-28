import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';

import {
  AccountingEntries,
  AccountingExportView,
  AccountingJournal,
  AccountingLine,
  AccountKey,
  AccountPlan,
  DEFAULT_ACCOUNTS,
  EXPENSE_ACCOUNTS,
} from '@caisse/types';

import type { FiscalTicketPayload } from '../fiscal/fiscal-ticket.renderer';
import { fromMillimes, toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import {
  documentTotalMillimes,
  expenseReference,
  paymentReference,
  purchaseReference,
  Viewer,
} from '../procurement/procurement.common';
import { assertPeriod, dayEnd, dayStart, Period } from '../reports/report-period';
import { customerPaymentReference, salesReference, salesTotalMillimes } from '../selling/selling.common';

/** Mouvement de tiroir écrit par un transfert ou un règlement, déjà compté ailleurs. */
const GENERATED_MOVEMENT =
  /^(Versement à la caisse centrale$|Reçu de la caisse centrale$|(Annulation )?(EN|RE|RG|RB|DP)-\d{6} · )/;
const BATCH = 1000;
const digits = (value: string) => value.replace(/\D/g, '');
const percent = (rate: number) => `${String(rate).replace('.', ',')} %`;

type Head = Pick<AccountingLine, 'journal' | 'day' | 'piece' | 'label'>;
/** Montant signé en millimes : positif au débit, négatif au crédit. */
type Move = { key: AccountKey; amount: number; third?: string | null; label?: string };

@Injectable()
export class AccountingService {
  constructor(private readonly prisma: PrismaService) {}

  async plan(companyId: string): Promise<AccountPlan> {
    const row = await this.prisma.accountingSettings.findUnique({ where: { companyId } });
    return { ...DEFAULT_ACCOUNTS, ...((row?.accounts ?? {}) as Partial<AccountPlan>) };
  }

  async updatePlan(companyId: string, input: Record<string, unknown>): Promise<AccountPlan> {
    const accounts: Partial<AccountPlan> = {};
    for (const [key, value] of Object.entries(input)) {
      if (!Object.hasOwn(DEFAULT_ACCOUNTS, key)) throw new BadRequestException('Compte inconnu.');
      const account = typeof value === 'string' ? value.trim().toUpperCase() : '';
      if (!/^[1-9][0-9A-Z]{1,14}$/.test(account)) {
        throw new BadRequestException(
          'Un numéro de compte commence par un chiffre et compte de 2 à 15 chiffres ou lettres.',
        );
      }
      accounts[key as AccountKey] = account;
    }
    await this.prisma.accountingSettings.upsert({
      where: { companyId },
      create: { companyId, accounts },
      update: { accounts },
    });
    return this.plan(companyId);
  }

  async entries(companyId: string, period: Period): Promise<AccountingEntries> {
    assertPeriod(period);
    const lines = await this.build(companyId, period);
    const plan = await this.plan(companyId);
    const total = (side: 'debit' | 'credit', of = lines) =>
      of.reduce((sum, line) => sum + toMillimes(line[side]), 0);
    const waiting = lines.filter((line) => line.account === plan.pending);
    const last = await this.prisma.accountingExport.findFirst({
      where: { companyId, ...period },
      orderBy: { createdAt: 'desc' },
    });
    return {
      lines,
      totalDebit: fromMillimes(total('debit')),
      totalCredit: fromMillimes(total('credit')),
      pending: fromMillimes(total('debit', waiting) + total('credit', waiting)),
      previous: last ? { ...toExportView(last), changed: last.hash !== hashOf(lines) } : null,
    };
  }

  /** Garde l'empreinte des écritures remises : une modification faite après se verra. */
  async export(user: Viewer, period: Period): Promise<AccountingEntries> {
    const entries = await this.entries(user.companyId, period);
    const saved = await this.prisma.accountingExport.create({
      data: {
        companyId: user.companyId,
        from: period.from,
        to: period.to,
        hash: hashOf(entries.lines),
        lineCount: entries.lines.length,
        createdById: user.id,
        createdByName: await userDisplayName(this.prisma, user.id),
      },
    });
    return { ...entries, previous: { ...toExportView(saved), changed: false } };
  }

  async exports(companyId: string): Promise<AccountingExportView[]> {
    const rows = await this.prisma.accountingExport.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map(toExportView);
  }

  // ----- Écritures -----

  private async build(companyId: string, period: Period): Promise<AccountingLine[]> {
    const plan = await this.plan(companyId);
    const lines: AccountingLine[] = [];
    const post = (head: Head, moves: Move[]) => {
      const gap = moves.reduce((sum, move) => sum + move.amount, 0);
      // Une pièce reste équilibrée : ce qui ne s'explique pas se voit au compte d'attente.
      const balanced = gap === 0 ? moves : [...moves, { key: 'pending' as const, amount: -gap }];
      for (const { key, amount, third, label } of balanced) {
        if (amount === 0) continue;
        lines.push({
          ...head,
          label: label ?? head.label,
          account: plan[key],
          third: third ?? null,
          debit: amount > 0 ? fromMillimes(amount) : 0,
          credit: amount < 0 ? fromMillimes(-amount) : 0,
        });
      }
    };
    await Promise.all([
      this.tickets(companyId, period, post),
      this.salesDocuments(companyId, period, post),
      this.customerPayments(companyId, period, post),
      this.purchases(companyId, period, post),
      this.supplierPayments(companyId, period, post),
      this.expenses(companyId, period, post),
      this.cash(companyId, period, post),
    ]);
    // Ordre stable : l'empreinte ne dépend que du contenu. Le tri garde l'ordre des lignes d'une pièce.
    return lines.sort(
      (left, right) =>
        left.day.localeCompare(right.day) ||
        left.journal.localeCompare(right.journal) ||
        left.piece.localeCompare(right.piece),
    );
  }

  /** Tickets du journal fiscal, résumés par jour, par caisse et par sens. */
  private async tickets(companyId: string, period: Period, post: Post): Promise<void> {
    const [registers, vouchers, accounts] = await Promise.all([
      this.prisma.cashRegister.findMany({ where: { companyId }, select: { id: true, name: true } }),
      this.prisma.voucher.findMany({ where: { companyId }, select: { code: true, kind: true } }),
      this.prisma.salesDocument.findMany({
        where: { companyId, type: { in: ['account_sale', 'account_refund'] } },
        select: { saleId: true, customer: { select: { name: true } } },
      }),
    ]);
    const names = new Map(registers.map((row) => [row.id, row.name]));
    const offered = new Set(
      vouchers.filter((row) => row.kind !== 'credit').map((row) => digits(row.code)),
    );
    const customers = new Map(accounts.map((row) => [row.saleId, row.customer.name]));

    type Day = { head: Head; moves: Map<string, Move> };
    const days = new Map<string, Day>();
    let cursor: string | undefined;
    for (;;) {
      const records = await this.prisma.fiscalRecord.findMany({
        where: {
          companyId,
          ticketType: 'normal',
          operationType: { in: ['sale', 'refund'] },
          operationAt: { gte: dayStart(period.from), lt: dayEnd(period.to) },
        },
        select: {
          id: true, registerId: true, operationType: true, saleId: true, operationAt: true,
          totalTtcMillimes: true, paymentMethod: true, payload: true,
        },
        orderBy: [{ operationAt: 'asc' }, { id: 'asc' }],
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const record of records) {
        const day = tunisBusinessDate(record.operationAt);
        const refund = record.operationType === 'refund';
        const register = names.get(record.registerId) ?? 'Caisse';
        const key = `${day}|${record.registerId}|${record.operationType}`;
        let group = days.get(key);
        if (!group) {
          group = {
            head: {
              journal: 'VTE',
              day,
              piece: `${refund ? 'R' : 'T'}${digits(day)}-${register}`,
              label: `${refund ? 'Retours' : 'Ventes'} ${register}`,
            },
            moves: new Map(),
          };
          days.set(key, group);
        }
        const { moves, head } = group;
        const sign = refund ? -1 : 1;
        const add = (move: Move) => {
          const id = `${move.key}|${move.third ?? ''}|${move.label ?? ''}`;
          const known = moves.get(id);
          if (known) known.amount += move.amount;
          else moves.set(id, move);
        };
        const { payment, taxBreakdown } = record.payload as unknown as FiscalTicketPayload;
        const parts = payment.parts ?? [
          {
            kind: record.paymentMethod ?? 'other',
            label: '',
            amountMillimes: record.totalTtcMillimes,
            reference: undefined,
          },
        ];
        for (const part of parts) {
          const account = accountOf(part.kind, part.reference, offered);
          add({
            key: account,
            amount: sign * part.amountMillimes,
            third: account === 'customers' ? (customers.get(record.saleId) ?? null) : null,
            label: part.label ? `${head.label}, ${part.label}` : undefined,
          });
        }
        for (const entry of taxBreakdown) {
          add({
            key: 'sales',
            amount: -sign * entry.htMillimes,
            label: `${head.label}, hors taxes ${percent(entry.rate)}`,
          });
          add({
            key: 'vatCollected',
            amount: -sign * entry.taxMillimes,
            label: `${head.label}, TVA ${percent(entry.rate)}`,
          });
        }
      }
      if (records.length < BATCH) break;
      cursor = records[records.length - 1]!.id;
    }
    for (const { head, moves } of days.values()) {
      const all = [...moves.values()];
      // Les paiements d'abord, puis la vente et la TVA.
      const rank = (move: Move) => (move.key === 'sales' ? 1 : move.key === 'vatCollected' ? 2 : 0);
      post(head, all.sort((left, right) => rank(left) - rank(right)));
    }
  }

  private async salesDocuments(companyId: string, period: Period, post: Post): Promise<void> {
    const documents = await this.prisma.salesDocument.findMany({
      where: {
        companyId,
        type: { in: ['invoice', 'credit_note'] },
        status: 'validated',
        documentDay: { gte: period.from, lte: period.to },
      },
      include: { customer: { select: { name: true } } },
      orderBy: [{ documentDay: 'asc' }, { type: 'asc' }, { number: 'asc' }],
    });
    for (const document of documents) {
      const sign = document.type === 'invoice' ? 1 : -1;
      const stamp = toMillimes(document.stampDuty);
      // La facture d'un ticket reprend une vente déjà comptée : seul son timbre s'ajoute.
      const fromTicket = document.saleId !== null;
      const total = fromTicket ? stamp : salesTotalMillimes(document);
      const third = document.customer.name;
      post(
        {
          journal: 'VTE',
          day: document.documentDay,
          piece: salesReference(document),
          label: `${sign === 1 ? 'Facture' : 'Avoir'} ${third}`,
        },
        [
          { key: 'customers', amount: sign * total, third },
          ...(fromTicket
            ? []
            : [
                { key: 'sales' as const, amount: -sign * toMillimes(document.totalAmount) },
                { key: 'vatCollected' as const, amount: -sign * toMillimes(document.totalVat) },
              ]),
          { key: 'stampCollected', amount: -sign * stamp },
        ],
      );
    }
  }

  private async customerPayments(companyId: string, period: Period, post: Post): Promise<void> {
    const range = { gte: period.from, lte: period.to };
    const payments = await this.prisma.customerPayment.findMany({
      where: { companyId, cancelledAt: null, OR: [{ paymentDay: range }, { clearedDay: range }] },
      include: { customer: { select: { name: true } } },
      orderBy: [{ type: 'asc' }, { number: 'asc' }],
    });
    for (const payment of payments) {
      const sign = payment.type === 'payment' ? 1 : -1;
      const amount = toMillimes(payment.amount);
      const withheld = toMillimes(payment.withheld);
      const third = payment.customer.name;
      const piece = customerPaymentReference(payment);
      const name = `${sign === 1 ? 'Règlement' : 'Remboursement'} ${third}`;
      const label = payment.bankReference ? `${name}, ${payment.bankReference}` : name;
      const money = customerMoney[payment.method];
      if (inside(payment.paymentDay, period)) {
        post({ journal: journalOf(money), day: payment.paymentDay, piece, label }, [
          { key: money, amount: sign * amount, third: money === 'customerBills' ? third : null },
          { key: 'withheldByCustomers', amount: sign * withheld },
          { key: 'customers', amount: -sign * (amount + withheld), third },
        ]);
      }
      if ((money === 'checks' || money === 'customerBills') && inside(payment.clearedDay, period)) {
        post({ journal: 'BNQ', day: payment.clearedDay!, piece, label: `${label}, encaissé` }, [
          { key: 'bank', amount: sign * amount },
          { key: money, amount: -sign * amount, third: money === 'customerBills' ? third : null },
        ]);
      }
    }
  }

  private async purchases(companyId: string, period: Period, post: Post): Promise<void> {
    const documents = await this.prisma.purchase.findMany({
      where: {
        companyId,
        type: { in: ['invoice', 'credit_note'] },
        status: 'validated',
        documentDay: { gte: period.from, lte: period.to },
      },
      include: { supplier: { select: { name: true } } },
      orderBy: [{ documentDay: 'asc' }, { type: 'asc' }, { number: 'asc' }],
    });
    for (const document of documents) {
      const sign = document.type === 'invoice' ? 1 : -1;
      const third = document.supplier.name;
      const rounding = sign * toMillimes(document.rounding);
      const reference = document.supplierReference ? `, ${document.supplierReference}` : '';
      post(
        {
          journal: 'ACH',
          day: document.documentDay!,
          piece: purchaseReference(document),
          label: `${sign === 1 ? 'Facture' : 'Avoir'} ${third}${reference}`,
        },
        [
          {
            key: 'purchases',
            amount: sign * (toMillimes(document.totalAmount) + toMillimes(document.totalFodec)),
          },
          { key: 'vatDeductible', amount: sign * toMillimes(document.totalVat) },
          { key: 'stampPaid', amount: sign * toMillimes(document.stampDuty) },
          { key: rounding > 0 ? 'losses' : 'gains', amount: rounding },
          { key: 'suppliers', amount: -sign * documentTotalMillimes(document), third },
        ],
      );
    }
  }

  private async supplierPayments(companyId: string, period: Period, post: Post): Promise<void> {
    const range = { gte: period.from, lte: period.to };
    const payments = await this.prisma.supplierPayment.findMany({
      where: { companyId, cancelledAt: null, OR: [{ paymentDay: range }, { clearedDay: range }] },
      include: { supplier: { select: { name: true } } },
      orderBy: [{ type: 'asc' }, { number: 'asc' }],
    });
    for (const payment of payments) {
      const sign = payment.type === 'payment' ? 1 : -1;
      const amount = toMillimes(payment.amount);
      const withheld = toMillimes(payment.withheld);
      const third = payment.supplier.name;
      const piece = paymentReference(payment);
      const name = `${sign === 1 ? 'Règlement' : 'Remboursement'} ${third}`;
      const label = payment.bankReference ? `${name}, ${payment.bankReference}` : name;
      const money = supplierMoney[payment.method];
      if (inside(payment.paymentDay, period)) {
        post({ journal: journalOf(money), day: payment.paymentDay, piece, label }, [
          { key: 'suppliers', amount: sign * (amount + withheld), third },
          { key: money, amount: -sign * amount, third: money === 'supplierBills' ? third : null },
          { key: 'withheldFromSuppliers', amount: -sign * withheld },
        ]);
      }
      if (money === 'supplierBills' && inside(payment.clearedDay, period)) {
        post({ journal: 'BNQ', day: payment.clearedDay!, piece, label: `${label}, débité` }, [
          { key: 'supplierBills', amount: sign * amount, third },
          { key: 'bank', amount: -sign * amount },
        ]);
      }
    }
  }

  private async expenses(companyId: string, period: Period, post: Post): Promise<void> {
    const expenses = await this.prisma.expense.findMany({
      where: { companyId, cancelledAt: null, day: { gte: period.from, lte: period.to } },
      orderBy: { number: 'asc' },
    });
    for (const expense of expenses) {
      const total = toMillimes(expense.amount);
      const vat = toMillimes(expense.vatAmount);
      const money = supplierMoney[expense.method];
      post(
        {
          journal: 'ACH',
          day: expense.day,
          piece: expenseReference(expense.number),
          label: expense.beneficiary ? `${expense.label}, ${expense.beneficiary}` : expense.label,
        },
        [
          { key: EXPENSE_ACCOUNTS[expense.category] ?? 'pending', amount: total - vat },
          { key: 'vatDeductible', amount: vat },
          { key: money, amount: -total },
        ],
      );
    }
  }

  /** Argent versé à la banque, apports, prélèvements, mouvements libres et écarts de comptage. */
  private async cash(companyId: string, period: Period, post: Post): Promise<void> {
    const range = { gte: dayStart(period.from), lt: dayEnd(period.to) };
    const [safe, drawer, sessions] = await Promise.all([
      this.prisma.safeMovement.findMany({
        where: {
          companyId,
          type: { in: ['bank_deposit', 'contribution', 'withdrawal'] },
          createdAt: range,
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.cashMovement.findMany({
        where: { session: { companyId }, createdAt: range },
        include: { session: { select: { register: { select: { name: true } } } } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.cashRegisterSession.findMany({
        where: { companyId, status: 'closed', closedAt: range },
        select: { id: true, closedAt: true, difference: true, register: { select: { name: true } } },
        orderBy: [{ closedAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    for (const movement of safe) {
      const amount = toMillimes(movement.amount);
      const deposit = movement.type === 'bank_deposit';
      const name = deposit
        ? 'Versement à la banque'
        : movement.type === 'contribution'
          ? 'Apport'
          : 'Prélèvement';
      post(
        {
          journal: 'CAI',
          day: tunisBusinessDate(movement.createdAt),
          piece: `CC-${movement.id.slice(0, 8)}`,
          label: movement.note ? `${name}, ${movement.note}` : name,
        },
        [
          { key: 'cash', amount },
          { key: deposit ? 'bank' : 'owner', amount: -amount },
        ],
      );
    }
    for (const movement of drawer) {
      if (GENERATED_MOVEMENT.test(movement.reason)) continue;
      const amount = (movement.type === 'cash_in' ? 1 : -1) * toMillimes(movement.amount);
      post(
        {
          journal: 'CAI',
          day: tunisBusinessDate(movement.createdAt),
          piece: `MC-${movement.id.slice(0, 8)}`,
          label: `${movement.session.register.name}, ${movement.reason}`,
        },
        [
          { key: 'cash', amount },
          { key: 'pending', amount: -amount },
        ],
      );
    }
    for (const session of sessions) {
      const amount = toMillimes(session.difference ?? 0);
      post(
        {
          journal: 'CAI',
          day: tunisBusinessDate(session.closedAt!),
          piece: `EC-${session.id.slice(0, 8)}`,
          label: `Écart de comptage, ${session.register.name}`,
        },
        [
          { key: 'cash', amount },
          { key: amount > 0 ? 'gains' : 'losses', amount: -amount },
        ],
      );
    }
  }
}

type Post = (head: Head, moves: Move[]) => void;

const inside = (day: string | null, { from, to }: Period) =>
  day !== null && day >= from && day <= to;

const customerMoney = {
  safe: 'cash',
  drawer: 'cash',
  check: 'checks',
  transfer: 'bank',
  card: 'cards',
  bill: 'customerBills',
} as const satisfies Record<string, AccountKey>;
const supplierMoney = {
  safe: 'cash',
  drawer: 'cash',
  check: 'bank',
  transfer: 'bank',
  card: 'bank',
  bill: 'supplierBills',
} as const satisfies Record<string, AccountKey>;

function journalOf(key: AccountKey): AccountingJournal {
  if (key === 'cash') return 'CAI';
  return key === 'customerBills' || key === 'supplierBills' ? 'OD' : 'BNQ';
}

/** Compte qui reçoit chaque nature de paiement d'un ticket. */
function accountOf(kind: string, reference: string | undefined, offered: Set<string>): AccountKey {
  switch (kind) {
    case 'cash':
      return 'cash';
    case 'card':
    case 'mobile':
      return 'cards';
    case 'cheque':
      return 'checks';
    case 'account':
      return 'customers';
    case 'store_credit':
      // Un crédit magasin est une dette ; un bon offert est une remise.
      return reference && offered.has(digits(reference)) ? 'loyalty' : 'vouchers';
    default:
      return 'pending';
  }
}

const hashOf = (lines: AccountingLine[]) =>
  createHash('sha256').update(JSON.stringify(lines)).digest('hex');

const toExportView = (row: {
  id: string;
  from: string;
  to: string;
  createdAt: Date;
  createdByName: string;
}): AccountingExportView => ({
  id: row.id,
  from: row.from,
  to: row.to,
  createdAt: row.createdAt.toISOString(),
  createdByName: row.createdByName,
});
