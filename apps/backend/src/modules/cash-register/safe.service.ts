import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { SafeMovementType } from '@caisse/types';

import { toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { SafeMovementDto } from './cash-register.dto';

type Tx = Prisma.TransactionClient;
type Scope = { companyId: string; branchId: string; userId: string };

/** Caisse centrale d'un établissement : registre en ajout seul, jamais négatif. */
@Injectable()
export class SafeService {
  constructor(private readonly prisma: PrismaService) {}

  async overview(scope: Pick<Scope, 'companyId' | 'branchId'>) {
    const where = { companyId: scope.companyId, branchId: scope.branchId };
    const [movements, balance] = await Promise.all([
      this.prisma.safeMovement.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 }),
      this.balance(this.prisma, scope.branchId),
    ]);
    return {
      balance,
      movements: movements.map((movement) => ({
        id: movement.id,
        type: movement.type,
        amount: movement.amount,
        registerName: movement.registerName,
        note: movement.note,
        userName: movement.userName,
        createdAt: movement.createdAt.toISOString(),
      })),
    };
  }

  async addMovement(scope: Scope, input: SafeMovementDto) {
    await this.prisma.$transaction((tx) =>
      this.record(tx, scope, {
        type: input.type,
        amount: input.type === 'contribution' ? input.amount : -input.amount,
        note: input.note,
      }),
    );
    return this.overview(scope);
  }

  /** Ajoute une ligne signée dans la transaction de l'opération qui la provoque. */
  async record(
    tx: Tx,
    scope: Scope,
    movement: {
      type: SafeMovementType;
      amount: number;
      note?: string;
      sessionId?: string;
      registerName?: string;
    },
  ): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`safe:${scope.branchId}`}))::text AS locked`;
    const balance = await this.balance(tx, scope.branchId);
    if (toMillimes(balance) + toMillimes(movement.amount) < 0) {
      throw new ConflictException(
        `La caisse centrale ne contient que ${balance.toFixed(3)} TND.`,
      );
    }
    if (toMillimes(movement.amount) === 0) throw new BadRequestException('Montant invalide.');
    await tx.safeMovement.create({
      data: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        type: movement.type,
        amount: movement.amount,
        sessionId: movement.sessionId,
        registerName: movement.registerName,
        note: movement.note?.trim() || null,
        userId: scope.userId,
        userName: await userDisplayName(tx, scope.userId),
      },
    });
  }

  private async balance(client: Tx | PrismaService, branchId: string): Promise<number> {
    const { _sum } = await client.safeMovement.aggregate({
      where: { branchId },
      _sum: { amount: true },
    });
    return toMillimes(_sum.amount ?? 0) / 1000;
  }
}
