import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { CashCountLine, cashCountTotal, PAYMENT_KIND_LABELS } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import {
  CloseCashSessionDto,
  CreateCashMovementDto,
  OpenCashSessionDto,
  SafeTransferDto,
} from './cash-register.dto';
import { SafeService } from './safe.service';

const sessionInclude = {
  register: { select: { id: true, code: true, name: true } },
  movements: { orderBy: { createdAt: 'asc' as const } },
  openedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
};

type SessionWithRelations = Prisma.CashRegisterSessionGetPayload<{
  include: typeof sessionInclude;
}>;
type Scope = { companyId: string; branchId: string; userId: string };

@Injectable()
export class CashRegisterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly safe: SafeService,
  ) {}

  async current(companyId: string, branchId: string, registerId: string) {
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { companyId, branchId, registerId, status: 'open' },
      include: sessionInclude,
      orderBy: { openedAt: 'desc' },
    });
    if (!session) return null;
    return this.toEvent(session, await this.expectedCash(session), await this.summary(session.id));
  }

  async history(companyId: string, branchId: string, registerId: string | null) {
    const sessions = await this.prisma.cashRegisterSession.findMany({
      where: { companyId, branchId, ...(registerId ? { registerId } : {}) },
      include: sessionInclude,
      orderBy: { openedAt: 'desc' },
      take: 50,
    });
    return Promise.all(
      sessions.map(async (session) =>
        this.toEvent(
          session,
          session.expectedCash ?? (await this.expectedCash(session)),
          await this.summary(session.id),
        ),
      ),
    );
  }

  /** Ouvre le tiroir d'une caisse : une seule session ouverte par caisse. */
  async open(scope: Scope, registerId: string, input: OpenCashSessionDto) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({
        where: { id: scope.branchId, companyId: scope.companyId },
        select: { id: true },
      });
      if (!branch) throw new NotFoundException('Établissement introuvable.');
      await tx.$queryRaw`SELECT "id" FROM "CashRegister" WHERE "id" = ${registerId} FOR UPDATE`;
      const existing = await tx.cashRegisterSession.findFirst({
        where: { companyId: scope.companyId, branchId: scope.branchId, registerId, status: 'open' },
        select: { id: true },
      });
      if (existing) throw new ConflictException('Le tiroir de cette caisse est déjà ouvert.');
      const session = await tx.cashRegisterSession.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          registerId,
          openedById: scope.userId,
          openingFloat: input.openingFloat,
        },
        include: sessionInclude,
      });
      return this.toEvent(session, input.openingFloat);
    });
  }

  async addMovement(sessionId: string, scope: Scope, input: CreateCashMovementDto) {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpenSession(tx, sessionId, scope);
      await tx.cashMovement.create({
        data: {
          sessionId,
          userId: scope.userId,
          type: input.type,
          amount: input.amount,
          reason: input.reason.trim(),
          note: input.note?.trim() || null,
        },
      });
      const updated = await tx.cashRegisterSession.findUniqueOrThrow({
        where: { id: session.id },
        include: sessionInclude,
      });
      return this.toEvent(
        updated,
        await this.expectedCash(updated, tx),
        await this.summary(sessionId, tx),
      );
    });
  }

  /** Déplace des espèces entre le tiroir ouvert et la caisse centrale, des deux côtés à la fois. */
  async transferSafe(sessionId: string, scope: Scope, input: SafeTransferDto) {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpenSession(tx, sessionId, scope);
      const toSafe = input.direction === 'to_safe';
      if (toSafe && input.amount > (await this.expectedCash(session, tx))) {
        throw new BadRequestException('Le tiroir ne contient pas ce montant.');
      }
      await this.safe.record(tx, scope, {
        type: toSafe ? 'drawer_deposit' : 'drawer_supply',
        amount: toSafe ? input.amount : -input.amount,
        note: input.note,
        sessionId,
        registerName: session.register.name,
      });
      await tx.cashMovement.create({
        data: {
          sessionId,
          userId: scope.userId,
          type: toSafe ? 'cash_out' : 'cash_in',
          amount: input.amount,
          reason: toSafe ? 'Versement à la caisse centrale' : 'Reçu de la caisse centrale',
          note: input.note?.trim() || null,
        },
      });
      const updated = await tx.cashRegisterSession.findUniqueOrThrow({
        where: { id: sessionId },
        include: sessionInclude,
      });
      return this.toEvent(
        updated,
        await this.expectedCash(updated, tx),
        await this.summary(sessionId, tx),
      );
    });
  }

  async close(sessionId: string, scope: Scope, input: CloseCashSessionDto) {
    const count = input.count?.filter((line) => line.count > 0);
    const closingCash = input.count ? cashCountTotal(input.count) : input.closingCash;
    if (closingCash === undefined) {
      throw new BadRequestException('Indiquez le montant compté dans le tiroir.');
    }
    const safeDeposit = input.safeDeposit || null;
    if (safeDeposit !== null && safeDeposit > closingCash) {
      throw new BadRequestException('Le versement dépasse le montant compté.');
    }
    return this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpenSession(tx, sessionId, scope);
      const expectedCash = await this.expectedCash(session, tx);
      const closed = await tx.cashRegisterSession.update({
        where: { id: sessionId },
        data: {
          status: 'closed',
          closingCash,
          ...(count ? { closingCount: count as unknown as Prisma.InputJsonValue } : {}),
          safeDeposit,
          expectedCash,
          difference: this.roundTnd(closingCash - expectedCash),
          closedAt: new Date(),
        },
        include: sessionInclude,
      });
      if (safeDeposit !== null) {
        await this.safe.record(tx, scope, {
          type: 'drawer_deposit',
          amount: safeDeposit,
          note: 'Clôture du tiroir',
          sessionId,
          registerName: session.register.name,
        });
      }
      return this.toEvent(closed, expectedCash, await this.summary(sessionId, tx));
    });
  }

  /**
   * Espèces sorties (montant négatif) ou rendues pour un achat ou une dépense, dans la
   * transaction de cette opération : le tiroir ou la caisse centrale reste toujours juste.
   */
  async recordOutlay(
    tx: Prisma.TransactionClient,
    scope: Scope,
    outlay: {
      source: 'safe' | 'drawer';
      registerId: string | null;
      kind: 'supplier_payment' | 'expense' | 'customer_payment';
      amount: number;
      reason: string;
    },
  ): Promise<void> {
    if (outlay.source === 'safe') {
      await this.safe.record(tx, scope, {
        type: outlay.kind,
        amount: outlay.amount,
        note: outlay.reason,
      });
      return;
    }
    const open = await tx.cashRegisterSession.findFirst({
      where: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        registerId: outlay.registerId ?? '',
        status: 'open',
      },
      select: { id: true },
    });
    if (!open) {
      throw new ConflictException(
        'Le tiroir de cette caisse est fermé : ouvrez-le ou utilisez la caisse centrale.',
      );
    }
    const session = await this.lockOpenSession(tx, open.id, scope);
    if (outlay.amount < 0 && -outlay.amount > (await this.expectedCash(session, tx))) {
      throw new ConflictException('Le tiroir ne contient pas ce montant.');
    }
    await tx.cashMovement.create({
      data: {
        sessionId: open.id,
        userId: scope.userId,
        type: outlay.amount < 0 ? 'cash_out' : 'cash_in',
        amount: Math.abs(outlay.amount),
        reason: outlay.reason,
      },
    });
  }

  private async lockOpenSession(tx: Prisma.TransactionClient, sessionId: string, scope: Scope) {
    const session = await tx.cashRegisterSession.findFirst({
      where: {
        id: sessionId,
        companyId: scope.companyId,
        branchId: scope.branchId,
        status: 'open',
      },
      select: { id: true },
    });
    if (!session) throw new NotFoundException('Session ouverte introuvable.');
    await tx.$queryRaw`SELECT "id" FROM "CashRegisterSession" WHERE "id" = ${sessionId} FOR UPDATE`;
    return tx.cashRegisterSession.findFirstOrThrow({
      where: {
        id: sessionId,
        companyId: scope.companyId,
        branchId: scope.branchId,
        status: 'open',
      },
      include: sessionInclude,
    });
  }

  private async expectedCash(
    session: SessionWithRelations,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const [payments, refunds, movements] = await Promise.all([
      // Les ventes remboursées restent comptées à l'encaissement : la sortie
      // d'argent est comptée dans la session où le remboursement a eu lieu.
      tx.payment.aggregate({
        where: { cashSessionId: session.id, method: 'cash', status: { in: ['approved', 'refunded'] } },
        _sum: { amount: true },
      }),
      this.cashRefunds(session.id, tx),
      tx.cashMovement.groupBy({
        by: ['type'],
        where: { sessionId: session.id },
        _sum: { amount: true },
      }),
    ]);
    const cashIn = movements.find((movement) => movement.type === 'cash_in')?._sum.amount ?? 0;
    const cashOut = movements.find((movement) => movement.type === 'cash_out')?._sum.amount ?? 0;
    return this.roundTnd(
      session.openingFloat + (payments._sum.amount ?? 0) - refunds.amount + cashIn - cashOut,
    );
  }

  /** Encaissements par mode de paiement et remboursements en espèces de la session. */
  private async summary(sessionId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const [payments, refunds] = await Promise.all([
      tx.payment.groupBy({
        by: ['method', 'code', 'label'],
        where: { cashSessionId: sessionId, status: { in: ['approved', 'refunded'] } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      this.cashRefunds(sessionId, tx),
    ]);
    // Un ancien paiement n'a pas de code, et un mode a pu être renommé en cours de session.
    const byCode = new Map<string, { method: string; label: string; count: number; amount: number }>();
    for (const row of payments) {
      const code = row.code ?? row.method;
      const current = byCode.get(code);
      byCode.set(code, {
        method: row.method,
        label: row.label ?? current?.label ?? PAYMENT_KIND_LABELS[row.method],
        count: (current?.count ?? 0) + row._count._all,
        amount: this.roundTnd((current?.amount ?? 0) + (row._sum.amount ?? 0)),
      });
    }
    return {
      payments: [...byCode.values()],
      cashRefunds: refunds,
    };
  }

  /** Espèces rendues ; un ancien remboursement rendait toujours tout son montant. */
  private async cashRefunds(
    sessionId: string,
    tx: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const refunds = await tx.refund.findMany({
      where: { cashSessionId: sessionId },
      select: { amount: true, cashAmount: true },
    });
    return {
      count: refunds.length,
      amount: this.roundTnd(
        refunds.reduce((sum, refund) => sum + (refund.cashAmount ?? refund.amount), 0),
      ),
    };
  }

  private toEvent(
    session: SessionWithRelations,
    expectedCash: number,
    summary?: Awaited<ReturnType<CashRegisterService['summary']>>,
  ) {
    return {
      register: session.register,
      summary: summary ?? null,
      id: session.id,
      status: session.status,
      openingFloat: session.openingFloat,
      closingCash: session.closingCash,
      expectedCash,
      difference: session.difference,
      closingCount: session.closingCount as CashCountLine[] | null,
      safeDeposit: session.safeDeposit,
      openedAt: session.openedAt.toISOString(),
      closedAt: session.closedAt?.toISOString() ?? null,
      openedBy: session.openedBy,
      movements: session.movements.map((movement) => ({
        id: movement.id,
        type: movement.type,
        amount: movement.amount,
        reason: movement.reason,
        note: movement.note,
        createdAt: movement.createdAt.toISOString(),
      })),
    };
  }

  private roundTnd(amount: number) {
    return Math.round((amount + Number.EPSILON) * 1000) / 1000;
  }
}
