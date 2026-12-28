import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Supplier } from '@prisma/client';

import { SupplierSchedule, SupplierStatement, SupplierView } from '@caisse/types';

import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { assertPeriod } from '../reports/report-period';
import {
  assertPastDay,
  documentTotalMillimes,
  paymentReference,
  purchaseReference,
  sumMillimes,
  taxNumber,
  text,
  today,
} from './procurement.common';
import { PeriodDto, SaveSupplierDto } from './procurement.dto';

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const totalsOnly = {
  totalAmount: true,
  totalFodec: true,
  totalVat: true,
  stampDuty: true,
  rounding: true,
} satisfies Prisma.PurchaseSelect;
const active = { where: { cancelledAt: null }, select: { amount: true } };

/** `null` efface la valeur, une absence la garde. */
const trimmed = (value: string | null | undefined) => (value ? value.trim() : value);

/** Fiches, soldes et échéances. Une dette est celle de l'entreprise, tous établissements confondus. */
@Injectable()
export class SuppliersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string): Promise<SupplierView[]> {
    const [suppliers, balances] = await Promise.all([
      this.prisma.supplier.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
      this.balances(companyId),
    ]);
    return suppliers.map((supplier) => this.toView(supplier, balances.get(supplier.id) ?? 0));
  }

  async create(companyId: string, input: SaveSupplierDto): Promise<SupplierView> {
    if (!text(input.name)) throw new BadRequestException('Le nom du fournisseur est obligatoire.');
    const supplier = await this.guardName(() =>
      this.prisma.supplier.create({
        data: { ...this.clean(input), companyId, name: input.name!.trim() },
      }),
    );
    return this.toView(supplier, 0);
  }

  async update(companyId: string, id: string, input: SaveSupplierDto): Promise<SupplierView> {
    await this.require(companyId, id);
    const supplier = await this.guardName(() =>
      this.prisma.supplier.update({ where: { id }, data: this.clean(input) }),
    );
    return this.toView(supplier, (await this.balances(companyId, id)).get(id) ?? 0);
  }

  /** Relevé : factures et remboursements augmentent la dette, avoirs et règlements la baissent. */
  async statement(companyId: string, id: string, period: PeriodDto): Promise<SupplierStatement> {
    assertPeriod(period);
    const supplier = await this.require(companyId, id);
    const upTo = { lte: period.to };
    const [documents, payments] = await Promise.all([
      this.prisma.purchase.findMany({
        where: {
          companyId,
          supplierId: id,
          status: 'validated',
          type: { in: ['invoice', 'credit_note'] },
          documentDay: upTo,
        },
      }),
      this.prisma.supplierPayment.findMany({
        where: { companyId, supplierId: id, cancelledAt: null, paymentDay: upTo },
      }),
    ]);
    const movements = [
      ...documents.map((document) => {
        const invoice = document.type === 'invoice';
        return {
          id: document.id,
          day: document.documentDay!,
          createdAt: document.createdAt,
          label: `${invoice ? 'Facture' : 'Avoir'} ${document.supplierReference ?? ''}`.trim(),
          reference: purchaseReference(document),
          delta: (invoice ? 1 : -1) * documentTotalMillimes(document),
        };
      }),
      ...payments.map((payment) => {
        const paid = payment.type === 'payment';
        const withheld = payment.withheld
          ? ` (dont retenue à la source ${payment.withheld.toFixed(3)})`
          : '';
        return {
          id: payment.id,
          day: payment.paymentDay,
          createdAt: payment.createdAt,
          label: paid ? `Règlement${withheld}` : 'Remboursement reçu',
          reference: paymentReference(payment),
          delta: (paid ? -1 : 1) * sumMillimes([payment.amount, payment.withheld]),
        };
      }),
    ].sort(
      (left, right) =>
        left.day.localeCompare(right.day) || left.createdAt.getTime() - right.createdAt.getTime(),
    );
    const earlier = movements.filter((movement) => movement.day < period.from);
    const opening = earlier.reduce((total, movement) => total + movement.delta, 0);
    let balance = opening;
    const entries = movements.slice(earlier.length).map(({ createdAt: _createdAt, delta, ...row }) => {
      balance += delta;
      return {
        ...row,
        credit: fromMillimes(Math.max(0, delta)),
        debit: fromMillimes(Math.max(0, -delta)),
        balance: fromMillimes(balance),
      };
    });
    return {
      supplier: { id: supplier.id, name: supplier.name },
      ...period,
      opening: fromMillimes(opening),
      closing: fromMillimes(balance),
      entries,
    };
  }

  /** Factures à payer par échéance, et chèques ou traites que la banque n'a pas débités. */
  async schedule(companyId: string): Promise<SupplierSchedule> {
    const now = today();
    const supplier = { select: { id: true, name: true } };
    const [documents, payments] = await Promise.all([
      this.prisma.purchase.findMany({
        where: { companyId, status: 'validated', type: 'invoice' },
        select: {
          id: true,
          type: true,
          number: true,
          supplierReference: true,
          documentDay: true,
          dueDay: true,
          supplier,
          settlements: active,
          ...totalsOnly,
        },
      }),
      this.prisma.supplierPayment.findMany({
        where: {
          companyId,
          type: 'payment',
          cancelledAt: null,
          clearedDay: null,
          method: { in: ['check', 'bill'] },
        },
        include: { supplier },
      }),
    ]);
    const invoices = documents
      .map((document) => {
        const total = documentTotalMillimes(document);
        const open = total - sumMillimes(document.settlements.map((row) => row.amount));
        const dueDay = document.dueDay ?? document.documentDay ?? now;
        return {
          id: document.id,
          reference: purchaseReference(document),
          supplierReference: document.supplierReference,
          supplier: document.supplier,
          dueDay,
          total: fromMillimes(total),
          open: fromMillimes(open),
          daysLate: Math.max(0, daysBetween(dueDay, now)),
        };
      })
      .filter((invoice) => invoice.open > 0)
      .sort((left, right) => left.dueDay.localeCompare(right.dueDay));
    const instruments = payments
      .map((payment) => {
        const dueDay = payment.dueDay ?? payment.paymentDay;
        return {
          id: payment.id,
          reference: paymentReference(payment),
          bankReference: payment.bankReference,
          method: payment.method,
          supplier: payment.supplier,
          dueDay,
          amount: payment.amount,
          daysLate: Math.max(0, daysBetween(dueDay, now)),
        };
      })
      .sort((left, right) => left.dueDay.localeCompare(right.dueDay));
    const within = (days: number) =>
      invoices.filter(({ dueDay }) => dueDay >= now && daysBetween(now, dueDay) <= days);
    const total = (rows: Array<{ open: number }>) =>
      fromMillimes(sumMillimes(rows.map((row) => row.open)));
    return {
      today: now,
      invoices,
      instruments,
      totals: {
        open: total(invoices),
        overdue: total(invoices.filter((invoice) => invoice.dueDay < now)),
        next7Days: total(within(7)),
        next30Days: total(within(30)),
        instruments: fromMillimes(sumMillimes(instruments.map((row) => row.amount))),
      },
    };
  }

  /** Solde par fournisseur : factures − avoirs − règlements (retenue comprise) + remboursements. */
  private async balances(companyId: string, supplierId?: string): Promise<Map<string, number>> {
    const [documents, payments] = await Promise.all([
      this.prisma.purchase.groupBy({
        by: ['supplierId', 'type'],
        where: {
          companyId,
          supplierId,
          status: 'validated',
          type: { in: ['invoice', 'credit_note'] },
        },
        _sum: totalsOnly,
      }),
      this.prisma.supplierPayment.groupBy({
        by: ['supplierId', 'type'],
        where: { companyId, supplierId, cancelledAt: null },
        _sum: { amount: true, withheld: true },
      }),
    ]);
    const balances = new Map<string, number>();
    const add = (id: string, millimes: number) =>
      balances.set(id, (balances.get(id) ?? 0) + millimes);
    for (const { supplierId: id, type, _sum: sums } of documents) {
      const total = documentTotalMillimes({
        totalAmount: sums.totalAmount ?? 0,
        totalFodec: sums.totalFodec ?? 0,
        totalVat: sums.totalVat ?? 0,
        stampDuty: sums.stampDuty ?? 0,
        rounding: sums.rounding ?? 0,
      });
      add(id, type === 'invoice' ? total : -total);
    }
    for (const { supplierId: id, type, _sum: sums } of payments) {
      const total = toMillimes(sums.amount ?? 0) + toMillimes(sums.withheld ?? 0);
      add(id, type === 'payment' ? -total : total);
    }
    return balances;
  }

  private clean(input: SaveSupplierDto) {
    if (input.taxId && !taxNumber(input.taxId)) {
      throw new BadRequestException(
        'Le matricule fiscal commence par sept chiffres et une lettre, par exemple 1234567A.',
      );
    }
    if (input.birthDay) assertPastDay(input.birthDay);
    return {
      ...input,
      name: input.name?.trim(),
      phone: trimmed(input.phone),
      address: trimmed(input.address),
      activity: trimmed(input.activity),
      note: trimmed(input.note),
      taxId: trimmed(input.taxId)?.toUpperCase() ?? input.taxId,
    };
  }

  private async require(companyId: string, id: string): Promise<Supplier> {
    const supplier = await this.prisma.supplier.findFirst({ where: { id, companyId } });
    if (!supplier) throw new NotFoundException('Fournisseur introuvable dans cette entreprise.');
    return supplier;
  }

  private toView(supplier: Supplier, balanceMillimes: number): SupplierView {
    const { companyId: _companyId, createdAt: _createdAt, updatedAt: _updatedAt, ...view } = supplier;
    return { ...view, balance: fromMillimes(balanceMillimes) };
  }

  private async guardName<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Un fournisseur porte déjà ce nom dans l’entreprise.');
      }
      throw error;
    }
  }
}
