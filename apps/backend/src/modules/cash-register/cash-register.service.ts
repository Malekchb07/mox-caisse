import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import {
  CloseCashSessionDto,
  CreateCashMovementDto,
  OpenCashSessionDto,
} from './cash-register.dto';

const sessionInclude = {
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

  async current(companyId: string, branchId: string) {
    const session = await this.prisma.cashRegisterSession.findFirst({
      where: { companyId, branchId, status: 'open' },
      include: sessionInclude,
      orderBy: { openedAt: 'desc' },
    });
    if (!session) return null;
    return this.toEvent(session, await this.expectedCash(session));
  }

  async history(companyId: string, branchId: string) {
    const sessions = await this.prisma.cashRegisterSession.findMany({
      where: { companyId, branchId },
      include: sessionInclude,
      orderBy: { openedAt: 'desc' },
      take: 50,
    });
    return Promise.all(
      sessions.map(async (session) =>
        this.toEvent(session, session.expectedCash ?? (await this.expectedCash(session))),
      ),
    );
  }

  async open(scope: Scope, input: OpenCashSessionDto) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({
        where: { id: scope.branchId, companyId: scope.companyId },
        select: { id: true },
      });
      if (!branch) throw new NotFoundException('Établissement introuvable.');
      await tx.$queryRaw`SELECT "id" FROM "Branch" WHERE "id" = ${scope.branchId} FOR UPDATE`;
      const existing = await tx.cashRegisterSession.findFirst({
        where: { companyId: scope.companyId, branchId: scope.branchId, status: 'open' },
        select: { id: true },
      });
      if (existing) throw new ConflictException('Une session de caisse est déjà ouverte.');
      const session = await tx.cashRegisterSession.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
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
      return this.toEvent(closed, expectedCash);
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
    const [payments, movements] = await Promise.all([
      tx.payment.aggregate({
        where: { cashSessionId: session.id, method: 'cash', status: 'approved' },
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
    return this.roundTnd(session.openingFloat + (payments._sum.amount ?? 0) + cashIn - cashOut);
  }

  private toEvent(session: SessionWithRelations, expectedCash: number) {
    return {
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
