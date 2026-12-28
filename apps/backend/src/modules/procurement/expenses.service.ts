import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Expense } from '@prisma/client';

import { ExpenseView } from '@caisse/types';

import { CashRegisterService } from '../cash-register/cash-register.service';
import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { assertPeriod } from '../reports/report-period';
import { assertPastDay, expenseReference, lockPurchasing, text, Tx, Viewer } from './procurement.common';
import { CreateExpenseDto, PeriodDto } from './procurement.dto';

/** Dépenses payées tout de suite, sans facture à suivre dans l'échéancier. */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashRegisterService,
  ) {}

  async findAll(companyId: string, period: PeriodDto): Promise<ExpenseView[]> {
    assertPeriod(period);
    const expenses = await this.prisma.expense.findMany({
      where: { companyId, day: { gte: period.from, lte: period.to } },
      orderBy: [{ day: 'desc' }, { number: 'desc' }],
    });
    return expenses.map((expense) => this.toView(expense));
  }

  async create(viewer: Viewer, registerId: string | null, input: CreateExpenseDto): Promise<ExpenseView> {
    assertPastDay(input.day);
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const existing = await tx.expense.findUnique({ where: { id: input.id } });
      if (existing) {
        if (existing.companyId !== viewer.companyId || existing.amount !== input.amount) {
          throw new ConflictException('Cet identifiant de dépense est déjà utilisé.');
        }
        return this.toView(existing);
      }
      const last = await tx.expense.aggregate({
        where: { companyId: viewer.companyId },
        _max: { number: true },
      });
      const vatRate = input.vatRate ?? 0;
      const amount = toMillimes(input.amount);
      const expense = await tx.expense.create({
        data: {
          id: input.id,
          companyId: viewer.companyId,
          branchId: viewer.branchId,
          number: (last._max.number ?? 0) + 1,
          day: input.day,
          category: input.category.trim(),
          label: input.label.trim(),
          beneficiary: text(input.beneficiary),
          method: input.method,
          registerId: input.method === 'drawer' ? registerId : null,
          bankReference: text(input.bankReference),
          amount: input.amount,
          vatRate,
          vatAmount: fromMillimes(amount - Math.round((amount * 100) / (100 + vatRate))),
          note: text(input.note),
          createdById: viewer.id,
          createdByName: await userDisplayName(tx, viewer.id),
        },
      });
      await this.moveCash(tx, viewer, expense, 1);
      return this.toView(expense);
    });
  }

  async cancel(viewer: Viewer, id: string): Promise<ExpenseView> {
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const expense = await tx.expense.findFirst({ where: { id, companyId: viewer.companyId } });
      if (!expense) throw new NotFoundException('Dépense introuvable.');
      if (expense.cancelledAt) return this.toView(expense);
      await this.moveCash(tx, { ...viewer, branchId: expense.branchId }, expense, -1);
      return this.toView(
        await tx.expense.update({
          where: { id },
          data: { cancelledAt: new Date(), cancelledByName: await userDisplayName(tx, viewer.id) },
        }),
      );
    });
  }

  private async moveCash(tx: Tx, viewer: Viewer, expense: Expense, direction: 1 | -1): Promise<void> {
    if (expense.method !== 'safe' && expense.method !== 'drawer') return;
    await this.cash.recordOutlay(
      tx,
      { companyId: viewer.companyId, branchId: viewer.branchId, userId: viewer.id },
      {
        source: expense.method,
        registerId: expense.registerId,
        kind: 'expense',
        amount: -direction * expense.amount,
        reason: `${direction === -1 ? 'Annulation ' : ''}${expenseReference(expense.number)} · ${expense.label}`.slice(0, 200),
      },
    );
  }

  private toView(expense: Expense): ExpenseView {
    return {
      id: expense.id,
      reference: expenseReference(expense.number),
      day: expense.day,
      category: expense.category,
      label: expense.label,
      beneficiary: expense.beneficiary,
      method: expense.method,
      bankReference: expense.bankReference,
      amount: expense.amount,
      vatRate: expense.vatRate,
      vatAmount: expense.vatAmount,
      note: expense.note,
      status: expense.cancelledAt ? 'cancelled' : 'active',
      createdByName: expense.createdByName,
      createdAt: expense.createdAt.toISOString(),
      cancelledByName: expense.cancelledByName,
    };
  }
}
