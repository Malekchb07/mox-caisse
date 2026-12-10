import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  CloseCashSessionDto,
  CreateCashMovementDto,
  OpenCashSessionDto,
} from './cash-register.dto';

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
  constructor(private readonly prisma: PrismaService) {}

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
      return this.toEvent(updated, await this.expectedCash(updated));
    });
  }

  async close(sessionId: string, scope: Scope, input: CloseCashSessionDto) {
    return this.prisma.$transaction(async (tx) => {
      const session = await this.lockOpenSession(tx, sessionId, scope);
      const expectedCash = await this.expectedCash(session, tx);
      const closed = await tx.cashRegisterSession.update({
        where: { id: sessionId },
        data: {
          status: 'closed',
          closingCash: input.closingCash,
          expectedCash,
          difference: this.roundTnd(input.closingCash - expectedCash),
          closedAt: new Date(),
        },
        include: sessionInclude,
      });
      return this.toEvent(closed, expectedCash, await this.summary(sessionId, tx));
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
      tx.refund.aggregate({
        where: { cashSessionId: session.id },
        _sum: { amount: true },
      }),
      tx.cashMovement.groupBy({
        by: ['type'],
        where: { sessionId: session.id },
        _sum: { amount: true },
      }),
    ]);
    const cashIn = movements.find((movement) => movement.type === 'cash_in')?._sum.amount ?? 0;
    const cashOut = movements.find((movement) => movement.type === 'cash_out')?._sum.amount ?? 0;
    return this.roundTnd(
      session.openingFloat + (payments._sum.amount ?? 0) - (refunds._sum.amount ?? 0) + cashIn - cashOut,
    );
  }

  /** Encaissements par mode de paiement et remboursements en espèces de la session. */
  private async summary(sessionId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const [payments, refunds] = await Promise.all([
      tx.payment.groupBy({
        by: ['method'],
        where: { cashSessionId: sessionId, status: { in: ['approved', 'refunded'] } },
        _sum: { amount: true },
        _count: { _all: true },
      }),
      tx.refund.aggregate({
        where: { cashSessionId: sessionId },
        _sum: { amount: true },
        _count: { _all: true },
      }),
    ]);
    return {
      payments: payments.map((row) => ({
        method: row.method,
        count: row._count._all,
        amount: this.roundTnd(row._sum.amount ?? 0),
      })),
      cashRefunds: { count: refunds._count._all, amount: this.roundTnd(refunds._sum.amount ?? 0) },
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
